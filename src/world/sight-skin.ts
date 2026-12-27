import { DoubleSide, type ShaderMaterial } from 'three'
import type { Skin } from './city-landmarks-pen.ts'
import { GROUND } from './city-ground.ts'
import { OPEN_SIGHT, make, type CityUniforms } from './city-material.ts'

// 地标的面：幕墙、石墙开窗、膜、座席、拱廊、灯笼似的玻璃顶。每个顶点带着自己在第几格、一格多大，花纹现算，不用贴图。
// 夜里各有各的样子：幕墙一间间亮，石墙从下往上打光，膜和玻璃顶自己透亮。亮哪几间是定死的，不闪。

/** 3 要和 city-landmarks-pen.ts 的 FITTED_KIND 一致 */
export const KIND = { bare: 0, glass: 1, stone: 2, film: 3, seats: 4, pitch: 5, lantern: 6, arcade: 7, tiles: 8, fins: 9, blocks: 10, brick: 11, /** 竖肋后面是办公的窗，夜里一间间亮 */ ribs: 12, /** 高石塔：和石块一样，夜里只从脚下打一道光 */ mast: 13 } as const
const skin = (kind: number, u: number, v: number) => (seed = 0): Skin => ({ kind, u, v, seed })
export const curtain = skin(KIND.glass, 1.5, 4.2), windows = skin(KIND.stone, 3.4, 3.9), film = skin(KIND.film, 4, 4), seats = skin(KIND.seats, 0.55, 0.42), pitch = skin(KIND.pitch, 1, 1)
export const lantern = skin(KIND.lantern, 2, 3), arcade = skin(KIND.arcade, 6, 7), tiles = skin(KIND.tiles, 0.5, 0.45), fins = skin(KIND.fins, 0.9, 4.2), blocks = skin(KIND.blocks, 1.6, 0.8), mast = skin(KIND.mast, 1.8, 0.9), brick = skin(KIND.brick, 4, 6)
/** 同一种面，换一格的大小 */
export const sized = (own: Skin, u: number, v: number, from = 0): Skin => ({ ...own, u, v, from })

/** 一串等距的格子在一个像素里平均盖住多少：直接积分，格子再密也不出摩尔纹 */
export const COVERING = `
  float area(float x, float duty) { return floor(x) * duty + min(fract(x), duty); }
  float share(float x, float duty, float wide) { float w = clamp(wide, 0.004, 1.0); return mix((area(x + w * 0.5, duty) - area(x - w * 0.5, duty)) / w, duty, smoothstep(0.7, 1.2, wide)); }
  float line(float x, float halfWide, float wide) { return share(x + halfWide, halfWide * 2.0, wide); }
  float band(float x, float from, float to, float wide) { float w = max(wide, 1e-3); return clamp((x - from) / w + 0.5, 0.0, 1.0) * clamp((to - x) / w + 0.5, 0.0, 1.0); }
  vec3 skyAt(float up) { return mix(horizon, vec3(0.525, 0.655, 0.733) * horizon / vec3(0.859, 0.882, 0.878), 1.0 - exp(-max(up, 0.0) * 3.2)); }`

export const sightMaterial = (uniforms: CityUniforms): ShaderMaterial => make(uniforms, `
  attribute vec3 color; attribute vec4 place; attribute float kind;
  varying vec3 vColor; varying vec3 vNormal; varying vec4 vPlace; flat varying float vKind;
  void main() { vColor = color; vNormal = normal; vPlace = place; vKind = kind; put(position); }`, `
  varying vec3 vColor; varying vec3 vNormal; varying vec4 vPlace; flat varying float vKind;
  ${GROUND} ${COVERING} ${OPEN_SIGHT}
  void main() {
    openSight();
    vec3 n = normalize(vNormal), view = normalize(vAt - eyeAt);
    if (dot(n, view) > 0.0) n = -n;
    float kind = floor(vKind), seed = fract(vKind) * 97.0; vec2 g = vPlace.xy, cellM = vPlace.zw, w = max(fwidth(g), vec2(1e-4)), id = floor(g), f = fract(g);
    float mush = smoothstep(0.35, 0.9, max(w.x, w.y)), footM = max(w.x * cellM.x, w.y * cellM.y), pick = mix(hash(id + seed), 0.5, mush), glance = pow(1.0 - clamp(-dot(view, n), 0.0, 1.0), 3.0);
    vec3 c = vColor, glow = vec3(0.0), warm = vec3(1.0, 0.82, 0.56);
    bool isFlat = n.y > 0.9;
    c *= 1.0 + 0.05 * (noise(vec2(g.x * cellM.x, g.y * cellM.y) * 0.4 + seed) - 0.5) * clear(3.0, footM);
    if (kind < 0.5) {
      float storeys = vAt.y / 4.2, fine = 1.0 - smoothstep(0.15, 0.5, fwidth(storeys));
      c *= 1.0 - 0.1 * fine * (1.0 - abs(n.y)) * smoothstep(0.55, 0.7, abs(fract(storeys) - 0.5) * 2.0);
      c = lit(c, n);
    } else if (isFlat && (kind < 2.5 || kind == 7.0 || kind > 8.5)) {
      ${/* 平屋面：分缝，几块检修走道 */ ''}
      vec2 slab = vAt.xz / 3.0, sw = max(fwidth(slab), vec2(1e-4));
      if (vColor.g > vColor.r * 1.15) c *= 0.86 + 0.3 * noise(vAt.xz / 2.2) * clear(2.2, footM) + 0.12 * noise(vAt.xz / 11.0); ${/* 屋顶花园 */ ''}
      c = lit(c * 0.9 * (1.0 - 0.14 * max(line(slab.x, 0.02, sw.x), line(slab.y, 0.02, sw.y))) * (0.95 + 0.1 * noise(vAt.xz / 7.0)), n);
    } else if (kind < 1.5) {
      ${/* 幕墙：竖梃、横梃、层间板，每块玻璃角度差一点 */ ''}
      vec3 bent = normalize(n + (vec3(pick, fract(pick * 9.0), fract(pick * 31.0)) - 0.5) * 0.04 * (1.0 - mush)), back = reflect(view, bent);
      float roofs = 0.06 + 0.15 * noise(vec2(atan(back.x, back.z) * 9.0, 1.0));
      vec3 seen = mix(vec3(0.5, 0.55, 0.57) * horizon, skyAt(back.y), smoothstep(roofs - 0.04, roofs + 0.04, back.y)), glass = mix(vColor * vec3(0.5, 0.6, 0.66) * daylight, seen, 0.4 + 0.45 * glance);
      float slab = share(g.y, 0.2, w.y), post = line(g.x, 0.045, w.x), bar = max(line(g.y, 0.012, w.y), line(g.y - 0.2, 0.012, w.y));
      c = mix(glass, mix(lit(vColor * 0.78, n) * daylight, seen, 0.25), slab);
      c = mix(c, lit(vColor * 1.12 + 0.05, n) * daylight, max(post, bar) * 0.8);
      float room = floor(id.x / 4.0), blur = smoothstep(0.35, 0.9, max(w.x / 4.0, w.y)), on = mix(step(hash(vec2(room, id.y) + seed), 0.36), 0.36, blur);
      glow = mix(warm, vec3(0.82, 0.92, 1.0), step(0.55, hash(vec2(room, id.y) + seed + 7.0))) * on * (1.0 - slab) * (1.0 - post) * (0.3 + 0.35 * pick);
      gl_FragColor = vec4(hazeGlow(c + glow * night), 1.0);
      return;
    } else if (kind < 2.5 || kind == 11.0) {
      ${/* 石墙或砖墙开窗：窗洞一侧有影子，窗台、窗楣凸出来 */ ''}
      bool isBrick = kind > 10.5; float left = 0.27, wide = 0.46, low = 0.24, tall = 0.5;
      if (isBrick) { left = 0.36; wide = 0.28; low = 0.14; tall = 0.66; }
      float y = f.y, x = f.x, top = isBrick ? low + tall - abs(x - 0.5) * 1.1 : low + tall;
      vec2 bond = vec2(g.x * cellM.x / (isBrick ? 0.5 : 1.3) + mod(floor(g.y * cellM.y / (isBrick ? 0.16 : 0.65)), 2.0) * 0.5, g.y * cellM.y / (isBrick ? 0.16 : 0.65)), bw = max(vec2(w.x * cellM.x / (isBrick ? 0.5 : 1.3), w.y * cellM.y / (isBrick ? 0.16 : 0.65)), vec2(1e-4));
      c *= 1.0 - 0.1 * max(line(bond.y, 0.05, bw.y), line(bond.x, 0.03, bw.x));
      float hole = mix(band(x, left, left + wide, w.x) * band(y, low, top, w.y), wide * tall, mush), trim = band(x, left - 0.05, left + wide + 0.05, w.x) * (band(y, low - 0.05, low, w.y) + band(y, low + tall, low + tall + 0.05, w.y)) * (1.0 - mush);
      c = lit(c * (1.0 - 0.12 * line(g.y, 0.03, w.y)), n); c = mix(c, lit(vColor * 1.1, n), trim * 0.8);
      float cut = max(line((x - left) / wide * 2.0, 0.05, w.x / wide * 2.0), line((y - low) / tall * 3.0, 0.05, w.y / tall * 3.0)) * (1.0 - mush);
      vec3 glass = mix(mix(vec3(0.2, 0.23, 0.26), vec3(0.42, 0.4, 0.36), step(0.6, pick)), skyAt(reflect(view, n).y), 0.25 + 0.5 * glance) * mix(0.62, 1.0, band(y, 0.0, low + tall - 0.07, w.y));
      c = mix(c, mix(glass, vColor * 0.85, cut * 0.7), hole);
      glow = warm * hole * (1.0 - cut) * mix(step(hash(id + seed + 3.0), 0.3), 0.3, mush) * 0.75;
      glow += vColor * warm * 0.42 * (1.0 - hole) * (0.35 + 0.65 * exp(-fract(vAt.y / 22.0) * 2.2));
    } else if (kind < 3.5) {
      ${/* 膜和金属屋面：接缝、两缝之间微微鼓起；夜里从里面透出光 */ ''}
      float seam = max(line(g.x, 0.016, w.x), line(g.y, 0.012, w.y)), swell = 1.0 - 0.07 * (1.0 - mush) * pow(abs(f.x - 0.5) * 2.0, 3.0);
      c = lit(c, n) * swell; c = mix(c, c * 0.74, seam * 0.8);
      c *= 1.0 - 0.07 * smoothstep(0.5, 0.8, noise(vec2(g.x * 2.5, g.y * 0.4) + seed)) * (1.0 - mush);
      glow = vColor * vec3(0.7, 0.8, 0.95) * 0.34 * (1.0 - 0.5 * seam);
    } else if (kind < 4.5) {
      ${/* 看台：一排座席一级台阶，每二十来座一条过道，几处色块 */ ''}
      float aisle = line(g.x / 24.0, 0.045, w.x / 24.0), back = share(g.y, 0.42, w.y), gap = line(g.x, 0.08, w.x);
      float section = hash(vec2(floor(g.x / 24.0 + 0.5), seed)), worn = mix(0.5, hash(id + 5.0), 1.0 - mush);
      vec3 seat = mix(vColor, vColor * 1.25 + 0.06, step(0.6, section)) * (0.9 + 0.2 * worn);
      c = mix(vec3(0.62, 0.62, 0.6) * (1.0 - 0.3 * share(g.y, 0.2, w.y)), seat * mix(0.72, 1.08, back) * (1.0 - 0.45 * gap), 1.0 - aisle);
      c = lit(c, n); glow = c * 0.12;
    } else if (kind < 5.5) {
      ${/* 球场：剪出来的深浅条，白线按标准场地画 */ ''}
      vec2 p = g, q = abs(p); float px = max(w.x, w.y), lineM = 0.07 + px * 0.35;
      c = mix(vec3(0.36, 0.52, 0.25), vec3(0.44, 0.6, 0.31), share(p.y / 10.5 + 0.25, 0.5, w.y / 10.5)) * (0.93 + 0.14 * noise(p * 1.7) * clear(0.6, px));
      float pen = 0.0, isIn = step(q.x, 34.0 + lineM) * step(q.y, 52.5 + lineM);
      ${/* 边线、中线、中圈、禁区、球门区 */ ''}
      pen = max(pen, max(step(abs(q.x - 34.0), lineM), step(abs(q.y - 52.5), lineM)));
      pen = max(pen, max(step(q.y, lineM), step(abs(length(p) - 9.15), lineM)));
      pen = max(pen, max(step(abs(q.x - 20.16), lineM) * step(36.0, q.y), step(abs(q.y - 36.0), lineM) * step(q.x, 20.16)));
      pen = max(pen, max(step(abs(q.x - 9.16), lineM) * step(47.0, q.y), step(abs(q.y - 47.0), lineM) * step(q.x, 9.16)));
      c = lit(mix(c, vec3(0.92), pen * isIn * 0.8 * clamp(0.12 / lineM, 0.0, 1.0)), n);
      glow = c * 0.1;
    } else if (kind < 6.5) {
      ${/* 玻璃顶、灯笼：白天映天，夜里整个透亮 */ ''}
      float bars = max(line(g.x, 0.05, w.x), line(g.y, 0.05, w.y));
      c = mix(mix(vColor * vec3(0.62, 0.72, 0.76), skyAt(reflect(view, n).y), 0.35 + 0.45 * glance), lit(vColor * 0.95, n), bars * 0.85);
      glow = mix(vColor, warm, 0.6) * (0.62 + 0.12 * pick) * (1.0 - 0.6 * bars);
    } else if (kind < 7.5) {
      ${/* 拱廊：半圆拱的大窗，两边留出墙垛 */ ''}
      float r = 0.31, x = abs(f.x - 0.5), spring = 0.86 - r * cellM.x / cellM.y, rise = (f.y - spring) * cellM.y / cellM.x, arch = f.y < spring ? x - r : length(vec2(x, rise)) - r, soft = max(w.x, w.y * cellM.y / cellM.x);
      float hole = mix((1.0 - smoothstep(-soft, soft, arch)) * step(0.05, f.y), 0.42, mush), rim = (1.0 - smoothstep(0.02, 0.02 + soft, abs(arch - 0.035))) * (1.0 - mush);
      c *= 1.0 - 0.1 * line(g.y * cellM.y / 0.7, 0.05, w.y * cellM.y / 0.7);
      c = lit(c * (1.0 - 0.16 * line(g.y - 0.94, 0.02, w.y)), n); c = mix(c, lit(vColor * 1.12, n), rim * 0.8);
      float cut = max(line(f.x * 6.0, 0.05, w.x * 6.0), line(f.y * 5.0, 0.04, w.y * 5.0)) * (1.0 - mush);
      c = mix(c, mix(mix(vec3(0.2, 0.22, 0.24), skyAt(reflect(view, n).y), 0.3 + 0.5 * glance), vColor * 0.55, cut), hole);
      glow = warm * hole * (1.0 - 0.7 * cut) * 0.72 + vColor * warm * 0.4 * (1.0 - hole) * mix(0.5, 1.0, 1.0 - f.y);
    } else if (kind < 8.5) {
      ${/* 瓦：一垄一垄 */ ''}
      c = lit(c * (1.0 - 0.3 * share(g.x, 0.4, w.x)) * (1.0 - 0.16 * share(g.y, 0.2, w.y)) * 1.12, n);
      glow = vColor * warm * 0.2;
    } else if (kind < 9.5 || (kind > 11.5 && kind < 12.5)) {
      ${/* 竖肋 */ ''}
      c = lit(c, n) * (1.0 - 0.42 * share(g.x, 0.45, w.x)) * (1.0 - 0.2 * line(g.y, 0.03, w.y));
      float gap = share(g.x + 0.55, 0.55, w.x);
      glow = vColor * 0.2 * gap;
      if (kind > 11.5) { float room = floor(id.x / 3.0); glow += mix(warm, vec3(0.82, 0.92, 1.0), step(0.55, hash(vec2(room, id.y) + seed + 7.0))) * gap * (1.0 - share(g.y, 0.2, w.y)) * mix(step(hash(vec2(room, id.y) + seed), 0.36), 0.36, smoothstep(0.35, 0.9, max(w.x / 3.0, w.y))) * 0.75; }
    } else {
      ${/* 石块：横缝竖缝错开 */ ''}
      float shift = mod(id.y, 2.0) * 0.5;
      c = lit(c * (1.0 - 0.16 * max(line(g.y, 0.03, w.y), line(g.x + shift, 0.016, w.x))) * (0.95 + 0.1 * mix(hash(floor(vec2(g.x + shift, g.y)) + seed), 0.5, mush)), n);
      glow = vColor * warm * 0.42 * (0.35 + 0.65 * exp(-fract(vAt.y / (kind > 12.5 ? 90.0 : 22.0)) * 2.2));
    }
    gl_FragColor = vec4(hazeGlow(c * daylight + glow * night), 1.0);
  }`, { side: DoubleSide })
