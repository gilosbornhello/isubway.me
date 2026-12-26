import { Vector3 } from 'three'
import type { Rgb } from './city-geometry.ts'
import { STONE, WHITE, type Pen } from './city-landmarks-pen.ts'
import type { Parts } from './sight-parts.ts'
import { arcade, blocks, curtain, film, pitch, seats, sized } from './sight-skin.ts'

// 带膜顶的露天球场，两座共用一种画法，尺寸各给各的。
// 上海体育场：东西 288.4 m、南北 274.4 m、高 70.6 m、悬挑 73.5 m、马鞍形、西高东低是公开的。分 32 段只见到搜索摘录，其余标高是推定。
// 虹口足球场：22 个开间的悬挑钢架吊着一圈白膜，东西高、南北低，遮住全部座位，中间露出 105 × 70 m 的球场。
// 公开：22 个看台、47 个包厢、场地尺寸。推定：看台下五层、钢架加索和膜（只见到搜索摘录），各处标高、钢架截面、座席颜色。依据见 data/shanghai/city-sights.md。

export interface Bowl {
  readonly bays: number
  /** 屋盖外圈的半宽、半长，最高处；南北比东西低 dipM 的两倍 */ readonly a: number; readonly b: number; readonly topM: number; readonly dipM: number; /** 东边比西边低多少 */ readonly tiltM: number
  /** 场地中心比外框中心偏多少 */ readonly x: number; readonly z: number
  /** 屋盖里口、看台前沿、上下层分界的半宽和半长 */ readonly hole: readonly [number, number]; readonly front: readonly [number, number]; readonly middle: readonly [number, number]
  readonly seat: Rgb; readonly hasTrack: boolean
}
/** 场地中心照 OpenStreetMap 的球场 */
export const hongkou = ({ w, d, topM }: { readonly w: number; readonly d: number; readonly topM: number }): Bowl => ({ bays: 22, a: w / 2 * 0.97, b: d / 2 * 0.97, topM, dipM: 6, tiltM: 0, x: 5, z: -4, hole: [47, 62], front: [43, 60], middle: [68, 80], seat: [0.3, 0.44, 0.64], hasTrack: false })
export const eightyThousand = (topM: number): Bowl => ({ bays: 32, a: 144.2, b: 137.2, topM, dipM: 11, tiltM: 9, x: 0, z: 0, hole: [70.7, 92], front: [52, 90], middle: [92, 110], seat: [0.62, 0.36, 0.3], hasTrack: true })
const RUNNING: Rgb = [0.62, 0.33, 0.27], TURF: Rgb = [0.42, 0.56, 0.3], TRUSS: Rgb = [0.9, 0.91, 0.92], CABLE: Rgb = [0.7, 0.73, 0.76], PALE: Rgb = [0.94, 0.95, 0.95], GLAZE: Rgb = [0.55, 0.68, 0.74]
const DECK_M = 6, WALL_M = 21, BOX_M = { low: 11, high: 14.6 } as const

/** 方中带圆的一圈，p 越大越方 */
const ringAt = (a: number, b: number, angle: number, p = 2, cx = 0, cz = 0): readonly [number, number] => {
  const c = Math.cos(angle), s = Math.sin(angle), r = (Math.abs(c) ** p + Math.abs(s) ** p) ** (-1 / p)
  return [cx + a * r * c, cz + b * r * s]
}
function planOf({ bays, a, b, topM, dipM, tiltM, x: cx, z: cz, hole, front, middle }: Bowl, parted = 2) {
  const count = bays * parted, angleAt = (k: number): number => k / count * 2 * Math.PI
  const crestAt = (k: number) => topM - dipM + dipM * Math.cos(2 * angleAt(k)) - tiltM * (1 + Math.cos(angleAt(k))) / 2, tent = (k: number) => k % 2
  const outer = (share: number, k: number) => ringAt(a * share, b * share, angleAt(k))
  /** t 从外檐 0 到里檐 1；开间中间的膜绷低一些 */
  const roof = (t: number, k: number): Rgb => {
    const [ox, oz] = outer(1 - 0.045 * tent(k), k), [ix, iz] = ringAt(...hole, angleAt(k), 2.6, cx, cz), crest = crestAt(k), y = t < 0.3 ? crest - 13 * (1 - t / 0.3) ** 1.5 : crest - 6 * ((t - 0.3) / 0.7) ** 1.3
    return [ox + (ix - ox) * t, y - tent(k) * 2.8, oz + (iz - oz) * t]
  }
  return { count, angleAt, crestAt, outer, roof, front: (k: number) => ringAt(...front, angleAt(k), 5, cx, cz), middle: (k: number) => ringAt(...middle, angleAt(k), 3, cx * 0.6, cz * 0.6) }
}

export function drawBowl(pen: Pen, bowl: Bowl): void { pen.twice(() => { layBowl(pen, bowl) }, () => { layBowl(pen, bowl, true) }) }
/** isHigh：几公里高处看的一份。墙和看台一个开间一段，藏在屋檐下的不画；膜照样一顶顶，换过去才不跳 */
function layBowl(pen: Pen, bowl: Bowl, isHigh = false): void {
  const { count, crestAt, outer, front, middle } = planOf(bowl, isHigh ? 1 : 2), inside = new Vector3(0, 8, 0), SEAT = bowl.seat, all = <T>(draw: (k: number) => T): T[] => Array.from({ length: count }, (_, k) => draw(k))
  const ring = (at: (k: number) => readonly [number, number], y: number | ((k: number) => number)) => all((k) => { const [x, z] = at(k); return new Vector3(x, typeof y === 'number' ? y : y(k), z) })
  const wall = (share: number, from: number, to: number, top = share) => [ring((k) => outer(share, k), from), ring((k) => outer(top, k), to)] as const
  // 底座一圈平台，上面是玻璃外墙，斜着往外挑
  pen.clad(sized(arcade(), 7.4, DECK_M), () => { const [low, high] = wall(0.95, 0, DECK_M); pen.band(low, high, STONE, true, undefined, inside) })
  pen.clad(blocks(), () => { pen.band(ring((k) => outer(0.95, k), DECK_M), ring((k) => outer(0.87, k), DECK_M), [0.72, 0.7, 0.66], true, 1) })
  pen.clad(sized(curtain(), 1.75, 3.75), () => { const [low, high] = wall(0.87, DECK_M, isHigh ? WALL_M + 1.6 : WALL_M, isHigh ? 0.91 : 0.9); pen.band(low, high, GLAZE, true, undefined, inside) })
  const backAt = (k: number) => crestAt(k) - 15
  pen.clad(sized(film(), 3.5, 3), () => {
    const [low, high] = wall(0.9, WALL_M, WALL_M + 1.6, 0.91)
    if (!isHigh) pen.band(low, high, WHITE, true, undefined, inside)
    if (!isHigh) pen.band(high, ring((k) => outer(0.84, k), backAt), STONE, true, undefined, inside)
  })
  // 上层看台、一圈包厢、下层看台
  pen.clad(seats(), () => {
    pen.band(ring((k) => outer(0.84, k), backAt), ring(middle, isHigh ? BOX_M.low : BOX_M.high), SEAT, true, 1)
    pen.band(ring((k) => { const [x, z] = middle(k), [p, q] = front(k); return [x + (p - x) * 0.04, z + (q - z) * 0.04] }, BOX_M.low), ring(front, 1.8), SEAT, true, 1)
  })
  if (!isHigh) pen.clad(sized(curtain(), 3.2, 3.7), () => { pen.band(ring(middle, BOX_M.low), ring(middle, BOX_M.high), GLAZE, true) })
  if (!isHigh) pen.band(ring(front, 0), ring(front, 1.8), STONE, true)
  pen.prism(all(front), 0, 0.3, bowl.hasTrack ? RUNNING : TURF)
  pen.within(bowl.x, bowl.z, 0, () => { pen.clad(pitch(), () => { pen.prism([[-37, -55], [37, -55], [37, 55], [-37, 55]], 0.3, 0.5, TURF) }) })
  // 膜：一间一个小帐篷
  const tents = planOf(bowl), rows = (isHigh ? [0, 0.3, 1] : [0, 0.15, 0.3, 0.62, 1]).map((t) => Array.from({ length: tents.count }, (_, k) => new Vector3(...tents.roof(t, k))))
  pen.clad(sized(film(), 4, 5), () => { rows.slice(1).forEach((row, i) => { pen.band(rows[i] ?? row, row, PALE, true, 1) }) })
}

export function bowlParts(parts: Parts, bowl: Bowl): void {
  const { count: COUNT, angleAt, roof, outer, front } = planOf(bowl), FIELD = { x: bowl.x, z: bowl.z, wideM: 70, longM: 105 }
  const lift = ([x, y, z]: Rgb, by: number): Rgb => [x, y + by, z], mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
  const big = { isRound: true, seenM: 1400 } as const, web = { isRound: true, seenM: 700 } as const, wire = { isRound: true, seenM: 900 } as const
  for (let k = 0; k < COUNT; k += 2) {
    const [fx, fz] = outer(0.93, k), crest = lift(roof(0.3, k), 0.5), head = lift(crest, 4.2), tip = lift(roof(1, k), 0.6), eave = lift(roof(0, k), 0.4), root: Rgb = [fx, 20, fz]
    parts.rod([fx, DECK_M, fz], root, 1.5, TRUSS, 1.5, big)
    parts.rod(root, head, 1.5, TRUSS, 1.5, { ...big, taper: 0.5 })
    parts.rod(crest, tip, 0.75, TRUSS, 0.75, { ...big, taper: 0.7 })
    // 膜下面的下弦和腹杆，坐在看台上抬头看得见
    const heel = lift(roof(0.24, k), -4.6), toe = lift(tip, -2)
    parts.rod(heel, toe, 0.6, TRUSS, 0.6, big)
    for (let i = 0; i < 6; i++) parts.rod(mix(heel, toe, i / 6), mix(lift(crest, -1), tip, (i + (i % 2 ? 0 : 1)) / 6), 0.32, TRUSS, 0.32, { isRound: true, seenM: 260 })
    parts.rod(head, mix(crest, tip, 0.55), 0.16, CABLE, 0.16, wire); parts.rod(head, mix(crest, tip, 0.95), 0.16, CABLE, 0.16, wire); parts.rod(head, eave, 0.18, CABLE, 0.18, wire)
    parts.rod(eave, [fx, DECK_M + 0.3, fz], 0.18, CABLE, 0.18, wire)
  }
  for (let k = 0; k < COUNT; k++) {
    const lip = roof(1, k), next = roof(1, k + 1), eave = roof(0, k), after = roof(0, k + 1), turn = angleAt(k)
    parts.rod(lip, next, 0.5, TRUSS, 0.5, web); parts.rod(eave, after, 0.36, TRUSS, 0.36, web)
    // 里檐下一排场灯
    parts.rod(lift(mix(lip, next, 0.25), -0.9), lift(mix(lip, next, 0.75), -0.9), 0.7, [0.93, 0.94, 0.92], 0.35, { seenM: 900, lamp: 1 })
    // 玻璃外墙的竖肋，和平台栏杆
    for (const by of [0, 1 / 3, 2 / 3]) { const [x, z] = outer(0.875, k + by), [p, q] = outer(0.905, k + by); parts.rod([x, DECK_M, z], [p, WALL_M, q], 0.22, TRUSS, 0.6, { seenM: 420, turn }) }
    const [x, z] = outer(0.945, k), [p, q] = outer(0.945, k + 1)
    parts.rod([x, 7.1, z], [p, 7.1, q], 0.08, CABLE, 0.08, { seenM: 240 })
    for (const t of [0, 0.25, 0.5, 0.75]) parts.rod([x + (p - x) * t, DECK_M, z + (q - z) * t], [x + (p - x) * t, 7.1, z + (q - z) * t], 0.06, CABLE, 0.06, { seenM: 150 })
    // 场边一圈挡板，只有颜色没有字
    const [ax, az] = front(k), [bx, bz] = front(k + 1), pull = 0.93
    parts.rod([FIELD.x + (ax - FIELD.x) * pull, 0.8, FIELD.z + (az - FIELD.z) * pull], [FIELD.x + (bx - FIELD.x) * pull, 0.8, FIELD.z + (bz - FIELD.z) * pull], 0.12, k % 3 ? [0.86, 0.88, 0.9] : [0.28, 0.42, 0.62], 0.9, { seenM: 420 })
  }
  // 底座外一圈台阶，隔一个拱门一处检票口：雨棚、立柱、三台闸机
  for (let k = 0; k < COUNT; k++) {
    for (let i = 0; i < 3; i++) { const [x, z] = outer(0.957 + i * 0.008, k), [p, q] = outer(0.957 + i * 0.008, k + 1); parts.rod([x, 0.42 - i * 0.16, z], [p, 0.42 - i * 0.16, q], 1.1, [0.78, 0.76, 0.72], 0.17, { seenM: 420 }) }
    if (k % 2) continue
    const [x, z] = outer(0.968, k + 0.5)
    parts.within(x, z, angleAt(k + 0.5), () => {
      parts.box(0, 0, 3.2, 6, 3.3, 3.5, TRUSS, { seenM: 520 })
      parts.box(0, 0, 2.6, 5.4, 3.24, 3.3, WHITE, { seenM: 300, lamp: 1 })
      for (const by of [-2.6, 2.6]) parts.post(1.3, by, 0.09, 0, 3.3, CABLE, { seenM: 260 })
      for (const by of [-1.5, 0, 1.5]) parts.box(0.6, by, 1.3, 0.3, 0.2, 1.2, [0.34, 0.4, 0.45], { seenM: 220 })
    })
  }
  // 平台四角的大台阶，贴着底座往下走
  for (const share of [0.09, 0.41, 0.59, 0.91]) {
    const k = Math.round(share * COUNT), [x, z] = outer(0.975, k), a = angleAt(k)
    parts.within(x, z, a + Math.PI / 2, () => { for (let i = 0; i < 18; i++) parts.box((i - 9) * 0.62, 0, 0.64, 4.4, 0, DECK_M * (i + 1) / 18, [0.76, 0.75, 0.72], { seenM: 330 }) })
  }
  parts.within(FIELD.x, FIELD.z, 0, () => {
    for (const side of [-1, 1]) {
      const z = side * FIELD.longM / 2
      for (const x of [-3.66, 3.66]) { parts.rod([x, 0.5, z], [x, 2.94, z], 0.14, WHITE, 0.14, { seenM: 420 }); parts.rod([x, 2.94, z], [x, 0.5, z + side * 2], 0.07, WHITE, 0.07, { seenM: 260 }) }
      parts.rod([-3.66, 2.94, z], [3.66, 2.94, z], 0.14, WHITE, 0.14, { seenM: 420 })
      parts.box(-FIELD.wideM / 2 - 2.4, side * 12, 1.4, 9, 0.5, 2.6, [0.62, 0.74, 0.8], { seenM: 420 })
    }
  })
  // 广场上的灯
  for (let k = 1; k < COUNT; k += 2) { const [x, z] = outer(1, k); parts.post(x, z, 0.08, 0, 6.6, [0.42, 0.45, 0.47], { seenM: 260 }); parts.box(x, z, 0.8, 0.3, 6.6, 6.8, WHITE, { seenM: 380, lamp: 1 }) }
}
