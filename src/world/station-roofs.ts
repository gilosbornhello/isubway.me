import type { StationStyle } from '../line/station-styles.ts'
import type { Range } from './frame.ts'
import type { Finish } from './materials.ts'
import { shade, type Kit } from './station-pen.ts'
import { bays, type Paint } from './station-walls.ts'

// 站台上方：地下的吊顶、拱、管线，露天的站棚。名字对着 station-styles.ts 里的 ROOFS。

export interface RoofSpot {
  readonly range: Range; readonly middleM: number
  /** 从哪到哪，已经带上左右的正负号，left < right */
  readonly left: number; readonly right: number
  /** 靠轨道的两边（露天才分）：缩进去的檐口包线路色 */
  readonly isUnder: boolean
}
type Painter = (kit: Kit, spot: RoofSpot, paint: Paint) => void
/** 露天站棚的檐口高度。再低会挡住驾驶室看站台，也挡住车外看车身 */
const EAVE_M = 4.9
const midOf = ({ left, right }: RoofSpot) => (left + right) / 2
const arcs = (from: number, to: number, count: number) => Array.from({ length: count + 1 }, (_, i) => from + (to - from) * i / count)
const strip = (kit: Kit, range: Range, at: number, halfM: number, height: number, paint: Paint) => kit.sheet(range, [[at - halfM, height], [at + halfM, height]], [paint.light])

const PAINTERS: Partial<Record<StationStyle['roof'], Painter>> = {
  /** 井字梁，格子里嵌灯 */
  coffer(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot)
    kit.sheet(range, [[left, 5.35], [right, 5.35]], [shade(paint.roof, 0.72)])
    for (const at of [left + 0.2, c, right - 0.2]) kit.box(range, [at - 0.2, at + 0.2], [4.85, 5.35], paint.roof)
    for (const { fromM, toM } of bays(range, spot.middleM, 4.8)) {
      kit.box({ fromM, toM: fromM + 0.45 }, [left, right], [4.85, 5.35], paint.roof)
      for (const [a, b] of [[left + 0.8, c - 0.6], [c + 0.6, right - 0.8]] as const) kit.face([fromM + 1.3, a, 5.32], [toM - 0.85, a, 5.32], [toM - 0.85, b, 5.32], [fromM + 1.3, b, 5.32], paint.light)
    }
  },
  /** 一排横着的格栅，后面是暗的 */
  louver(kit, spot, paint) {
    const { range, left, right } = spot
    kit.sheet(range, [[left, 5.45], [right, 5.45]], [paint.dark])
    for (const { fromM } of bays(range, spot.middleM, 1.2)) kit.box({ fromM, toM: fromM + 0.1 }, [left, right], [4.8, 5.1], paint.roof)
    for (const at of [left + (right - left) * 0.25, left + (right - left) * 0.75]) strip(kit, range, at, 0.12, 4.78, paint)
  },
  /** 顶板和管线露在外面：风管、水管、线槽，每隔一段一道吊架 */
  pipes(kit, spot, paint) {
    const { range, left, right } = spot, wide = right - left
    kit.sheet(range, [[left, 5.6], [right, 5.6]], [shade(paint.roof, 0.62)])
    kit.box(range, [left + wide * 0.42, left + wide * 0.64], [5, 5.4], shade(paint.metal, 1.25))
    for (const [share, radius, own] of [[0.16, 0.17, paint.accent], [0.26, 0.11, paint.metal], [0.76, 0.17, paint.metal], [0.86, 0.09, paint.accent]] as const) {
      const at = left + wide * share, ring = arcs(0, 2 * Math.PI, 6).map((a) => [at + Math.cos(a) * radius, 5.2 + Math.sin(a) * radius] as const)
      kit.sheet(range, ring, [0.95, 1, 0.95, 0.8, 0.7, 0.8].map((by) => shade(own, by)))
    }
    for (const { fromM } of bays(range, spot.middleM, 4.8)) {
      kit.box({ fromM, toM: fromM + 0.1 }, [left + 0.2, right - 0.2], [4.9, 4.98], paint.metal)
      for (const at of [left + 0.5, right - 0.5]) kit.rod([fromM + 0.05, at, 4.98], [fromM + 0.05, at, 5.6], 0.025, paint.metal)
    }
    for (const at of [left + wide * 0.34, left + wide * 0.7]) strip(kit, range, at, 0.08, 4.86, paint)
  },
  /** 整片拱顶，肋一道一道，灯藏在拱脚 */
  vault(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), half = (right - left) / 2, at = (i: number, up = 0) => { const a = Math.PI * i / 10; return [c - Math.cos(a) * (half - up), 4.45 + Math.sin(a) * (1.45 - up)] as const }
    const ring = arcs(0, 10, 10).map((i) => at(i))
    kit.sheet(range, ring, arcs(0, 9, 9).map((i) => shade(paint.roof, 0.82 + 0.18 * Math.sin(Math.PI * (i + 0.5) / 10))))
    for (const { fromM } of bays(range, spot.middleM, 4.8)) kit.sheet({ fromM, toM: fromM + 0.35 }, arcs(0, 10, 10).map((i) => at(i, 0.1)), [shade(paint.roof, 1.08)])
    for (const s of [left + 0.35, right - 0.35]) { kit.box(range, [s - 0.3, s + 0.3], [4.36, 4.46], paint.accent); strip(kit, range, s, 0.16, 4.48, paint) }
  },
  /** 横着折的板，一折高一折低 */
  folded(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot)
    for (const { fromM, toM } of bays(range, spot.middleM, 4.8)) {
      const m = (fromM + toM) / 2
      kit.face([fromM, left, 4.85], [fromM, right, 4.85], [m, right, 5.65], [m, left, 5.65], paint.roof)
      kit.face([m, left, 5.65], [m, right, 5.65], [toM, right, 4.85], [toM, left, 4.85], shade(paint.roof, 0.8))
      kit.box({ fromM: fromM - 0.05, toM: fromM + 0.12 }, [left, right], [4.78, 4.88], paint.accent)
      kit.face([m - 0.15, c - 2, 5.6], [m + 0.15, c - 2, 5.6], [m + 0.15, c + 2, 5.6], [m - 0.15, c + 2, 5.6], paint.light)
    }
  },
  /** 白色的波浪：几条并排，浪头前后错开 */
  wave(kit, spot, paint) {
    const { range, left, right } = spot, ribs = 7, wide = (right - left) / ribs
    kit.sheet(range, [[left, 5.75], [right, 5.75]], [shade(paint.roof, 0.6)])
    for (let i = 0; i < ribs; i++) {
      const at = left + i * wide, height = (m: number) => 5.12 + 0.36 * Math.sin((m - spot.middleM) * 0.55 + (i - (ribs - 1) / 2) * 0.75)
      kit.sheet(range, (m) => [[at + 0.06, height(m) + 0.2], [at + 0.06, height(m)], [at + wide - 0.1, height(m)], [at + wide - 0.1, height(m) + 0.2]], [shade(paint.roof, 0.8), paint.roof, shade(paint.roof, 0.9)], 1.6)
    }
    for (const at of [left + 0.02, right - 0.02]) strip(kit, range, at, 0.08, 5, paint)
  },
  /** 帐篷顶：一顶一顶，条纹从尖上撒下来 */
  tent(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot)
    for (const { fromM, toM } of bays(range, spot.middleM, 9.6)) {
      const peak = [(fromM + toM) / 2, c, 5.9] as const, count = 6
      const rim = [...arcs(0, 1, count).slice(0, -1).map((t) => [fromM + (toM - fromM) * t, left] as const), ...arcs(0, 1, 3).slice(0, -1).map((t) => [toM, left + (right - left) * t] as const), ...arcs(1, 0, count).slice(0, -1).map((t) => [fromM + (toM - fromM) * t, right] as const), ...arcs(1, 0, 3).slice(0, -1).map((t) => [fromM, left + (right - left) * t] as const)]
      rim.forEach(([m, l], i) => { const [n, k] = rim[(i + 1) % rim.length] ?? [m, l]; kit.face([m, l, 4.6], [n, k, 4.6], peak, peak, i % 2 ? paint.accent : paint.roof) })
      kit.post(peak[0], c, [5.2, 5.6], 0.35, paint.light, 6)
    }
  },
  /** 中间一条天窗，亮着天光 */
  skylight(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), w = (right - left) * 0.24
    kit.sheet(range, [[left, 4.8], [c - w, 4.8], [c - w * 0.7, 5.75], [c + w * 0.7, 5.75], [c + w, 4.8], [right, 4.8]], [paint.roof, shade(paint.roof, 1.1), paint.light, shade(paint.roof, 1.1), paint.roof])
    for (const { fromM } of bays(range, spot.middleM, 2.4)) kit.box({ fromM, toM: fromM + 0.14 }, [c - w * 0.8, c + w * 0.8], [5.5, 5.74], paint.accent)
    for (const at of [(left + c - w) / 2, (right + c + w) / 2]) strip(kit, range, at, 0.08, 4.78, paint)
  },

  // ---- 露天 ----
  /** 平棚，下面一道道横梁 */
  beam(kit, spot, paint) {
    const { range, left, right } = spot
    kit.box(range, [left, right], [EAVE_M + 0.15, EAVE_M + 0.3], paint.roof)
    for (const { fromM } of bays(range, spot.middleM, 4.8)) kit.box({ fromM, toM: fromM + 0.2 }, [left + 0.1, right - 0.1], [EAVE_M - 0.12, EAVE_M + 0.15], paint.accent)
  },
  /** 海鸥翅膀：中间低，两边扬起 */
  gull(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), wing = (up: number) => [[left, 5.75 + up], [(left + c) / 2, 5.15 + up], [c, 4.8 + up], [(right + c) / 2, 5.15 + up], [right, 5.75 + up]] as const
    kit.sheet(range, wing(0), [0.95, 0.8, 0.8, 0.95].map((by) => shade(paint.roof, by)))
    kit.sheet(range, wing(0.16), [paint.roof])
    drawPurlins(kit, range, [0.15, 0.4, 0.65, 0.9].flatMap((t) => [c + (left - c) * t, c + (right - c) * t].map((at) => [at, t < 0.5 ? 4.8 + 0.7 * t : 5.15 + 1.2 * (t - 0.5)] as const)), paint.metal)
    for (const { fromM } of bays(range, spot.middleM, 4.8)) kit.sheet({ fromM, toM: fromM + 0.14 }, wing(-0.14), [shade(paint.roof, 0.7)])
    for (const { fromM } of bays(range, spot.middleM, 9.6)) for (const at of [(left * 1.4 + c * 0.6) / 2, (right * 1.4 + c * 0.6) / 2]) kit.rod([fromM + 0.2, c, 4.2], [fromM + 0.2, at, 5.28], 0.09, paint.accent)
  },
  /** 弧顶 */
  arch(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), half = (right - left) / 2, ring = (up: number) => arcs(0, 8, 8).map((i) => { const a = Math.PI * (0.12 + 0.76 * i / 8); return [c - Math.cos(a) / Math.cos(Math.PI * 0.12) * half, EAVE_M + (Math.sin(a) - Math.sin(Math.PI * 0.12)) * 1.75 + up] as const })
    kit.sheet(range, ring(0), [shade(paint.roof, 0.84)])
    kit.sheet(range, ring(0.12), arcs(0, 7, 7).map((i) => shade(paint.roof, 0.88 + 0.03 * i)))
    for (const { fromM } of bays(range, spot.middleM, 4.8)) kit.sheet({ fromM, toM: fromM + 0.2 }, ring(-0.1), [paint.accent])
    drawPurlins(kit, range, ring(0).filter((_, i) => i > 0 && i < 8), paint.roof)
  },
  /** 一溜坡屋顶，陡的一面是玻璃 */
  saw(kit, spot, paint) {
    const { range, left, right } = spot
    for (const { fromM, toM } of bays(range, spot.middleM, 6.4)) {
      const m = (fromM + toM) / 2
      for (const [a, b, own] of [[fromM, m, paint.roof], [toM, m, shade(paint.roof, 0.86)]] as const) {
        kit.face([a, left, 4.95], [a, right, 4.95], [b, right, 6.15], [b, left, 6.15], own)
        kit.face([a, left, 4.87], [a, right, 4.87], [b, right, 6.03], [b, left, 6.03], shade(paint.accent, 0.85))
      }
      for (const at of [left, right]) kit.face([fromM, at, 4.95], [toM, at, 4.95], [m, at, 6.15], [m, at, 6.15], paint.glass)
      kit.box({ fromM: m - 0.12, toM: m + 0.12 }, [left - 0.05, right + 0.05], [6.08, 6.24], paint.accent)
    }
  },
  /** 两片厚厚的混凝土翼板，中间留一条光 */
  wing(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot)
    for (const [edge, inner] of [[left, c - 0.35], [right, c + 0.35]] as const) kit.sheet(range, [[inner, 4.75], [edge, 5.5], [edge, 5.72], [inner, 5.5], [inner, 4.75]], [shade(paint.roof, 0.8), paint.accent, paint.roof, shade(paint.roof, 0.7)])
    strip(kit, range, c, 0.3, 5.3, paint)
    for (const { fromM } of bays(range, spot.middleM, 9.6)) kit.box({ fromM, toM: fromM + 0.5 }, [c - 1.1, c + 1.1], [4.5, 4.95], paint.roof)
  },
  /** 一朵一朵张开的膜。尖顶不过轨面 7 m：上面可能有公路桥跨过去 */
  membrane(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), wide = right - left
    for (const { fromM, toM } of bays(range, spot.middleM, 9.6)) {
      const m = (fromM + toM) / 2, long = toM - fromM, ring = (r: number) => arcs(0, 12, 12).map((i) => {
        // 边沿接近方形，越往尖上越圆；四角低、边中间高
        const a = 2 * Math.PI * (i + 0.5) / 12, square = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
        const k = r * (r > 0.8 ? square : 1), sag = r > 0.8 ? 0.35 * (square - 1) : 0
        return [m + Math.cos(a) * long / 2 * k, c + Math.sin(a) * wide / 2 * k, 4.95 + (1 - r) ** 1.7 * 2 - sag] as const
      })
      const rings = [ring(1), ring(0.62), ring(0.3), ring(0.07)]
      for (let j = 1; j < rings.length; j++) for (let i = 0; i < 12; i++) {
        const p = rings[j - 1]?.[i], q = rings[j - 1]?.[i + 1], r = rings[j]?.[i + 1], s = rings[j]?.[i]
        if (p && q && r && s) kit.face(p, q, r, s, shade(paint.roof, 0.86 + 0.14 * Math.abs(Math.sin(Math.PI * i / 6))))
      }
      kit.post(m, c, [4.6, 6.85], 0.09, paint.accent, 6)
    }
  },
  /** 中间镂空，两边各一条实的 */
  openwork(kit, spot, paint) {
    const { range, left, right } = spot, wide = right - left, a = left + wide * 0.3, b = right - wide * 0.3
    for (const [from, to] of [[left, a], [b, right]] as const) kit.box(range, [from, to], [EAVE_M + 0.1, EAVE_M + 0.32], paint.roof)
    for (const { fromM, k } of bays(range, spot.middleM, 2.4)) kit.box({ fromM, toM: fromM + 0.18 }, [a, b], [EAVE_M + 0.08, EAVE_M + 0.36], k % 2 ? paint.roof : paint.accent)
  },
  /** 玻璃顶：细钢架上一格一格，中间起一道脊 */
  glass(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), line = (up: number) => [[left, EAVE_M + up], [c, 5.7 + up], [right, EAVE_M + up]] as const
    for (const { fromM, toM, k } of bays(range, spot.middleM, 2.4)) {
      kit.sheet({ fromM, toM }, line(0.1), [shade(paint.glass, k % 2 ? 1.08 : 1), shade(paint.glass, k % 2 ? 0.92 : 0.98)])
      kit.sheet({ fromM, toM: fromM + 0.14 }, line(0), [paint.post])
    }
    for (const [at, height] of [[left, EAVE_M], [c, 5.7], [right, EAVE_M]] as const) kit.box(range, [at - 0.08, at + 0.08], [height - 0.06, height + 0.14], paint.post)
  },
  /** 折扇：扇骨横着跨在站台上，外沿张得最开。西岑专用 */
  fan(kit, spot, paint) {
    const { range, left, right } = spot, c = midOf(spot), low = (l: number) => 5 + 0.1 * Math.abs(l - c), high = (l: number) => 5.5 + 1.35 * Math.abs(l - c) / (right - left) * 2
    for (const { fromM, toM } of bays(range, spot.middleM, 6)) {
      const m = (fromM + toM) / 2
      for (const [a, b] of [[left, c], [c, right]] as const) {
        kit.face([fromM, a, low(a)], [fromM, b, low(b)], [m, b, high(b)], [m, a, high(a)], paint.roof)
        kit.face([toM, a, low(a)], [toM, b, low(b)], [m, b, high(b)], [m, a, high(a)], shade(paint.roof, 0.76))
      }
      for (const edge of [left, right]) for (const [n, h] of [[fromM, low(edge)], [toM, low(edge)]] as const) kit.rod([n, edge, h], [m, edge, high(edge)], 0.1, paint.accent)
      kit.rod([m, c, high(c)], [m, left, high(left)], 0.06, paint.metal)
      kit.rod([m, c, high(c)], [m, right, high(right)], 0.06, paint.metal)
    }
  },
}

/** 灯带装在一条线槽底下，每 4.8 m 一节，节与节之间断开一段，两根吊杆 */
function drawLamps(kit: Kit, spot: RoofSpot, paint: Paint): void {
  const at = midOf(spot)
  strip(kit, spot.range, at, 0.09, 4.62, paint)
  kit.sheet(spot.range, [[at - 0.09, 4.62], [at - 0.15, 4.63], [at - 0.15, 4.72], [at + 0.15, 4.72], [at + 0.15, 4.63], [at + 0.09, 4.62]], [paint.metal])
  for (const { fromM } of bays(spot.range, spot.middleM, 4.8)) {
    kit.box({ fromM, toM: fromM + 0.3 }, [at - 0.17, at + 0.17], [4.595, 4.74], paint.dark)
    kit.rod([fromM + 0.15, at, 4.74], [fromM + 0.15, at, 4.92], 0.015, paint.metal)
  }
}
/** 檩条：顺着站棚的几根方管，贴在顶板底下 */
function drawPurlins(kit: Kit, range: Range, spots: readonly (readonly [number, number])[], own: Finish): void {
  for (const [at, h] of spots) kit.sheet(range, [[at - 0.05, h + 0.02], [at - 0.05, h - 0.09], [at + 0.05, h - 0.09], [at + 0.05, h + 0.02]], [shade(own, 0.8), shade(own, 0.62), shade(own, 0.8)])
}
const EDGE = { beam: [5, 5.32], openwork: [4.96, 5.34], glass: [4.8, 5.05] } as Partial<Record<StationStyle['roof'], readonly [number, number]>>
export function drawRoof(kit: Kit, spot: RoofSpot, roof: StationStyle['roof'], paint: Paint): void {
  if (spot.range.toM - spot.range.fromM < 3) return
  const own = PAINTERS[roof] ?? PAINTERS[spot.isUnder ? 'coffer' : 'beam']
  own?.(kit, spot, paint)
  if (spot.isUnder) return
  // 平的几种包一圈线路色的檐口，其余的檐口自己有形状，只在棚下补一条灯带
  const edge = EDGE[roof]
  if (edge) for (const [a, b] of [[spot.left - 0.06, spot.left], [spot.right, spot.right + 0.06]] as const) kit.box(spot.range, [a, b], edge, paint.line)
  if (roof !== 'wing') drawLamps(kit, spot, paint)
}
