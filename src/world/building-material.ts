import { DoubleSide, type IUniform, type ShaderMaterial, type Texture } from 'three'
import { HALL_M, SHOP_M } from './building-parts.ts'
import { DARKEN, GROUND, SHADED, SHADED_IN } from './city-ground.ts'
import { make, MAKE_WAY, SLOT_POINTS, slotGapIn, type CityUniforms } from './city-material.ts'
import { BUILT, HERE } from './city-style.ts'
import { pale, snowOn } from './snow.ts'

// 楼的材质：墙、屋面、近处的部件、影子和墙脚的暗部。
// 一栋楼的样子存在一张小表里，按楼号取；墙面的窗、阳台、铺面都现算。花纹按一个像素盖住多大直接积分，再密也不出摩尔纹。
// 窗往里凹、阳台往外挑，都按视线和太阳的方向错开来画，不是贴在平面上的色块。

/** 一栋楼占几格，一行放几栋 */
export const FORM = { texels: 8, perRow: 64, rows: 256 } as const
/** 镜头低于 lowM 时，一直在的楼隔 fromM + 楼高 × perM 就收掉，升到 highM 全部长回来。推定，按天边只剩几个像素定 */
export const GONE = { fromM: 4000, perM: 45, lowM: 32, highM: 90 } as const
/** 让给真楼的示意楼，隔真楼画到的距离的几倍才慢慢长回来。推定：近了会在真街区后面冒出一圈高楼，全不画天边又是空的 */
export const BACK = { from: 2.2, to: 2.8 } as const
export type PatchMode = 'roof' | 'shadow' | 'contact'
export interface BuildingUniforms { readonly forms: { value: Texture }; readonly signs: { value: Texture | null }; /** 近处部件看得见的距离打几折 */ readonly partScale: { value: number }; /** 真楼画到多远，再远换回示意的 */ readonly realM: { value: number } }

/** 楼的共用部分：取样子、下沉、让开视线 */
const FORMS = `${MAKE_WAY}
  uniform highp sampler2D forms; uniform float realM; uniform float slotDug[${SLOT_POINTS}];
  ${slotGapIn('dugGap', 'a.z * slotDug[i - 1] > 0.0 || b.z * slotDug[i] > 0.0')}
  vec4 form(float id, int k) { int n = int(id + 0.5); return texelFetch(forms, ivec2((n % ${FORM.perRow}) * ${FORM.texels} + k, n / ${FORM.perRow}), 0); }
  ${/* x 是长起来多少，y 是压到多高，z 是跟着下面垫着的那一栋降了多少。mode：1 一直在，2 这里另有真楼、近了让开，4 自己就是真楼、远了收起 */ ''}
  vec3 standing(float id) {
    vec4 where = form(id, 0); float mode = form(id, 4).w, baseM = form(id, 7).w;
    float awayM = distance(where.xy, focusAt.xz), grown = mod(mode, 2.0) > 0.5 ? 1.0 : 1.0 - smoothstep(reachM * 0.88, reachM, awayM), radiusM = where.z * 0.9;
    if (mod(floor(mode * 0.5), 2.0) > 0.5) grown *= smoothstep(realM * ${BACK.from.toFixed(1)}, realM * ${BACK.to.toFixed(1)}, awayM);
    ${/* 镜头低的时候，几公里外的楼只剩天边一线，矮的先慢慢收掉，高的留得远。升高了又长回来 */ ''}
    if (mod(mode, 2.0) > 0.5) { float goneM = ${GONE.fromM.toFixed(1)} + where.w * ${GONE.perM.toFixed(1)}; grown *= 1.0 - smoothstep(goneM * 0.75, goneM, awayM) * (1.0 - smoothstep(${GONE.lowM.toFixed(1)}, ${GONE.highM.toFixed(1)}, eyeAt.y)); }
    if (mode > 3.5) grown *= 1.0 - smoothstep(realM * 0.86, realM, awayM);
    ${/* 地铁从楼下穿过时，剖口上方的楼跟着沉下去。路堑本来就敞着，边上的真楼已经让开了，不沉 */ ''}
    grown *= smoothstep(0.0, 9.0, (mode > 3.5 ? dugGap(where.xy, radiusM + 10.0) : slotGap(where.xy, radiusM + 10.0)) - radiusM);
    float topM = where.w * grown;
    return vec3(grown, makeWay(where.xy, where.z, topM), baseM > 0.0 ? baseM * grown - makeWay(where.xy, where.z, baseM * grown) : 0.0);
  }`
const FLATS = `
  flat varying vec4 vWall; flat varying vec4 vForm; flat varying vec4 vSkin; flat varying vec4 vTrim; flat varying vec4 vRoof; flat varying vec4 vHole; flat varying vec4 vRail; flat varying vec4 vMore; flat varying vec3 vOut;`
const PASS = 'vForm = form(id, 1); vSkin = form(id, 2); vTrim = form(id, 3); vRoof = form(id, 4); vHole = form(id, 5); vRail = form(id, 6); vMore = form(id, 7);'

/** 片段里共用的画法 */
const DRAW = `
  float dice(float a, float b, float c) {
    uint h = uint(int(a)) * 0x27d4eb2du ^ uint(int(b)) * 0x165667b1u ^ (uint(int(c)) + 1u) * 0x9e3779b1u;
    h = (h ^ (h >> 15)) * 0x85ebca6bu; h = (h ^ (h >> 13)) * 0xc2b2ae35u;
    return float((h ^ (h >> 16)) >> 16) / 65536.0;
  }
  ${/* 一串等距的格子在一个像素里平均盖住多少：直接积分，格子再密也不会出摩尔纹 */ ''}
  float area(float x, float duty) { return floor(x) * duty + min(fract(x), duty); }
  float share(float x, float duty, float wide) { float w = clamp(wide, 0.004, 1.0); return mix((area(x + w * 0.5, duty) - area(x - w * 0.5, duty)) / w, duty, smoothstep(0.7, 1.2, wide)); }
  ${/* 开在 from 处、宽 duty 的洞，往里错开 by 以后还剩多少看得见 */ ''}
  float through(float x, float from, float duty, float by, float wide) { return share(x - from - max(0.0, -by), max(duty - abs(by), 0.0), wide); }
  float band(float x, float from, float to, float wide) { float w = max(wide, 1e-3); return clamp((x - from) / w + 0.5, 0.0, 1.0) * clamp((to - x) / w + 0.5, 0.0, 1.0); }
  vec3 skyAt(float up) { return mix(horizon, vec3(0.525, 0.655, 0.733) * horizon / vec3(0.859, 0.882, 0.878), 1.0 - exp(-max(up, 0.0) * 3.2)); }
  ${/* 照不到太阳的地方偏冷偏暗 */ ''}
  vec3 shaded(vec3 c, vec3 n, float sunlit) { return lit(c, n) * mix(vec3(0.72, 0.76, 0.84), vec3(1.0), mix(1.0, sunlit, smoothstep(0.0, 0.3, dot(n, sun)))); }
  ${/* 窗玻璃：越斜看越亮，映着天；里面有窗帘 */ ''}
  vec3 pane(vec3 view, vec3 n, float pick) {
    vec3 back = reflect(view, n); float glance = pow(1.0 - clamp(-dot(view, n), 0.0, 1.0), 3.0);
    vec3 room = pick < 0.35 ? vec3(0.2, 0.23, 0.26) : pick < 0.6 ? vec3(0.5, 0.49, 0.46) : pick < 0.8 ? vec3(0.27, 0.32, 0.35) : vec3(0.42, 0.38, 0.34);
    vec3 seen = back.y > 0.0 ? skyAt(back.y) : vec3(0.42, 0.45, 0.42) * horizon;
    return mix(room * mix(1.0, 0.35, night), seen, 0.26 + 0.6 * glance);
  }
  vec3 lampOf(float pick) { return pick < 0.5 ? vec3(1.0, 0.8, 0.52) : pick < 0.8 ? vec3(1.0, 0.9, 0.72) : vec3(0.86, 0.94, 1.0); }
  ${/* 阳台正面：下面栏板，上面敞着或封了窗。远处画在墙上和近处真的凸出来用同一份 */ ''}
  vec3 balcony(vec2 at, vec2 size, vec2 wide, vec3 panel, float isClosed, float pick, vec3 view, vec3 n) {
    float low = band(at.y, -1.0, 1.05, wide.y);
    vec3 c = panel;
    if (pick < 0.4) c = mix(panel * 0.52, panel, share(at.x / 0.14, 0.34, wide.x / 0.14)); ${/* 铁栏杆 */ ''}
    else if (pick < 0.62) c = mix(vec3(0.45, 0.56, 0.58) * horizon, panel, max(share(at.x / 1.1, 0.06, wide.x / 1.1), band(at.y, 0.96, 1.06, wide.y))); ${/* 玻璃栏板 */ ''}
    else c *= 1.0 - 0.08 * share(at.x / 0.6, 0.08, wide.x / 0.6);
    c = mix(c, panel * 1.06, band(at.y, -1.0, 0.13, wide.y));
    float bars = max(1.0 - share(at.x / 0.86 - 0.03, 0.93, wide.x / 0.86), max(band(at.y, 1.0, 1.1, wide.y), band(at.y, size.y - 0.42, size.y, wide.y)));
    vec3 open = mix(vec3(0.3, 0.31, 0.33) * mix(1.0, 0.3, night), panel * 1.02, band(at.y, size.y - 0.16, size.y, wide.y));
    vec3 closed = mix(pane(view, n, fract(pick * 7.0)), vec3(0.86, 0.87, 0.86), bars);
    return mix(mix(open, closed, isClosed), c, low);
  }`

/** 亮着灯的底层里面：顶上几排灯，里墙从上往下暗下去，前面摆着高高低低的货架。at 已经按进深错开，走动时里外会错位 */
const INSIDE = `
  float inside(vec2 at, float tallM, float seed, float foot) {
    float near = clear(0.5, foot), up = clamp(at.y / tallM, 0.0, 1.0), rack = floor(at.x / 1.3), racks = 0.28 + 0.3 * hash(vec2(rack, seed));
    float lamps = smoothstep(0.8, 0.86, up) * mix(0.35, step(0.45, fract(at.x / 1.9)), near), wallLight = 0.4 + 0.3 * up + 0.12 * (noise(vec2(at.x * 0.7, seed)) - 0.5);
    float dark = (1.0 - smoothstep(racks - 0.03, racks + 0.03, up)) * mix(0.3, 0.3 + 0.35 * step(0.12, fract(at.x / 1.3)) * hash(vec2(floor(at.x / 0.26), floor(at.y / 0.34) + seed)), near);
    ${/* 从高处往里看，望到的是灯照着的地面，不是货架底下 */ ''}
    float ground = step(at.y, 0.0);
    return mix(wallLight * (1.0 - dark), 0.56 + 0.2 * exp(at.y * 0.12), ground) + 0.42 * lamps;
  }`

const wallFragment = () => `
  uniform sampler2D signs; ${FLATS} varying vec2 vPlace;
  ${GROUND} ${DRAW} ${INSIDE}
  void main() {
    float lengthM = vWall.x, bays = vWall.y, role = vWall.z, wallNo = vWall.w, seed = vForm.x, storeyM = vForm.z, style = vForm.w, groundM = vSkin.w, baseM = vMore.w, topM = vRoof.w, wear = vMore.z;
    float shops = step(0.1, fract(role)), litShare = vMore.y, openM = groundM > 0.5 ? 2.95 : 2.62, signM = groundM > 0.5 ? 0.98 : clamp(storeyM * (1.0 + vHole.y) - 2.72, 0.5, 0.98), shopM = shops * (openM + signM);
    vec3 n = vOut, along = vec3(n.z, 0.0, -n.x), view = normalize(vAt - eyeAt), wall = vSkin.rgb, trim = vTrim.rgb;
    vec2 p = vec2(vPlace.x, vPlace.y - baseM), wide = max(fwidth(p), vec2(1e-4)); float high = topM - baseM, foot = max(wide.x, wide.y);
    vec2 slide = clamp(vec2(dot(view, along), view.y) / max(-dot(view, n), 0.08), -5.0, 5.0);
    float faces = dot(sun, n); vec2 throwM = clamp(vec2(dot(sun, along), sun.y) / max(faces, 0.06), -6.0, 6.0);
    vec3 c = wall, glow = vec3(0.0); float sunlit = 1.0;

    ${/* 墙面本身：砖缝、面砖、雨水淌下来的脏痕 */ ''}
    if (style < 0.5 || (style > 6.5 && style < 7.5) || (style > 0.5 && style < 1.5 && wear > 0.6)) c *= 1.0 - 0.13 * (1.0 - share(p.y / 0.075, 0.82, wide.y / 0.075)) - 0.09 * clear(0.5, foot) * (hash(floor(vec2(p.x / 0.24 + mod(floor(p.y / 0.075), 2.0) * 0.5, p.y / 0.075)) + seed) - 0.5);
    c *= 1.0 + 0.07 * (noise(vec2(p.x * 0.35 + seed, p.y * 0.22)) - 0.5) * clear(3.0, foot);
    c = mix(c, c * vec3(0.74, 0.73, 0.7), wear * 0.5 * smoothstep(0.52, 0.9, noise(vec2(p.x * 1.5 + seed * 0.37, p.y * 0.1 + 3.0))) * clear(0.7, wide.x));
    c *= mix(0.86, 1.0, smoothstep(0.0, 5.0, p.y)) * mix(0.97, 1.03, clamp(p.y / max(high, 1.0), 0.0, 1.0));
    c = mix(c, c * 0.8, band(p.y, -1.0, 0.45, wide.y) * step(baseM, 0.5));

    float bayM = lengthM / max(bays, 1.0), y = p.y - groundM;
    if (role < 2.5 && (y > 0.0 || groundM < 0.5) && p.y >= (groundM < 0.5 ? shopM : 0.0) && p.y < high) {
      vec2 grid = vec2(p.x / bayM, y / storeyM), w = wide / vec2(bayM, storeyM), cell = floor(grid); float mush = smoothstep(0.3, 0.9, max(w.x, w.y));
      if (style > 2.5 && style < 3.5) {
        ${/* 玻璃幕墙：竖梃凸出来，斜着看就宽；层间一条不透明的板；每块玻璃角度差一点，映的天也差一点 */ ''}
        float pick = mix(dice(cell.x + wallNo * 97.0, cell.y, seed * 16.0 + 40.0), 0.5, mush), fin = 0.05 + min(0.5, abs(slide.x) * 0.16 / bayM);
        vec3 bent = normalize(n + (along * (pick - 0.5) + vec3(0.0, fract(pick * 9.0) - 0.5, 0.0)) * 0.035), back = reflect(view, bent); float glance = pow(1.0 - clamp(-dot(view, n), 0.0, 1.0), 2.5);
        ${/* 倒影里远处有一排楼 */ ''}
        float roofs = 0.05 + 0.16 * noise(vec2(atan(back.x, back.z) * 9.0, 1.0));
        vec3 seen = mix(vec3(0.5, 0.55, 0.57) * horizon, skyAt(back.y) * (0.94 + 0.12 * noise(back.xz * 3.0 / max(back.y + 0.3, 0.2))), smoothstep(roofs - 0.04, roofs + 0.04, back.y));
        vec3 glass = mix(wall * vec3(0.46, 0.55, 0.6), seen, 0.42 + 0.45 * glance), plate = mix(wall * 0.72, seen, 0.2 + 0.3 * glance);
        float see = share(grid.y - vHole.y, vHole.z, w.y);
        c = mix(plate, glass, see);
        c = mix(c, trim, share(grid.x + fin * 0.5, fin, w.x) * 0.85);
        c = mix(c, trim * 0.9, share(grid.y + 0.025, 0.05, w.y) * 0.8);
        ${/* 房间宽窄不一：每六格隔成两间，隔在哪里随便；有的层加班多，有的层全黑 */ ''}
        float six = floor(cell.x / 6.0), cut = 1.0 + floor(4.9 * dice(six + wallNo * 97.0, cell.y, seed * 16.0 + 45.0)), room = six * 2.0 + step(cut, cell.x - six * 6.0), busy = litShare * (0.25 + 1.1 * dice(wallNo * 97.0, cell.y, seed * 16.0 + 46.0));
        float on = mix(step(dice(room + wallNo * 97.0, cell.y, seed * 16.0 + 41.0), busy), litShare * 0.8, mush), tone = dice(room, cell.y, 43.0), up = fract(grid.y);
        ${/* 屋里：顶上亮、桌子以下暗，有的拉着帘子 */ ''}
        float depth = mix(0.62, mix(0.34, 1.0, smoothstep(vHole.y + 0.12, vHole.y + vHole.z, up)) * (1.0 - 0.5 * step(up, vHole.y + vHole.z * (0.22 + 0.12 * dice(cell.x, room, 47.0)))), clear(0.6, w.y)), blind = step(dice(cell.x, cell.y, seed * 16.0 + 48.0), 0.22);
        glow += mix(vec3(1.0, 0.86, 0.64), vec3(0.84, 0.9, 0.94), step(0.6, tone)) * see * on * depth * (0.45 + 0.6 * fract(tone * 7.0)) * (1.0 - 0.55 * blind * (1.0 - mush));
        sunlit = mix(1.0, 0.86, share(grid.x + fin * 0.5 + throwM.x * 0.1 / bayM, fin, w.x));
      } else {
        float isHome = max(step(style, 2.5), max(step(3.5, style) * step(style, 4.5), step(8.5, style) * step(style, 9.5))), skip = role > 1.5 && isHome > 0.5 ? 1.0 : 0.0;
        float open = vHole.x * mix(1.0, 0.6, skip), left = 0.5 - open * 0.5, sill = vHole.y, tall = vHole.z, recess = vHole.w;
        if (skip > 0.5) skip = mix(step(dice(cell.x + wallNo * 97.0, 0.0, seed * 16.0 + 1.0), 0.4999), 0.5, smoothstep(0.3, 0.9, w.x)); ${/* 山墙上只有几列窗 */ ''}
        float hasStair = vRail.x > 0.5 && role > 0.5 && role < 1.5 && bays > 2.5 ? 1.0 : 0.0, group = vRail.x + 1.0;
        float stair = hasStair * step(abs(mod(cell.x + vRail.z, group) - 1.0), 0.5);
        if (stair > 0.5) { grid.y += 0.5; cell.y = floor(grid.y); left = 0.29; open = 0.42; sill = 0.24; tall = 0.5; }
        if (style > 7.5 && style < 8.5) { open = 0.7; left = 0.15; }
        vec2 by = slide * recess / vec2(bayM, storeyM), sunBy = throwM * recess / vec2(bayM, storeyM);
        float hx = share(grid.x - left, open, w.x), hy = share(grid.y - sill, tall, w.y), hole = hx * hy * (1.0 - skip), gx = through(grid.x, left, open, by.x, w.x), gy = through(grid.y, sill, tall, by.y, w.y);
        vec2 deep = grid + by;
        float pick = mix(dice(cell.x + wallNo * 97.0, cell.y, seed * 16.0 + 50.0), 0.42, mush), warm = fract(pick * 13.0);
        ${/* 窗框：四边、中缝，加一道横档 */ ''}
        float parts = ${HERE ? `max(1.0, floor(open * bayM / ${HERE.buildings.panes.wideM.toFixed(2)} + 0.5))` : 'open * bayM > 1.7 ? 3.0 : 2.0'}, fx = (deep.x - left) / open * parts, frameX = 1.0 - share(fx - 0.05, 0.9, w.x / open * parts), cut = sill + tall * ${HERE ? HERE.buildings.panes.cut.toFixed(2) : '0.7'};
        float frame = max(frameX, 1.0 - max(band(deep.y - cell.y, sill + 0.05 / storeyM, cut, w.y), band(deep.y - cell.y, cut + 0.05 / storeyM, sill + tall - 0.05 / storeyM, w.y)));
        if (stair > 0.5) frame = max(1.0 - share(fx * 2.0, 0.72, w.x / open * parts * 2.0), 1.0 - share(deep.y * storeyM / 0.24, 0.68, wide.y / 0.24)); ${/* 楼梯间的花格 */ ''}
        vec3 metal = wear > 0.55 && warm < 0.45 ? vec3(0.5, 0.42, 0.36) : vec3(0.84, 0.85, 0.84), glass = pane(view, n, pick);
        float on = stair > 0.5 ? 0.9 : mix(step(fract(pick * 31.0), litShare), litShare, mush);
        glow += lampOf(stair > 0.5 ? 0.6 : warm) * hole * gx * gy / max(hx * hy, 1e-3) * on * (stair > 0.5 ? 0.45 : 0.55 + 0.4 * fract(pick * 57.0)) * (1.0 - 0.7 * frame);
        ${/* 太阳照得到窗洞里多少：上沿和一侧的影子落在玻璃上 */ ''}
        float inSun = through(deep.x, left, open, sunBy.x, w.x) * through(deep.y, sill, tall, sunBy.y, w.y) / max(share(deep.x - left, open, w.x) * share(deep.y - sill, tall, w.y), 0.05);
        glass = mix(glass, metal * horizon, frame * 0.9) * mix(0.68, 1.0, clamp(inSun, 0.0, 1.0));
        vec3 jamb = wall * (slide.y < 0.0 ? 1.04 : 0.6), side = wall * (slide.x * throwM.x < 0.0 ? 0.92 : 0.66);
        c = mix(c, jamb, hole * (1.0 - gy / max(hy, 1e-3)));
        c = mix(c, side, hole * (1.0 - clamp(gx / max(hx, 1e-3), 0.0, 1.0)));
        c = mix(c, glass, gx * gy * (1.0 - skip));
        ${/* 窗台凸出来，底下一道影子 */ ''}
        float under = share(grid.x - left + 0.03, open + 0.06, w.x) * (1.0 - skip) * (1.0 - stair);
        c = mix(c, trim, under * share(grid.y - sill + 0.09 / storeyM, 0.09 / storeyM, w.y) * 0.8);
        c *= 1.0 - 0.24 * under * share(grid.y - sill + 0.3 / storeyM, 0.21 / storeyM, w.y) * smoothstep(0.0, 0.2, faces);
        ${/* 空调外机和它的影子 */ ''}
        float cold = mix(step(dice(cell.x + wallNo * 97.0, cell.y, seed * 16.0 + 11.0), vMore.x), vMore.x, mush) * (1.0 - skip) * (1.0 - stair), acX = grid.x - (0.5 + open * 0.5) + 0.52 / bayM;
        c *= 1.0 - 0.22 * cold * share(acX + throwM.x * 0.3 / bayM, 0.84 / bayM, w.x) * share(grid.y + throwM.y * 0.3 / storeyM - 0.08 / storeyM, 0.58 / storeyM, w.y) * smoothstep(0.0, 0.2, faces);
        c = mix(c, vec3(0.82, 0.82, 0.8) * mix(1.0, 0.8, share(acX * bayM / 0.84 - 0.14, 0.5, w.x * bayM / 0.84)), cold * share(acX, 0.84 / bayM, w.x) * share(grid.y - 0.08 / storeyM, 0.58 / storeyM, w.y));
        ${/* 阳台：这一间在不在一组完整的阳台里 */ ''}
        if (vRail.x > 0.5 && role < 0.5) {
          float period = vRail.x, span = vRail.y, phase = vRail.z, at = grid.x + phase, start = floor(at / period) * period - phase, whole = step(0.0, start) * step(start + span, bays + 0.01) * (1.0 - shops * step(groundM, 0.5) * step(grid.y, 2.0)), first = start + wallNo * 97.0;
          float shadeAt = (at + throwM.x * 1.2 / bayM), shadeStart = floor(shadeAt / period) * period - phase, shadeWhole = step(0.0, shadeStart) * step(shadeStart + span, bays + 0.01), lift = grid.y + throwM.y * 1.2 / storeyM;
          float isClosed = mix(step(dice(first, cell.y, seed * 16.0 + 2.0), vRail.w), vRail.w, mush), look = mix(dice(first, cell.y, seed * 16.0 + 3.0), 0.7, mush), odd = dice(first, cell.y, seed * 16.0 + 4.0);
          sunlit *= 1.0 - 0.75 * shadeWhole * share(shadeAt / period, span / period, w.x / period) * mix(share(lift, 0.4, w.y), 1.0, vRail.w * 0.7) * step(0.02, faces) * step(lift, high / storeyM);
          float own = whole * share(at / period - 0.12 / bayM / period, span / period - 0.24 / bayM / period, w.x / period);
          vec3 panel = isClosed > 0.5 ? (odd < 0.3 ? wall * 1.03 : trim) : (dice(wallNo * 97.0, 0.0, seed * 16.0 + 5.0) < 0.5 ? trim : wall * 1.05);
          vec3 front = balcony(vec2((at / period - floor(at / period)) * period * bayM - 0.12, fract(grid.y) * storeyM), vec2(span * bayM - 0.24, storeyM), wide, panel, isClosed, look, view, n);
          c = mix(c, front, own); sunlit = mix(sunlit, 1.0, own * isClosed);
          glow = mix(glow, lampOf(warm) * step(dice(first, cell.y, seed * 16.0 + 6.0), litShare) * band(fract(grid.y) * storeyM, 1.05, storeyM - 0.4, wide.y) * 0.75, own);
        }
      }
      ${/* 高楼一段段的竖向线条 */ ''}
      if (style > 1.5 && style < 2.5) { float each = max(2.0, vRail.x); c = mix(c, trim, share(grid.x / each + 0.16 / bayM / each, 0.32 / bayM / each, w.x / each) * 0.9); }
      if ((style > 0.5 && style < 1.5) || (style > 5.5 && style < 7.5) || style > 11.5) c = mix(c, trim, share((grid.y + 0.035) / (style < 1.5 ? 2.0 : 1.0), 0.055 / (style < 1.5 ? 2.0 : 1.0), w.y) * 0.7);
    } else if (role < 2.5 && p.y < max(groundM, shopM)) {
      ${/* 底层：铺面、大堂或者架空 */ ''}
      float unit = lengthM / max(1.0, floor(lengthM / ${SHOP_M.toFixed(1)} + 0.5)), k = floor(p.x / unit), x = p.x - k * unit, soft = smoothstep(0.25, 0.8, wide.x / unit), pick = mix(dice(k + wallNo * 97.0, 0.0, seed * 16.0 + 60.0), 0.4, soft);
      vec2 in2 = slide * 0.35; float deepX = x + in2.x;
      if (shops > 0.5 && role < 1.5) {
        float hole = band(x, 0.34, unit, wide.x) * band(p.y, 0.15, openM, wide.y), inner = hole * band(deepX, 0.34, unit, wide.x) * band(p.y + in2.y, 0.15, openM, wide.y);
        vec3 shop = pane(view, n, pick), goods = mix(vec3(0.42, 0.36, 0.3), vec3(0.74, 0.66, 0.52), noise(vec2(deepX * 2.3 + k * 7.0, p.y * 3.1)) * clear(0.6, foot) + 0.3);
        shop = mix(shop, goods * mix(1.0, 0.5, night), 0.45 * band(p.y, 0.5, 2.3, wide.y));
        float bars = max(1.0 - share((deepX - 0.34) / 1.45, 0.94, wide.x / 1.45), band(p.y, 2.28, 2.38, wide.y));
        shop = mix(shop, vec3(0.72, 0.73, 0.72), bars);
        ${/* 有的拉着卷帘门 */ ''}
        float shut = mix(step(fract(pick * 11.0), 0.24), 0.24, soft);
        shop = mix(shop, vec3(0.66, 0.68, 0.69) * (0.82 + 0.24 * share(p.y / 0.11, 0.6, wide.y / 0.11)), shut);
        c = mix(c, wall * 0.55, hole); c = mix(c, shop, inner);
        glow += lampOf(fract(pick * 5.0)) * inner * (1.0 - shut) * (1.0 - 0.6 * bars) * inside(p + slide * 2.6, openM, k + wallNo * 7.0, foot);
        ${/* 店招：远看是一块颜色，近处的板子会盖在上面 */ ''}
        vec3 dye = vec3(0.35) + 0.42 * vec3(fract(pick * 3.0), fract(pick * 5.0), fract(pick * 8.0));
        c = mix(c, dye, band(x, 0.08, unit - 0.08, wide.x) * band(p.y, openM, openM + signM - 0.02, wide.y) * (1.0 - soft * 0.4));
        glow += dye * band(p.y, openM, openM + signM - 0.02, wide.y) * 0.5 * (1.0 - shut);
        sunlit *= 1.0 - 0.7 * band(p.y + throwM.y * 0.3, openM, openM + signM, wide.y);
      } else {
        ${/* 门厅和架空层：一樘樘落地窗，两米七一道横档，有几樘是实墙。住宅楼夜里只有门厅亮，别的看有没有人 */ ''}
        float cell = floor(p.x / ${HALL_M.toFixed(1)}), far2 = smoothstep(0.3, 0.9, wide.x / ${HALL_M.toFixed(1)}), pick = mix(dice(cell + wallNo * 97.0, 0.0, seed * 16.0 + 62.0), 0.5, far2), isFlat = step(1.5, style) * step(style, 2.5);
        float solid = mix(step(fract(pick * 7.0), mix(0.1, 0.42, isFlat)), mix(0.1, 0.42, isFlat), far2), gx = share(p.x / ${HALL_M.toFixed(1)} - 0.05, 0.9, wide.x / ${HALL_M.toFixed(1)}), tall = band(p.y, 0.2, groundM - 0.7, wide.y), inner = share((p.x + in2.x) / ${HALL_M.toFixed(1)} - 0.05, 0.9, wide.x / ${HALL_M.toFixed(1)}) * gx * tall * (1.0 - solid);
        float bars = max(1.0 - share((p.x + in2.x) / 1.6, 0.96, wide.x / 1.6), band(p.y, 2.7, 2.78, wide.y)), open = mix(step(pick, mix(0.72, 0.2, isFlat)), mix(0.72, 0.2, isFlat), far2);
        vec3 hall = mix(pane(view, n, pick), vec3(0.68, 0.64, 0.57) * mix(1.0, 0.3, night), 0.36);
        hall = mix(hall, vec3(0.7), bars);
        c = mix(c, wall * 0.66, gx * tall * (1.0 - solid)); c = mix(c, hall, inner); c *= 1.0 - 0.1 * solid * gx * tall;
        glow += mix(vec3(1.0, 0.84, 0.6), vec3(0.96, 0.92, 0.82), fract(pick * 5.0)) * inner * open * (1.0 - 0.6 * bars) * (0.55 + 0.4 * fract(pick * 11.0)) * inside(p + slide * 4.0, groundM - 0.7, wallNo * 7.0, foot);
      }
    }
    if (style > 7.5 && style < 8.5) {
      ${/* 厂房：压型钢板的竖棱、几扇大门、檐口一条色带 */ ''}
      float rib = share(p.x / 0.32, 0.4, wide.x / 0.32); c *= 1.0 - 0.1 * rib;
      float gate = share((p.x - 3.4) / 17.0, 5.2 / 17.0, wide.x / 17.0) * band(p.y, 0.05, 4.5, wide.y) * step(role, 1.5) * step(8.0, lengthM);
      c = mix(c, trim * (0.8 + 0.2 * share(p.y / 0.5, 0.86, wide.y / 0.5)), gate); glow *= 1.0 - gate;
      c = mix(c, trim, band(p.y, high - 0.9, high - 0.1, wide.y));
    }
    ${/* 女儿墙压顶，和檐口下的暗部 */ ''}
    c = mix(c, mix(wall, trim, 0.6), band(p.y, high + 0.02, high + 9.0, wide.y));
    c *= 1.0 - 0.16 * band(p.y, high - 0.7, high - 0.12, wide.y) * step(0.5, vTrim.w);
    c = shaded(c, n, sunlit);
    c = mix(${pale('land(vAt.xz, 400.0) * 0.985')}, c, smoothstep(1.2, 14.0, pxPerRad * max(lengthM, high) / length(vSeen))); ${/* 小到几个像素时化进底色 */ ''}
    ${/* 天色把不发光的面压暗，灯不压 */ ''}
    c *= daylight; gl_FragColor = vec4(hazeGlow(mix(c, max(c, glow), night * step(0.001, dot(glow, glow)))), 1.0);
  }`

/** 墙：近处多两片，画女儿墙的顶和里侧。position.x 是左右端，y 是上下，z 是往里收多少 */
export const wallMaterial = (uniforms: CityUniforms, own: BuildingUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size; ${FORMS} ${FLATS} varying vec2 vPlace;
  void main() {
    float id = size.z; vec4 where = form(id, 0); ${PASS}
    vec2 ends = at.zw - at.xy; float lengthM = length(ends); vec2 dir = ends / max(lengthM, 0.01); vOut = vec3(-dir.y, 0.0, dir.x);
    float code = size.w, role = mod(code, 4.0); vWall = vec4(lengthM, role > 2.5 ? 0.0 : max(1.0, floor(lengthM / vForm.y + 0.5)), role + (mod(code, 8.0) > 3.5 ? 0.25 : 0.0), floor(code / 8.0));
    vec3 stand = standing(id); vRoof.w = where.w;
    ${/* 女儿墙远了收平，和不带女儿墙的那一份接得上 */ ''}
    float railM = vTrim.w * (1.0 - smoothstep(300.0, 380.0, distance(where.xy, eyeAt.xz)));
    float y = position.y > 1.5 ? size.y + railM : position.y > 0.5 ? size.y : size.x;
    vec2 flat2 = mix(at.xy, at.zw, position.x) - vOut.xz * position.z * 0.24;
    vPlace = vec2(position.x * lengthM, y);
    y = min(y * stand.x - stand.z, stand.y + (stand.y < where.w * stand.x - 0.01 ? 0.0 : railM));
    vPlace.y = stand.x > 0.5 ? (y + stand.z) / stand.x : vPlace.y;
    if (position.z > 0.5) { vOut = position.y > 1.5 && normal.y > 0.5 ? vec3(0.0, 1.0, 0.0) : -vOut; }
    vec3 place = vec3(flat2.x, y, flat2.y);
    if (stand.x < 0.004) place = vec3(where.x, -1.0, where.y);
    put(place);
  }`, wallFragment(), {}, own as unknown as Record<string, IUniform>)

/** 屋面、影子、墙脚共用一种四角片。corner 是第几个角 */
const patchVertex = (mode: PatchMode) => `
  attribute vec4 at; attribute vec4 to; attribute vec4 high; attribute vec4 size; ${FORMS}
  flat varying vec4 vForm; flat varying vec4 vRoof; flat varying vec4 vSkin; flat varying vec4 vKind; varying vec3 vNormal; varying vec2 vPlace; varying float vEdge;
  void main() {
    int corner = int(position.x + 0.5); vec4 where = form(size.x, 0); vForm = form(size.x, 1); vSkin = form(size.x, 2); vRoof = form(size.x, 4);
    vec3 stand = standing(size.x); vRoof.w = where.w; vKind = size;
    vec3 a = vec3(at.x, high.x, at.y), b = vec3(at.z, high.y, at.w), c = vec3(to.x, high.z, to.y), d = vec3(to.z, high.w, to.w), p = corner == 0 ? a : corner == 1 ? b : corner == 2 ? c : d;
    vec3 n = cross(b - a, c - a); if (dot(n, n) < 1e-4) n = cross(c - a, d - a); if (dot(n, n) < 1e-6) n = vec3(0.0, 1.0, 0.0);
    n = normalize(n); if (n.y < -0.01) n = -n;
    vNormal = n; vec3 right = normalize(b - a + vec3(1e-5, 0.0, 0.0)); vPlace = vec2(dot(p - a, right), dot(p - a, normalize(cross(right, n) + vec3(0.0, 1e-5, 0.0)))); vEdge = corner > 1 ? 1.0 : 0.0;
    p.y = min(p.y * stand.x - stand.z, stand.y >= where.w * stand.x - 0.01 ? 1e5 : stand.y);
    if (stand.x < 0.004) p = vec3(where.x, -1.0, where.y);
    ${mode === 'shadow' ? 'p = vec3(p.x - sun.x / sun.y * p.y, 0.0, p.z - sun.z / sun.y * p.y);' : ''}
    ${mode === 'contact' ? 'p.y = 0.0; vEdge = (1.0 - vEdge) * smoothstep(0.0, 4.0, stand.y);' : ''}
    put(p);
  }`
const PATCH_PASSED = 'flat varying vec4 vForm; flat varying vec4 vRoof; flat varying vec4 vSkin; flat varying vec4 vKind; varying vec3 vNormal; varying vec2 vPlace; varying float vEdge;'

export const roofMaterial = (uniforms: CityUniforms, own: BuildingUniforms): ShaderMaterial => make(uniforms, patchVertex('roof'), `
  ${PATCH_PASSED} ${GROUND} ${DRAW}
  void main() {
    float kind = vKind.y, seed = vForm.x, foot = footM(); vec3 n = normalize(vNormal), c = vRoof.rgb, view = normalize(vAt - eyeAt); if (dot(n, view) > 0.0 && kind > 1.5) n = -n;
    vec2 wide = max(fwidth(vPlace), vec2(1e-4)), at = vPlace; float grime = noise(vAt.xz / 5.0 + seed) * 0.6 + noise(vAt.xz / 1.3) * 0.4;
    if (kind < 0.5) {
      ${/* 防水卷材一幅幅的接缝、积水的印子、补过的一块 */ ''}
      float turn = vKind.z; vec2 q = vec2(vAt.x * cos(turn) + vAt.z * sin(turn), vAt.z * cos(turn) - vAt.x * sin(turn));
      c *= 0.94 + 0.14 * mix(0.5, grime, clear(3.0, foot)); c *= 1.0 - 0.12 * share(q.x / 1.05, 0.07, foot / 1.05) - 0.07 * share(q.y / 7.5, 0.02, foot / 7.5);
      ${/* 分仓缝：六米见方，缝里填着油膏；每块晒旧得不一样 */ ''}
      vec2 bay = q / 6.0; float joint = max(share(bay.x, 0.022, foot / 6.0), share(bay.y, 0.022, foot / 6.0)); c *= (0.965 + 0.07 * mix(0.5, hash(floor(bay) + seed), clear(5.0, foot))) * (1.0 - 0.26 * joint);
      c = mix(c, c * vec3(0.78, 0.79, 0.78), smoothstep(0.6, 0.72, noise(vAt.xz / 7.0 + seed)) * 0.28 * clear(3.0, foot));
      c = mix(c, c * 1.06, step(0.92, hash(floor(q / vec2(2.1, 4.3)) + seed)) * clear(2.4, foot));
    } else if (kind < 1.5) {
      ${/* 瓦：横着一道道，竖着一垄垄 */ ''}
      float row = share(at.y / 0.34, 0.24, wide.y / 0.34), wave = at.x / 0.27;
      c *= 1.0 - 0.3 * row; c *= 0.9 + 0.2 * mix(0.5, 0.5 + 0.5 * sin(wave * 6.2832), clear(0.6, wide.x));
      c *= 0.88 + 0.24 * mix(0.5, hash(floor(vec2(wave, at.y / 0.34)) + seed), clear(0.5, foot)) * 0.6 + 0.12 * grime;
      ${/* 青苔。上釉的黄琉璃瓦不长苔，长了就像两层面叠在一起 */ ''}
      c = mix(c, vec3(0.42, 0.45, 0.38), smoothstep(0.66, 0.82, grime) * 0.4 * clear(2.0, foot) * (1.0 - smoothstep(0.15, 0.25, vRoof.g - vRoof.b)));
    } else if (kind < 2.5) { c = vSkin.rgb * (0.94 + 0.08 * grime); c *= 1.0 - 0.1 * (1.0 - share(vAt.y / 0.075, 0.82, fwidth(vAt.y) / 0.075)); }
    else if (kind < 3.5) {
      c *= 1.0 - 0.16 * share(at.x / 0.45, 0.22, wide.x / 0.45) - 0.05 * share(at.y / 6.0, 0.02, wide.y / 6.0); c *= 0.95 + 0.1 * grime;
      float day = share(at.x / 9.0 + 0.3, 0.1, wide.x / 9.0); c = mix(c, vec3(0.86, 0.89, 0.88), 0.75 * day);
    } else { c = mix(pane(view, n, 0.7), vec3(0.8), 1.0 - share(at.x / 1.4, 0.93, wide.x / 1.4)); }
    ${snowOn('step(kind, 3.5) * smoothstep(0.3, 0.75, n.y) * (0.94 - 0.3 * smoothstep(0.55, 0.8, grime))')}
    c = lit(c, n);
    c = mix(${pale('land(vAt.xz, 400.0) * 0.985')}, c, smoothstep(1.2, 14.0, pxPerRad * vKind.w * 1.6 / length(vSeen)));
    gl_FragColor = vec4(hazeGlow(mix(c * daylight, vec3(0.7, 0.63, 0.49), kind > 3.5 ? night * 0.6 : 0.0)), 1.0);
  }`, { side: DoubleSide }, own as unknown as Record<string, IUniform>)

/** 影子压平到地上，先记在画面的透明度里，见 city-ground.ts 的 SHADED */
export const shadeMaterial = (uniforms: CityUniforms, own: BuildingUniforms): ShaderMaterial => make(uniforms, patchVertex('shadow'), `
  ${PATCH_PASSED} ${SHADED_IN}
  void main() {
    openSlot();
    gl_FragColor = shaded(smoothstep(1.2, 14.0, pxPerRad * vKind.w * 1.6 / length(vSeen)));
  }`, SHADED, own as unknown as Record<string, IUniform>)

/** 墙脚一圈暗部往外伸多远，远到多少米就淡没了 */
export const CONTACT = { outM: 4, seenM: 520 } as const
export const footMaterial = (uniforms: CityUniforms, own: BuildingUniforms): ShaderMaterial => make(uniforms, patchVertex('contact'), `
  ${PATCH_PASSED}
  void main() {
    openSlot();
    gl_FragColor = vec4(vec3(1.0 - 0.36 * vEdge * vEdge * (1.0 - smoothstep(${(CONTACT.seenM * 0.6).toFixed(1)}, ${(CONTACT.seenM * 0.92).toFixed(1)}, length(vAt - eyeAt)))), 1.0);
  }`, DARKEN, own as unknown as Record<string, IUniform>)

/** 近处的部件。position 是单位形，z 从墙面往外；face 是哪一面：0 前、1 侧、2 顶、3 底或背、4 里侧 */
export const partMaterial = (uniforms: CityUniforms, own: BuildingUniforms): ShaderMaterial => make(uniforms, `
  attribute vec4 at; attribute vec4 size; attribute vec4 code; attribute vec4 dye; attribute float face; ${FORMS}
  uniform float partScale; varying vec3 vNormal; varying vec3 vSpot; flat varying vec4 vCode; flat varying vec4 vDye; flat varying vec3 vSize; flat varying float vFace;
  void main() {
    vec4 where = form(code.x, 0); vec3 stand = standing(code.x); bool isRoof = code.y > 99.5;
    float seenM = size.w * partScale, grow = 1.0 - smoothstep(seenM * 0.78, seenM * 0.97, distance(vec3(at.x, at.z, at.y), eyeAt)), c = cos(at.w), s = sin(at.w);
    vec3 own = position; if (isRoof && face > 2.5 && face < 3.5) own = vec3(position.x, position.z, 0.0); ${/* 立着的件不要底，要背面 */ ''}
    vec3 n = normal; if (isRoof && face > 2.5 && face < 3.5) n = vec3(0.0, 0.0, -1.0);
    float drop = max(code.w, 0.0) * own.y * own.z; if (code.w > 0.0 && face > 1.5 && face < 2.5) n = normalize(vec3(0.0, size.z, code.w * size.y));
    vec3 p = vec3(own.x * size.x, (own.y - drop) * size.y, own.z * size.z);
    vSpot = vec3(own.x, own.y, own.z); vSize = size.xyz; vCode = vec4(mod(code.y, 100.0), code.z, code.w, where.w); vDye = dye; vFace = face;
    if (isRoof) p.y *= grow; else { p.z = p.z * grow + dye.w * grow; }
    ${/* 楼沉下去或压低了，够不着的部件一起收掉 */ ''}
    float topM = at.z + size.y, fit = isRoof ? step(where.w * stand.x - 0.02, stand.y) * step(0.999, stand.x) : step(topM * stand.x, stand.y + (stand.y < where.w * stand.x - 0.01 ? 0.0 : 2.5)) * step(0.999, stand.x);
    vec3 place = vec3(at.x + p.x * c - p.z * s, at.z + p.y, at.y + p.x * s + p.z * c);
    vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
    if (grow < 0.03 || fit < 0.5) place = vec3(at.x, -2.0, at.y);
    put(place);
  }`, `
  uniform sampler2D signs; varying vec3 vNormal; varying vec3 vSpot; flat varying vec4 vCode; flat varying vec4 vDye; flat varying vec3 vSize; flat varying float vFace;
  ${GROUND} ${DRAW}
  void main() {
    float kind = vCode.x, pick = vCode.y; vec3 n = normalize(vNormal), view = normalize(vAt - eyeAt), c = vDye.rgb, glow = vec3(0.0);
    bool isFront = vFace < 0.5, isSide = vFace > 0.5 && vFace < 1.5, isTop = vFace > 1.5 && vFace < 2.5;
    ${/* 这一面上的米数：前面看左右和高，侧面看进深和高，顶面看左右和进深 */ ''}
    vec2 size = isSide ? vSize.zy : isTop ? vSize.xz : vSize.xy, at = isSide ? vec2(vSpot.z, vSpot.y) * size : isTop ? vec2(vSpot.x + 0.5, vSpot.z) * size : vec2(vSpot.x + 0.5, vSpot.y) * size, wide = max(fwidth(at), vec2(1e-4)), mid = at - size * 0.5;
    float isOn = step(fract(pick * 17.0), 0.46);
    if (kind < 0.5) c *= 0.98;
    else if (kind < 1.5) { ${/* 空调外机：风扇、格栅 */ ''}
      if (isFront) { float r = length(mid + vec2(size.x * 0.12, 0.0)) / (size.y * 0.42), soft = fwidth(r); c = mix(c, vec3(0.3, 0.32, 0.33), 1.0 - smoothstep(1.0 - soft, 1.0 + soft, r)); c = mix(c, vDye.rgb * 0.9, (1.0 - smoothstep(1.0 - soft, 1.0 + soft, r)) * share(r * 5.0, 0.32, soft * 5.0)); c = mix(c, vDye.rgb * 0.7, band(at.x, size.x * 0.84, size.x * 0.95, wide.x) * share(at.y / 0.06, 0.5, wide.y / 0.06)); }
      else c *= isTop ? 1.0 : 0.94;
    } else if (kind < 2.5) { ${/* 封了的阳台和凸窗 */ ''}
      if (isTop) c *= 0.96; else if (vFace > 2.5) c *= 0.8;
      else { float isBay = step(vSize.z, 0.7); vec2 up = vec2(at.x, isBay > 0.5 ? at.y + 0.95 : at.y - 0.1); c = balcony(up, vec2(size.x, isBay > 0.5 ? size.y + 0.95 : size.y), wide, c, 1.0, pick, view, n); glow = lampOf(fract(pick * 5.0)) * isOn * band(up.y, 1.1, 40.0, wide.y) * band(at.y, 0.0, size.y - 0.42, wide.y) * 0.75; }
    } else if (kind < 3.5) { ${/* 敞着的阳台 */ ''}
      if (vFace < 1.5) c = balcony(vec2(at.x, at.y - 0.12), vec2(size.x, 9.0), wide, c, 0.0, pick, view, n); else c *= vFace > 3.5 ? 0.78 : 0.7;
    } else if (kind < 4.5) { ${/* 防盗窗 */ ''}
      float bars = max(share(at.x / 0.13, 0.2, wide.x / 0.13), share(at.y / 0.42, 0.09, wide.y / 0.42)); vec3 behind = pane(view, n, pick) * 0.72;
      c = isTop ? c * 0.8 : mix(behind, c, bars); glow = lampOf(pick) * isOn * (1.0 - bars) * 0.55 * (isTop ? 0.0 : 1.0);
    } else if (kind < 5.5) { ${/* 店招：自拟的通用词，灯箱夜里亮 */ ''}
      if (isFront && vSize.x > 0.5) {
        float cell = floor(pick * 31.99), tall = size.y * 0.72, w = min(tall * 4.0, size.x * 0.9); vec2 uv = vec2(mid.x / w + 0.5, mid.y / (w * 0.25) + 0.5);
        float ink = 0.0; vec2 dx = dFdx(uv) * vec2(0.25, 0.125), dy = dFdy(uv) * vec2(0.25, 0.125);
        if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) ink = textureGrad(signs, (vec2(mod(cell, 4.0), floor(cell / 4.0)) + clamp(uv, 0.01, 0.99)) * vec2(0.25, 0.125), dx, dy).r;
        vec3 word = dot(c, vec3(0.33)) > 0.6 ? vec3(0.5, 0.17, 0.14) : vec3(0.97, 0.94, 0.86);
        c = mix(c, c * 0.72, 1.0 - band(at.x, 0.05, size.x - 0.05, wide.x) * band(at.y, 0.05, size.y - 0.05, wide.y)); c = mix(c, word, ink); glow = mix(c * 0.62, word, ink);
      } ${HERE?.shops.isUpright ? `else if (isSide && size.y > 2.0) { ${/* 竖招牌：字从上往下一个个排，两面都读得顺。带长音符号的词竖着写不对，空着 */ ''}
        float[32] many = float[32](${HERE.shops.words.map((word) => (word.includes('ー') ? '0.0' : `${[...word].length}.0`)).join()}); float cell = floor(pick * 31.99), count = many[int(cell)], em = min(size.x * 0.82, size.y * 0.94 / max(count, 1.0)), ink = 0.0;
        vec2 q = vec2(vSpot.x > 0.0 ? -mid.x : mid.x, -mid.y) / em + vec2(0.0, count * 0.5), step2 = vec2(0.05, -0.1), dx = dFdx(q) * step2, dy = dFdy(q) * step2;
        if (count > 0.5 && q.y > 0.0 && q.y < count && abs(q.x) < 0.5) ink = textureGrad(signs, (vec2(mod(cell, 4.0), floor(cell / 4.0)) + vec2(0.5 + (floor(q.y) - count * 0.5 + 0.5 + q.x) * 0.2, 0.5 - (fract(q.y) - 0.5) * 0.8)) * vec2(0.25, 0.125), dx, dy).r;
        vec3 word = dot(c, vec3(0.33)) > 0.6 ? vec3(0.5, 0.17, 0.14) : vec3(0.97, 0.94, 0.86); c = mix(c, word, ink); glow = mix(c * 0.62, word, ink);
      } ` : ''}else { c *= 0.8; glow = vSize.x < 0.5 && isSide ? c * 0.8 : vec3(0.0); }
    } else if (kind < 6.5) { if (isTop || isFront) c = mix(c, vec3(0.92, 0.9, 0.84), share(at.x / 0.5, 0.5, wide.x / 0.5) * step(0.4, pick)); else c *= 0.8; } ${/* 雨篷 */ ''}
    else if (kind < 7.5) { ${/* 太阳能板 */ ''}
      if (isTop) { float lines = max(1.0 - share(at.x / 0.6, 0.95, wide.x / 0.6), 1.0 - share(at.y / 0.5, 0.95, wide.y / 0.5)); c = mix(mix(c, skyAt(reflect(view, n).y), 0.16 + 0.3 * pow(1.0 - abs(dot(view, n)), 3.0)), vec3(0.62), lines * 0.8); } else c = vec3(0.6, 0.61, 0.6);
    } else if (kind < 8.5) { ${/* 门和屋顶小间 */ ''}
      if (isFront && vSize.x > 2.8) { c = mix(c, vec3(0.36, 0.4, 0.42), band(mid.x, -0.5, 0.5, wide.x) * band(at.y, 0.0, 2.05, wide.y)); } else if (isFront) { float leaf = max(band(abs(mid.x), 0.0, 0.03, wide.x), 1.0 - band(at.x, 0.08, size.x - 0.08, wide.x)); c = mix(c * (1.0 - 0.16 * share(at.y / 0.6, 0.12, wide.y / 0.6)), c * 1.5 + 0.06, leaf * 0.7); glow = vec3(1.0, 0.85, 0.6) * 0.3 * band(at.y, 1.5, size.y - 0.1, wide.y); }
      else if (isSide && vSize.x > 2.8) c = mix(c, vec3(0.4, 0.44, 0.46), share(at.x / 2.4 - 0.3, 0.3, wide.x / 2.4) * band(at.y, 1.3, 2.0, wide.y));
    } else if (kind < 9.5) { ${/* 晾着的衣服：一件一件，下摆长短不一 */ ''}
      float unit = 0.46, k = floor(at.x / unit), own = hash(vec2(k, pick * 91.0)), f = fract(at.x / unit); if (own < 0.18 || f > 0.86 || size.y - at.y > 0.4 + 0.5 * fract(own * 7.0) || isTop) discard;
      c = own < 0.36 ? vec3(0.87, 0.87, 0.85) : own < 0.5 ? vec3(0.42, 0.52, 0.66) : own < 0.64 ? vec3(0.76, 0.45, 0.42) : own < 0.76 ? vec3(0.83, 0.74, 0.55) : own < 0.88 ? vec3(0.35, 0.38, 0.44) : vec3(0.6, 0.7, 0.62); c *= 0.93 + 0.1 * f;
    } else if (kind < 10.5) { ${/* 冷却塔和风机 */ ''}
      if (isTop) { float r = length(vSpot.xz - vec2(0.0, vCode.z < 0.0 ? 0.0 : 0.5)) * 2.0; c = mix(vec3(0.3, 0.32, 0.33), c, share(r * 5.0, 0.3, fwidth(r) * 5.0)); } else c = mix(c, c * 0.62, share(at.y / 0.22, 0.45, wide.y / 0.22) * band(at.y, size.y * 0.12, size.y * 0.6, wide.y));
    } else if (kind < 11.5) { if (!isTop) c = mix(c, c * 0.62, share(at.y / 0.16, 0.45, wide.y / 0.16) * band(at.x, 0.2, size.x - 0.2, wide.x) * band(at.y, 0.2, size.y - 0.2, wide.y)); else c *= 1.0 - 0.1 * share(at.x / 1.2, 0.05, wide.x / 1.2); }
    else if (kind < 12.5) { vec2 grid = vec2(share(at.x / 1.8, 0.94, wide.x / 1.8), share(at.y / 1.8, 0.94, wide.y / 1.8)); c = mix(vec3(0.85), pane(view, n, 0.7), grid.x * grid.y); glow = vec3(1.0, 0.9, 0.72) * grid.x * grid.y * 0.8; }
    else if (kind < 13.5) { if (isTop) c *= 0.82 + 0.36 * mix(0.5, noise(at * 3.0 + pick * 50.0), clear(0.5, max(wide.x, wide.y))); else c = vec3(0.68, 0.64, 0.57); }
    else if (kind < 14.5) { if (isFront) { float hole = band(at.x, 0.2, size.x - 0.2, wide.x) * band(at.y, 0.42, size.y - 0.1, wide.y), bars = max(band(abs(mid.x), 0.0, 0.035, wide.x), 0.0); c = mix(vec3(0.82, 0.78, 0.7), mix(pane(view, n, pick), vec3(0.8), bars), hole); glow = lampOf(0.3) * hole * step(fract(vAt.x * 0.013), 0.4) * 0.6; } else if (isTop) c *= 1.0 - 0.22 * share(at.y / 0.3, 0.25, wide.y / 0.3); else c = vec3(0.74, 0.69, 0.6); }
    else if (kind < 15.5) { if (isFront) { float edge = 1.0 - band(at.x, 0.15, size.x - 0.15, wide.x) * band(at.y, 0.15, size.y - 0.15, wide.y); vec2 q = mid / size; vec3 other = vec3(0.92, 0.88, 0.78); float disc = length(q * vec2(size.x / size.y, 1.0) - vec2(0.3 * (pick - 0.5), 0.0)); ${HERE ? `float way = fract(pick * 7.0); if (way > 0.66) c = mix(c, other, step(0.5, fract((q.x + q.y) * 3.0))); else if (way > 0.33) c = mix(c, other, step(q.x * (pick > 0.5 ? 1.0 : -1.0), -0.12) * step(-0.3, q.y)); else ` : ''}c = mix(c, other, 1.0 - smoothstep(0.24, 0.24 + fwidth(disc), disc)); c = mix(c, c * 1.18, step(q.y, -0.22)); glow = c * 0.9; c = mix(c, vec3(0.7), edge); } else c *= 0.7; } ${/* 广告牌：自拟的几何图案 */ ''}
    ${BUILT ? `else if (kind > 16.5) { ${/* 铁栏杆和铁楼梯：空的地方看得穿 */ ''}
      vec2 q = at / size; float up = (abs(q.y - q.x) - 0.04) * size.y;
      if (pick > 0.5 ? !isFront || (up > 0.12 && abs(up - 0.85) > 0.05) : isTop || vFace < 1.5 && at.y < size.y - 0.07 && at.y > 0.1 && share(at.x / 0.16, 0.2, wide.x / 0.16) < 0.5) discard;
    }` : ''}else { if (!isTop) c *= 1.0 - 0.12 * share(at.y / 0.55, 0.08, wide.y / 0.55); }
    ${snowOn('float(isTop && kind < 16.5) * (kind > 6.5 && kind < 7.5 ? 0.35 : 0.9)')}
    c = lit(c, n); if (!isTop) c *= mix(0.9, 1.0, clamp(vSpot.y * 2.0, 0.0, 1.0)); if (vFace > 2.5) c *= 0.82;
    ${/* 天色把不发光的面压暗，灯不压 */ ''}
    c *= daylight; gl_FragColor = vec4(hazeGlow(mix(c, max(c, glow), night * step(0.001, dot(glow, glow)))), 1.0);
  }`, { side: DoubleSide }, own as unknown as Record<string, IUniform>)
