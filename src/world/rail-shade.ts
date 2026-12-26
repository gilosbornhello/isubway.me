import { RAIL_KIND, SLEEPER_M } from './rail-view.ts'

// 着色器里补的铁路细节：道砟、支承块、混凝土接缝和水渍、盖板缝、地砖、盲道、管片螺栓孔。只用算式，不加贴图。
// 图案按一个像素盖住多大来淡出，远了自然抹平，不闪、不起摩尔纹。

const f = (x: number): string => x.toFixed(3)
/** xName 离中线多少米（或沿截面走过多少），yName 是里程 */
export const railGlsl = (xName: string, yName: string): string => `
      float hash2(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.31); }
      /** 没有格子边的起伏，0 到 1 */
      float soft2(vec2 p) { vec2 i = floor(p), q = fract(p); q = q * q * (3.0 - 2.0 * q); return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), q.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + 1.0), q.x), q.y); }
      /** 周期 everyM、半宽 halfM 的一道道线，抹匀后仍是同样的平均深浅 */
      float barAt(float at, float everyM, float halfM) {
        float soft = max(fwidth(at), 1e-4), off = (0.5 - abs(fract(at / everyM) - 0.5)) * everyM, sharp = 1.0 - smoothstep(halfM - soft * 0.5, halfM + soft * 0.5, off);
        return mix(2.0 * halfM / everyM, sharp, clamp(1.5 - 2.0 * soft / everyM, 0.0, 1.0));
      }
      /** 一层石子：每格一个随机的深浅，石缝暗一线 */
      float stones(vec2 at, float sizeM) {
        vec2 p = at / sizeM; p.x += 0.5 * mod(floor(p.y), 2.0); vec2 cell = floor(p), q = fract(p) - 0.5; float tone = hash2(cell);
        vec2 turned = q + (vec2(hash2(cell + 7.1), hash2(cell + 3.7)) - 0.5) * 0.35;
        return (0.72 + 0.5 * tone) * (1.0 - 0.45 * smoothstep(0.3, 0.52, length(turned)));
      }
      float railDetail() {
        float code = fract(vFinish.y + 0.001), x = ${xName}, y = ${yName};
        if (code < 0.04 || vFinish.z > 0.5) return 1.0;
        float pixelM = max(fwidth(x), fwidth(y));
        if (abs(code - ${f(RAIL_KIND.ballast)}) < 0.02) {
          float fade = clamp(1.6 - pixelM * 16.0, 0.0, 1.0), tone = mix(0.9, stones(vec2(x, y), 0.062), fade);
          float tie = barAt(y, ${f(SLEEPER_M)}, 0.12) * (1.0 - smoothstep(1.2, 1.26, abs(x)));
          return mix(tone * (0.9 + 0.12 * soft2(vec2(x, y) * vec2(0.9, 0.5)) + 0.06 * soft2(vec2(x, y) * 2.3)), 1.28, tie) * (1.0 - 0.3 * smoothstep(0.2, 0.0, abs(abs(x) - 0.75)) * (1.0 - tie));
        }
        if (abs(code - ${f(RAIL_KIND.slab)}) < 0.02) {
          float block = barAt(y, ${f(SLEEPER_M)}, 0.145) * (1.0 - smoothstep(0.31, 0.34, abs(abs(x) - 0.7525))), plate = barAt(y, ${f(SLEEPER_M)}, 0.08) * (1.0 - smoothstep(0.16, 0.19, abs(abs(x) - 0.7525)));
          float worn = 0.94 + 0.09 * hash2(floor(vec2(x * 2.0, y * 0.8))), rust = 1.0 - 0.2 * (1.0 - smoothstep(0.05, 0.4, abs(abs(x) - 0.7525)));
          // 支承块比道床亮一截，块与块之间落了灰、颜色深；垫板最深。这样一根一根才数得出来
          float onPlinth = 1.0 - smoothstep(0.42, 0.46, abs(abs(x) - 0.7525));
          return worn * rust * (1.0 - 0.3 * barAt(y, 6.0, 0.012)) * mix(1.0 - 0.3 * onPlinth, 1.6, block) * (1.0 - 0.4 * plate);
        }
        if (abs(code - ${f(RAIL_KIND.cast)}) < 0.02) {
          float stain = smoothstep(0.35, 0.9, soft2(vec2(x * 0.9, y * 0.16)) * 0.6 + soft2(vec2(x * 2.6, y * 0.55)) * 0.4) * clamp(1.3 - pixelM * 6.0, 0.35, 1.0);
          return (0.97 + 0.05 * hash2(vec2(floor(y / 3.0), 1.0))) * (1.0 - 0.55 * barAt(y, 30.0, 0.035)) * (1.0 - 0.2 * barAt(y, 3.0, 0.012)) * (1.0 - 0.06 * stain);
        }
        if (abs(code - ${f(RAIL_KIND.lid)}) < 0.02) return (0.93 + 0.1 * hash2(vec2(floor(y / 0.6), 5.0))) * (1.0 - 0.45 * barAt(y, 0.6, 0.01)) * (1.0 - 0.35 * barAt(y + 0.3, 1.2, 0.035) * (1.0 - smoothstep(0.05, 0.08, abs(x - 0.36))));
        if (abs(code - ${f(RAIL_KIND.tile)}) < 0.02) {
          float seam = max(barAt(x, 0.6, 0.006), barAt(y, 0.6, 0.006));
          return (0.93 + 0.12 * hash2(floor(vec2(x, y) / 0.6))) * (1.0 - 0.42 * seam);
        }
        if (abs(code - ${f(RAIL_KIND.drain)}) < 0.02) {
          // 水沟：沟底积着深浅不一的灰，靠边暗；每 12 m 一块 1.5 m 长的盖板，板上一道道漏水缝
          float dust = 0.82 + 0.2 * hash2(floor(vec2(x * 11.0, y * 1.7))) + 0.12 * hash2(floor(vec2(x * 5.0, y * 0.35))), cover = barAt(y + 3.0, 12.0, 0.75);
          return mix(dust * (1.0 - 0.3 * smoothstep(0.05, 0.13, abs(x))), 1.42 * (1.0 - 0.45 * barAt(y, 0.125, 0.018) * (1.0 - smoothstep(0.08, 0.1, abs(x)))), cover);
        }
        if (abs(code - ${f(RAIL_KIND.soil)}) < 0.015) {
          // 土层：层面高低起伏，一层一个深浅，层里有薄夹层和石子，坡面上有往下淌的水印
          float wave = 0.22 * sin(y * 0.19) + 0.12 * sin(y * 0.47 + 1.7) + 0.1 * (soft2(vec2(y * 0.8, 3.0)) - 0.5), deep = x + wave, bed = floor(deep / 0.85), fade = clamp(1.4 - pixelM * 4.0, 0.0, 1.0);
          float tone = 0.9 + 0.2 * hash2(vec2(bed, 2.0)) - 0.14 * barAt(deep, 0.85, 0.03) - 0.06 * barAt(deep + 0.2, 0.28, 0.015);
          float clod = 0.88 + 0.16 * soft2(vec2(x * 1.3, y * 0.7)) + fade * 0.1 * (soft2(vec2(x, y) * 6.0) - 0.4), pebble = fade * step(0.93, hash2(floor(vec2(x, y) / 0.16))) * (1.0 - smoothstep(0.2, 0.42, length(fract(vec2(x, y) / 0.16) - 0.5)));
          return tone * clod * (1.0 + 0.35 * pebble) * (1.0 - 0.06 * smoothstep(0.4, 0.9, soft2(vec2(x * 0.3, y * 0.9))));
        }
        if (abs(code - ${f(RAIL_KIND.lagging)}) < 0.015) {
          // 喷浆面：粗糙，一段段的施工缝，隔一段一个泄水孔，孔下一道水渍
          float hole = (1.0 - smoothstep(0.05, 0.08, length(vec2(x - 1.9, (abs(fract(y / 2.4) - 0.5)) * 2.4)))), drip = (1.0 - smoothstep(0.03, 0.12, abs(fract(y / 2.4) - 0.5) * 2.4)) * smoothstep(1.9, 2.0, x);
          return (0.9 + 0.16 * hash2(floor(vec2(x, y) * 2.3)) * clamp(1.4 - pixelM * 3.0, 0.0, 1.0)) * (1.0 - 0.3 * barAt(x, 1.5, 0.02)) * (1.0 - 0.6 * hole) * (1.0 - 0.18 * drip);
        }
        // 盲道：直行的是长条，每 0.3 m 一块
        float bars = barAt(x, 0.075, 0.018) * (1.0 - barAt(y, 0.3, 0.02));
        return 0.9 + 0.2 * bars - 0.2 * barAt(y, 0.3, 0.004);
      }
      /** 管片上的螺栓手孔：环缝两侧、块缝两侧各一排 */
      float pockets(float ringAt, float across) {
        float pixelM = max(fwidth(ringAt), fwidth(across)), fade = clamp(1.4 - pixelM * 9.0, 0.0, 1.0);
        if (fade <= 0.0) return 0.0;
        float toRing = (0.5 - abs(fract(ringAt / 1.2) - 0.5)) * 1.2, toBlock = (0.5 - abs(fract(across / 2.88) - 0.5)) * 2.88, alongBlock = abs(fract(across / 0.96 + 0.5) - 0.5) * 0.96, alongRing = abs(fract(ringAt / 0.6) - 0.5) * 0.6;
        float byRing = (1.0 - smoothstep(0.05, 0.065, abs(toRing - 0.17))) * (1.0 - smoothstep(0.07, 0.085, alongBlock)), byBlock = (1.0 - smoothstep(0.05, 0.065, abs(toBlock - 0.17))) * (1.0 - smoothstep(0.07, 0.085, alongRing));
        return fade * max(byRing, byBlock);
      }`
