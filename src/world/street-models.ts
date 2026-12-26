import type { FixtureMore } from '../line/street-style.ts'
import { FACE, box, half, post, wheel, type Kit, type Part, type PartLook, type Pose } from './street-kit.ts'
import type { PropKind } from './city-street-fronts.ts'
import type { VehicleKind } from './street-flow.ts'
import { HERE, inkOf } from './city-style.ts'

// 车、人和街具各由哪些零件拼成。全部原创，没有标志和涂装。
// 车头朝 x，y 向上，z 朝行进方向的右手边，单位米。颜色 0 至 2 是每一份自己的。

const INK = { rubber: 0x26282a, dark: 0x3b3f42, steel: 0x9aa2a5, pale: 0xdfe2df, white: 0xf0efe9, lamp: 0xf6f1df, amber: 0xe8a23c, red: 0xa8352c, wood: 0x9c7f5c, green: 0x3d6b4f, blue: 0x3f6d95, concrete: 0xbdbab2, yellow: 0xe0b23a, rim: 0xb4babd } as const
const D0 = 0, D1 = 1, D2 = 2

// ---- 车 ----

const wheels = (at: readonly number[], wideM: number, r: number, thickM = 0.22): Part[] => at.flatMap((x) => [-1, 1].map((side) => wheel(x, side * (wideM / 2 - thickM / 2 + 0.02), r, thickM, INK.rim)))
const faces = (long: number, wide: number, y: number, tail = y + 0.06): Part[] => [-1, 1].flatMap((side) => [
  box([long / 2 - 0.12, long / 2 + 0.02], [y, y + 0.14], [side * (wide / 2 - 0.22) - 0.18, side * (wide / 2 - 0.22) + 0.18], INK.lamp, { face: FACE.glow, seenM: 150 }), box([-long / 2 - 0.02, -long / 2 + 0.12], [tail, tail + 0.13], [side * (wide / 2 - 0.2) - 0.17, side * (wide / 2 - 0.2) + 0.17], INK.red, { face: FACE.tail, seenM: 150 }),
])
const mirrors = (x: number, y: number, wide: number, high = 0.14): Part[] => [-1, 1].map((side) => box([x - 0.05, x + 0.07], [y, y + high], [side * (wide / 2 + 0.09) - 0.09, side * (wide / 2 + 0.09) + 0.09], D0, { seenM: 48 }))
const plates = (long: number, y: number): Part[] => [1, -1].map((end) => box([end * long / 2 - 0.03, end * long / 2 + 0.03], [y, y + 0.13], half(0.42), INK.white, { seenM: 40 }))
/** 小车：下半身、机盖和后备箱、玻璃、车顶、保险杠、门缝 */
const small = (long: number, wide: number, sillM: number, beltM: number, topM: number, cabin: readonly [number, number], front: number, back: number): Part[] => [
  box([-long / 2, long / 2], [sillM, beltM], half(wide), D0, { front: 0.1, back: 0.08, side: 0.07, seenM: 860 }), box(cabin, [beltM, topM], half(wide - 0.16), 0x2b343a, { face: FACE.glass, front, back, side: 0.17, seenM: 620 }),
  box([cabin[0] + back - 0.06, cabin[1] - front + 0.06], [topM - 0.03, topM + 0.03], half(wide - 0.46), D0, { seenM: 300 }),
  box([long / 2 - 0.3, long / 2 + 0.05], [sillM - 0.04, sillM + 0.2], half(wide - 0.06), INK.dark, { seenM: 70 }), box([-long / 2 - 0.05, -long / 2 + 0.3], [sillM - 0.04, sillM + 0.2], half(wide - 0.06), INK.dark, { seenM: 70 }),
  box([-long / 2 + 0.5, long / 2 - 0.5], [0.13, sillM + 0.05], half(wide - 0.3), 0x1c1d1f, { seenM: 120 }),
  ...[cabin[0] + back * 0.75, (cabin[0] + back + cabin[1] - front) / 2, cabin[1] - front * 0.75].map((x) => box([x - 0.035, x + 0.035], [beltM, topM - 0.02], half(wide - 0.24), D0, { side: 0.12, seenM: 60 })),
  ...[-1, 1].map((side) => box([-0.35, -0.17], [beltM - 0.13, beltM - 0.1], [side * wide / 2 - 0.05, side * wide / 2 - 0.01], INK.steel, { seenM: 36 })),
  ...faces(long, wide, sillM + 0.26), ...plates(long, sillM + 0.06), ...mirrors(cabin[1] - front * 0.55, beltM + 0.02, wide), ...wheels([-long * 0.29, long * 0.3], wide, 0.33),
]
const sedan = small(4.6, 1.8, 0.3, 0.86, 1.43, [-1.7, 1.0], 0.8, 0.6), suv = small(4.7, 1.88, 0.38, 1.02, 1.68, [-2.15, 0.95], 0.65, 0.28), van = small(5, 1.84, 0.34, 1.08, 1.92, [-2.45, 2.0], 0.85, 0.12)
const cabOf = (from: number, to: number, wide: number, topM: number): Part[] => [
  box([from, to], [0.55, 1.45], half(wide), D0, { seenM: 860 }), box([from, to], [1.45, topM - 0.1], half(wide - 0.05), 0x2b343a, { face: FACE.glass, front: 0.3, side: 0.08, seenM: 620 }), box([from, to - 0.3], [topM - 0.12, topM], half(wide - 0.2), D0, { seenM: 300 }),
  box([from, from + 0.12], [1.45, topM - 0.1], half(wide), D0, { seenM: 120 }), box([to - 0.1, to + 0.06], [0.42, 0.72], half(wide), INK.dark, { seenM: 90 }), ...mirrors(to - 0.25, 1.65, wide, 0.42),
]
const lorry = (long: number, wide: number, cabM: number, topM: number): Part[] => [box([-long / 2, long / 2 - cabM], [0.55, 0.85], half(wide - 0.5), INK.dark, { seenM: 300 }), ...cabOf(long / 2 - cabM, long / 2, wide, topM), ...faces(long, wide, 0.8, 0.72), ...plates(long, 0.6)]
export const VEHICLES: Readonly<Record<VehicleKind, readonly Part[]>> = {
  sedan, suv, van,
  taxi: [...sedan, box([-0.5, -0.2], [1.45, 1.58], half(0.5), INK.lamp, { face: FACE.glow, seenM: 160 }), box([-2.0, 1.9], [0.58, 0.68], half(1.81), D1, { side: 0.02, seenM: 160 })],
  bus: [
    box([-5.7, 5.7], [0.3, 1.1], half(2.5), D0, { seenM: 860 }), box([-5.7, 5.7], [1.1, 2.45], half(2.5), D0, { face: FACE.windows, seenM: 860 }), box([-5.7, 5.7], [2.45, 2.98], half(2.5), D0, { front: 0.1, back: 0.1, side: 0.14, seenM: 860 }),
    box([-3.8, -1.2], [2.98, 3.22], half(1.7), INK.pale, { front: 0.2, back: 0.2, side: 0.15, seenM: 300 }), box([1.2, 3.2], [2.98, 3.14], half(1.5), INK.pale, { side: 0.1, seenM: 200 }),
    box([5.66, 5.74], [1.05, 2.4], half(2.3), 0x2b343a, { face: FACE.glass, seenM: 400 }), box([5.68, 5.75], [2.5, 2.8], half(1.7), 0x1d2022, { seenM: 200 }), box([5.7, 5.77], [2.57, 2.72], half(1.1), INK.amber, { face: FACE.signal, seenM: 90 }),
    ...[-1.0, 3.9].flatMap((x) => [box([x - 0.6, x + 0.6], [0.4, 2.42], [1.23, 1.27], 0x39444b, { face: FACE.glass, seenM: 200 }), box([x - 0.03, x + 0.03], [0.4, 2.42], [1.24, 1.29], INK.dark, { seenM: 60 })]),
    box([-5.6, 5.6], [0.84, 0.98], half(2.52), D1, { seenM: 260 }), ...faces(11.4, 2.5, 0.62, 0.8), ...plates(11.4, 0.45), ...mirrors(5.6, 1.9, 2.5, 0.4), ...wheels([-3.3, 3.2], 2.5, 0.48, 0.3),
  ],
  truck: [...lorry(8.6, 2.4, 1.9, 2.55), box([-4.3, 2.3], [0.9, 3.3], half(2.4), D1, { face: FACE.ribs, seenM: 860 }), box([-4.34, -4.28], [0.95, 3.25], half(0.05), INK.dark, { seenM: 90 }), ...[-1, 1].map((s) => box([-1.6, 1.6], [0.35, 0.75], [s * 1.15 - 0.03, s * 1.15 + 0.03], INK.steel, { seenM: 120 })), ...wheels([-3.1, -2.1, 3.1], 2.4, 0.46, 0.3)],
  sprinkler: [...lorry(8.2, 2.35, 1.9, 2.5), box([-4.0, 2.0], [0.9, 1.6], half(2.2), D1, { side: -0.06, seenM: 700 }), box([-4.0, 2.0], [1.6, 2.35], half(2.32), D1, { side: 0.55, seenM: 700 }), box([-2.6, -2.0], [2.35, 2.5], half(0.6), INK.dark, { seenM: 90 }), box([-4.1, -3.9], [0.6, 0.72], half(2.2), INK.yellow, { seenM: 120 }), post(0.6, 0, 0.12, [2.45, 2.62], INK.amber, { face: FACE.signal, seenM: 160 }), ...wheels([-2.9, 2.9], 2.35, 0.46, 0.3)],
  sweeper: [...cabOf(1.1, 2.8, 1.95, 2.35), box([-2.8, 1.0], [0.6, 2.2], half(1.95), D1, { back: 0.35, side: 0.06, seenM: 700 }), box([-2.6, 0.9], [1.0, 1.1], half(1.97), INK.yellow, { seenM: 160 }), post(0.4, 1.0, 0.36, [0.03, 0.25], INK.dark, { seenM: 90 }), post(0.4, -1.0, 0.36, [0.03, 0.25], INK.dark, { seenM: 90 }), post(1.9, 0, 0.1, [2.35, 2.52], INK.amber, { face: FACE.signal, seenM: 160 }), ...faces(5.6, 1.95, 0.75), ...wheels([-1.8, 1.8], 1.95, 0.38, 0.26)],
  ebike: [
    wheel(-0.6, 0, 0.24, 0.1, INK.rim, 90), wheel(0.6, 0, 0.24, 0.1, INK.rim, 90), box([-0.75, -0.02], [0.32, 0.7], half(0.26), D1, { back: 0.12, side: 0.04, seenM: 170 }), box([-0.12, 0.4], [0.24, 0.34], half(0.28), D1, { seenM: 80 }), box([0.36, 0.52], [0.3, 0.98], half(0.34), D1, { front: 0.04, side: 0.08, seenM: 130 }),
    box([0.3, 0.36], [0.98, 1.03], half(0.62), INK.dark, { seenM: 46 }), box([-0.72, -0.05], [0.7, 0.78], half(0.25), INK.dark, { seenM: 70 }), box([0.5, 0.55], [0.8, 0.9], half(0.13), INK.lamp, { face: FACE.glow, seenM: 90 }), box([-0.8, -0.75], [0.5, 0.57], half(0.14), INK.red, { face: FACE.tail, seenM: 90 }),
  ],
  bike: [wheel(-0.52, 0, 0.33, 0.045, INK.steel, 110), wheel(0.52, 0, 0.33, 0.045, INK.steel, 110), box([-0.5, 0.0], [0.33, 0.38], half(0.04), D1, { seenM: 70 }), box([-0.18, 0.38], [0.6, 0.65], half(0.04), D1, { seenM: 70 }), box([-0.2, -0.14], [0.34, 0.86], half(0.04), D1, { seenM: 60 }), box([0.4, 0.46], [0.34, 0.98], half(0.04), D1, { seenM: 60 }), box([-0.3, -0.05], [0.86, 0.92], half(0.16), INK.dark, { seenM: 50 }), box([0.36, 0.42], [0.97, 1.01], half(0.52), INK.dark, { seenM: 50 })],
  trike: [wheel(1.0, 0, 0.27, 0.08, INK.rim, 90), wheel(-0.7, -0.45, 0.27, 0.08, INK.rim, 90), wheel(-0.7, 0.45, 0.27, 0.08, INK.rim, 90), box([-1.2, 0.1], [0.42, 0.9], half(1.0), D1, { side: -0.04, seenM: 260 }), box([-1.12, 0.02], [0.72, 1.1], half(0.86), D2, { front: 0.05, back: 0.05, side: 0.05, seenM: 200 }), box([0.1, 0.95], [0.38, 0.46], half(0.12), INK.dark, { seenM: 70 }), box([0.86, 0.94], [0.4, 1.0], half(0.07), INK.dark, { seenM: 60 }), box([0.76, 0.82], [0.98, 1.03], half(0.6), INK.dark, { seenM: 46 }), box([0.25, 0.5], [0.72, 0.8], half(0.26), INK.dark, { seenM: 60 })],
}
const PAINTS: Readonly<Record<'car' | 'taxi' | 'bus' | 'work' | 'ride', readonly number[]>> = {
  car: [0xeeeeea, 0xe4e5e3, 0xb4babd, 0x565c61, 0x26292c, 0x35506b, 0x7d3029, 0xc7c1b2, 0xf1f1ee, 0x3a4742], taxi: [0x4f8f86, 0xd0a94a, 0x6c93b5], bus: [0xd9dcd8, 0xe4ded0, 0x9cb8b4], work: [0x7f9aa8, 0xb98a5a, 0xd8d8d2, 0x6c8a78], ride: [0x2e3437, 0x8f3b36, 0x35608a, 0xe0ddd2, 0x4a7a5c, 0xc79a3e],
}
const pick = <T>(list: readonly T[], tone: number): T => list[Math.min(list.length - 1, Math.floor(tone * list.length))] as T // 各表都不空
/** 车身颜色。都是常见的素色，不照任何公司的样子 */
export function paintOf(kind: VehicleKind, tone: number): number[] {
  if (HERE && (kind === 'taxi' || !['bus', 'truck', 'sprinkler', 'sweeper', 'ebike', 'bike', 'trike'].includes(kind))) { const own = inkOf(pick(HERE.cars[kind === 'taxi' ? 'taxi' : 'paints'], tone)); return [own, own] }
  if (kind === 'taxi') return [pick(PAINTS.taxi, tone), 0xe9e6da]
  if (kind === 'bus') return [pick(PAINTS.bus, tone), pick([0x4f8a86, 0xb8743f, 0x5a7ea6], tone * 7 % 1)]
  if (kind === 'truck') return [pick(PAINTS.car, tone), pick(PAINTS.work, tone * 5 % 1)]
  if (kind === 'sprinkler') return [0xe6e6e0, 0x7fa98f]
  if (kind === 'sweeper') return [0xe9e6da, 0xd8963c]
  if (kind === 'ebike' || kind === 'bike' || kind === 'trike') return [0xffffff, pick(PAINTS.ride, tone), pick([0xb9966a, 0x8fa0a8, 0xc9c3b2], tone * 3 % 1)]
  return [pick(PAINTS.car, tone)]
}
/** 刹车灯，亮起来才放 */
export const BRAKES: Readonly<Partial<Record<VehicleKind, readonly Part[]>>> = Object.fromEntries(([['sedan', 4.6, 1.8, 0.62], ['taxi', 4.6, 1.8, 0.62], ['suv', 4.7, 1.88, 0.7], ['van', 5, 1.84, 0.66], ['bus', 11.4, 2.5, 0.8], ['truck', 8.6, 2.4, 0.72], ['sprinkler', 8.2, 2.35, 0.72], ['sweeper', 5.6, 1.95, 0.81]] as const).map(([kind, long, wide, y]) => [kind,
  [-1, 1].map((side) => box([-long / 2 - 0.05, -long / 2], [y - 0.01, y + 0.15], [side * (wide / 2 - 0.2) - 0.18, side * (wide / 2 - 0.2) + 0.18], 0xff4030, { face: FACE.signal, seenM: 260 }))]))

// ---- 人 ----

const CLOTHES = [0x3d4a5c, 0x8c3f3a, 0xd9d3c5, 0x556b4f, 0x2c2e31, 0xb98b4e, 0x6f88a3, 0xe6e4de, 0x7a5a6e, 0x4a7f86] as const, TROUSERS = [0x2f3338, 0x3c4a60, 0x6a6257, 0x23262a, 0x8a8477] as const, HAIR = [0x1d1a18, 0x2a2320, 0x55504b, 0x1a1a1c] as const, SKIN = [0xd9ad8c, 0xe3bb9b, 0xc99a78] as const
export interface Body { readonly x: number; readonly y: number; readonly z: number; readonly turnRad: number; /** 0 至 1，决定高矮和穿着 */ readonly tone: number; /** 迈到哪一步，弧度 */ readonly stepRad: number; /** 迈多大，站着是 0 */ readonly stride: number; readonly shown: number }
/** 朝 x 的一根肢体：上端在 (x, y)，往前摆 angle */
function limb(kit: Kit, { x, z, turnRad }: Body, scale: number, at: readonly [number, number, number], angle: number, longM: number, thickM: number, ink: number, seenM: number): void {
  const px = (at[0] + Math.sin(angle) * longM) * scale, pz = at[2] * scale, c = Math.cos(turnRad), s = Math.sin(turnRad)
  kit.boxes.add(x + px * c - pz * s, at[1] * scale - Math.cos(angle) * longM * scale + baseM, z + px * s + pz * c, turnRad, thickM * scale, longM * scale, thickM * scale, angle, 0, 0, 0, FACE.plain, ink, seenM)
}
let baseM = 0
/** 走路或站着的人。简化人形，不做脸 */
export function placePerson(kit: Kit, body: Body, awayM: number): void {
  const { tone, stepRad, stride, shown } = body, scale = (0.9 + 0.18 * (tone * 13 % 1)) * shown, coat = pick(CLOTHES, tone * 7 % 1), legs = pick(TROUSERS, tone * 11 % 1), hair = pick(HAIR, tone * 17 % 1), skin = pick(SKIN, tone * 5 % 1), swing = Math.sin(stepRad) * 0.52 * stride
  baseM = body.y + Math.abs(Math.cos(stepRad)) * 0.03 * stride
  const pose: Pose = { ...body, y: baseM, scale, dyes: [coat, legs, hair, skin] }
  if (awayM > 115) { kit.place(FAR_BODY, pose, awayM); return }
  kit.place(tone * 29 % 1 < 0.45 ? BODY_WITH_BAG : BODY, pose, awayM)
  limb(kit, body, scale, [0, 0.84, -0.09], swing, 0.82, 0.14, legs, 190); limb(kit, body, scale, [0, 0.84, 0.09], -swing, 0.82, 0.14, legs, 190)
  if (awayM > 75) return
  limb(kit, body, scale, [0, 1.36, -0.24], -swing * 0.9, 0.58, 0.09, coat, 100); limb(kit, body, scale, [0, 1.36, 0.24], swing * 0.9, 0.58, 0.09, coat, 100)
}
const BODY: readonly Part[] = [box(half(0.22), [0.8, 1.42], half(0.4), D0, { side: 0.03, seenM: 260 }), post(0, 0, 0.05, [1.4, 1.5], 3, { seenM: 50 }), post(0.01, 0, 0.1, [1.48, 1.7], 3, { side: 0.02, seenM: 220 }), post(-0.015, 0, 0.113, [1.58, 1.73], D2, { side: 0.03, seenM: 160 })]
const BODY_WITH_BAG: readonly Part[] = [...BODY, box([-0.27, -0.11], [0.95, 1.36], half(0.28), 0x4f5a63, { side: 0.02, seenM: 70 })]
const FAR_BODY: readonly Part[] = [box(half(0.2), [0, 0.84], half(0.26), D1, { seenM: 420 }), box(half(0.24), [0.84, 1.45], half(0.42), D0, { side: 0.04, seenM: 420 }), box(half(0.2), [1.48, 1.72], half(0.2), D2, { seenM: 300 })]
/** 坐在车座上的人，脚搁着；骑自行车的脚跟着转 */
export function placeRider(kit: Kit, body: Body, isPedalling: boolean, awayM: number): void {
  const { tone, stepRad, shown } = body, coat = pick(CLOTHES, tone * 7 % 1), legs = pick(TROUSERS, tone * 11 % 1), helmet = pick([0xe9e7e0, 0x35608a, 0x2c2e31, 0xc79a3e], tone * 19 % 1), turn = isPedalling ? Math.sin(stepRad) * 0.35 : 0, seatM = isPedalling ? 0.92 : 0.78
  baseM = body.y
  kit.place(isPedalling ? RIDER_HIGH : RIDER_LOW, { ...body, scale: shown, dyes: [coat, legs, helmet, pick(SKIN, tone * 5 % 1)] }, awayM)
  if (awayM > 110) return
  for (const side of [-1, 1]) { limb(kit, body, shown, [-0.14, seatM + 0.06, side * 0.1], (isPedalling ? 0.62 : 1.05) + side * turn, 0.44, 0.13, legs, 130); limb(kit, body, shown, [isPedalling ? 0.12 : 0.24, seatM - 0.28, side * 0.1], side * turn * 0.6 - 0.05, 0.42, 0.11, legs, 130); limb(kit, body, shown, [-0.02, seatM + 0.5, side * 0.2], 0.95, 0.5, 0.08, coat, 90) }
}
const rider = (seatM: number): Part[] => [box([-0.28, -0.04], [seatM, seatM + 0.58], half(0.38), D0, { front: -0.08, back: 0.08, side: 0.02, seenM: 300 }), post(-0.02, 0, 0.1, [seatM + 0.62, seatM + 0.82], 3, { seenM: 120 }), post(-0.04, 0, 0.13, [seatM + 0.72, seatM + 0.9], D2, { side: 0.05, seenM: 220 })]
const RIDER_LOW = rider(0.78), RIDER_HIGH = rider(0.92)

// ---- 街具 ----

export type FixtureKind = PropKind | 'signalPole' | 'walkPole' | 'camera' | 'bin' | 'cabinet' | 'hydrant' | 'mailbox' | 'bench' | 'locker' | 'kiosk' | 'bollard' | 'treePit' | 'metroGate' | 'hoarding' | 'shareBike' | 'railing' | 'cone' | 'signPole' | 'wayBoard' | 'soundWall' | 'crashDrum' | 'gateHouse' | 'boom' | 'gantry' | 'joint' | 'deckLamp' | 'planter' | 'wirePole' | 'wireBox' | 'wire'
const lampArm = (x: number, reach: number, y: number): Part[] => [box([x - 0.05, x + 0.05], [y - 0.1, y], [Math.min(0, reach), Math.max(0, reach)], INK.steel, { seenM: 420 }), box([x - 0.16, x + 0.16], [y - 0.14, y - 0.04], [reach - 0.42, reach + 0.42], INK.lamp, { face: FACE.glow, seenM: 520 }), box([x - 0.19, x + 0.19], [y - 0.04, y + 0.05], [reach - 0.46, reach + 0.46], INK.dark, { side: 0.1, front: 0.05, back: 0.05, seenM: 160 })]
/** 信号灯的灯箱，灯面朝 -x（迎着来车）。y 是最下面一盏的中心 */
const lampBox = (z: number, y: number, count: number): Part[] => [box([-0.12, 0.12], [y - 0.2, y + 0.2 + (count - 1) * 0.36], [z - 0.2, z + 0.2], 0x232628, { seenM: 320 }), ...Array.from({ length: count }, (_, i) => box([-0.3, -0.12], [y + i * 0.36 + 0.13, y + i * 0.36 + 0.17], [z - 0.16, z + 0.16], 0x232628, { seenM: 60 }))]
const arch = (long: number, wide: number, high: number, ink: number): Part[] => [box(half(long), [0, high * 0.55], half(wide), ink, { face: FACE.film, front: long * 0.09, back: long * 0.09, seenM: 860 }), box(half(long * 0.82), [high * 0.55, high * 0.88], half(wide), ink, { face: FACE.film, front: long * 0.12, back: long * 0.12, seenM: 860 }), box(half(long * 0.58), [high * 0.88, high], half(wide), ink, { face: FACE.film, front: long * 0.2, back: long * 0.2, seenM: 700 })]
export const FIXTURES: Readonly<Record<FixtureKind, readonly Part[]>> = {
  lamp: [post(0, 0, 0.21, [0, 0.8], INK.dark, { side: 0.06, seenM: 160 }), post(0, 0, 0.1, [0.8, 8.8], INK.steel, { side: 0.03, seenM: 620 }), ...lampArm(0, -2.7, 8.8), ...lampArm(0, 1.1, 6.2), box([-0.12, 0.12], [1.0, 1.3], [0.08, 0.18], INK.pale, { seenM: 40 })],
  deckLamp: [post(0, 0, 0.1, [0, 8.2], INK.steel, { side: 0.03, seenM: 620 }), ...lampArm(0, -2.4, 8.2)],
  busStop: [
    box(half(9), [2.5, 2.62], [-0.8, 0.5], INK.pale, { side: 0.05, seenM: 620 }), box(half(8.8), [2.38, 2.5], [-0.72, -0.64], D0, { seenM: 200 }), box([-4.3, 1.9], [0.35, 2.3], [0.36, 0.4], 0x4a5a62, { face: FACE.glass, seenM: 300 }), box([2.1, 4.3], [0.3, 2.35], [0.3, 0.44], INK.dark, { seenM: 300 }), box([2.2, 4.2], [0.42, 2.24], [0.26, 0.48], 0xe4e1d6, { face: FACE.glow, seenM: 200 }), box([2.4, 4.0], [1.35, 1.95], [0.25, 0.49], D0, { seenM: 120 }), box([2.4, 3.6], [0.75, 0.85], [0.25, 0.49], 0x9aa39f, { seenM: 45 }), box([2.4, 3.9], [0.98, 1.06], [0.25, 0.49], 0x9aa39f, { seenM: 45 }),
    ...[-4.4, -1.2, 2.0, 4.4].map((x) => post(x, 0.38, 0.05, [0, 2.5], INK.steel, { seenM: 160 })), box([-3.9, -0.4], [0.42, 0.48], [0.02, 0.32], INK.wood, { face: FACE.slats, seenM: 130 }), ...[-3.6, -0.7].map((x) => box([x - 0.03, x + 0.03], [0, 0.42], [0.05, 0.3], INK.steel, { seenM: 45 })),
    post(5.1, 0, 0.05, [0, 2.9], INK.steel, { seenM: 160 }), box([4.75, 5.45], [1.7, 2.85], half(0.07), D0, { seenM: 260 }), box([4.82, 5.38], [1.78, 2.4], half(0.09), INK.white, { seenM: 120 }), ...[1.88, 2.02, 2.16, 2.3].map((y) => box([4.88, 5.32], [y, y + 0.04], half(0.1), 0x6e7779, { seenM: 38 })),
  ],
  signalPole: [post(0, 0, 0.2, [0, 0.3], INK.concrete, { seenM: 60 }), post(0, 0, 0.1, [0.3, 6.3], INK.steel, { side: 0.03, seenM: 420 }), box([-0.07, 0.07], [5.95, 6.1], [-6.2, 0], INK.steel, { seenM: 420 }), ...lampBox(-5.7, 5.4, 3), ...lampBox(-3.2, 5.4, 3), ...lampBox(0.3, 2.7, 3), box([-0.03, 0.03], [5.55, 6.3], [-1.9, -0.9], INK.blue, { seenM: 200 }), box([-0.04, -0.03], [5.8, 6.05], [-1.7, -1.1], INK.white, { seenM: 60 })],
  walkPole: [post(0, 0, 0.055, [0, 2.9], INK.steel, { seenM: 160 }), ...lampBox(0, 2.35, 2), box([-0.06, 0.06], [1.0, 1.2], half(0.12), INK.yellow, { seenM: 40 })],
  camera: [post(0, 0, 0.08, [0, 5.6], INK.pale, { side: 0.02, seenM: 300 }), box([-0.04, 0.04], [5.4, 5.48], [-1.4, 0], INK.pale, { seenM: 160 }), box([-0.28, 0.1], [5.18, 5.38], [-1.38, -1.18], INK.white, { seenM: 100 }), box([-0.28, 0.1], [5.18, 5.38], [-0.68, -0.48], INK.white, { seenM: 100 }), box([-0.16, 0.16], [1.6, 2.1], [0.05, 0.27], INK.pale, { seenM: 70 })],
  bin: [box([-0.42, -0.02], [0.12, 0.92], half(0.38), INK.green, { side: 0.02, seenM: 120 }), box([0.02, 0.42], [0.12, 0.92], half(0.38), 0x5c6468, { side: 0.02, seenM: 120 }), box([-0.36, -0.08], [0.66, 0.8], half(0.4), 0x1f2224, { seenM: 45 }), box([0.08, 0.36], [0.66, 0.8], half(0.4), 0x1f2224, { seenM: 45 }), box(half(0.94), [0.96, 1.02], half(0.46), INK.steel, { seenM: 90 }), ...[-0.44, 0.44].map((x) => post(x, 0, 0.03, [0, 1.0], INK.steel, { seenM: 40 }))],
  cabinet: [box(half(1.3), [0, 0.12], half(0.62), INK.concrete, { seenM: 70 }), box(half(1.2), [0.12, 1.45], half(0.5), D0, { face: FACE.panel, seenM: 260 }), box(half(1.28), [1.45, 1.52], half(0.58), D0, { front: 0.08, back: 0.08, side: 0.08, seenM: 120 }), box([-0.4, 0.4], [0.3, 0.55], half(0.52), INK.dark, { face: FACE.slats, seenM: 45 }), box([-0.1, 0.1], [1.05, 1.24], half(0.515), INK.yellow, { seenM: 45 })],
  hydrant: [post(0, 0, 0.17, [0, 0.08], INK.red, { seenM: 60 }), post(0, 0, 0.11, [0.08, 0.68], 0xb8372c, { seenM: 100 }), post(0, 0, 0.13, [0.66, 0.8], 0xb8372c, { side: 0.07, seenM: 80 }), box(half(0.12), [0.42, 0.55], half(0.42), 0xb8372c, { seenM: 60 }), box([0.08, 0.2], [0.4, 0.56], half(0.16), 0xb8372c, { seenM: 45 })],
  mailbox: [box(half(0.12), [0, 0.5], half(0.12), INK.dark, { seenM: 45 }), box(half(0.42), [0.5, 1.22], half(0.46), 0x3e7a55, { seenM: 120 }), box(half(0.46), [1.22, 1.32], half(0.5), 0x356a49, { front: 0.1, back: 0.1, side: 0.1, seenM: 80 }), box([-0.22, -0.2], [1.02, 1.07], half(0.32), 0x15201a, { seenM: 36 })],
  bench: [box(half(1.6), [0.42, 0.48], [-0.22, 0.24], INK.wood, { face: FACE.slats, seenM: 130 }), box(half(1.6), [0.56, 0.92], [0.22, 0.28], INK.wood, { face: FACE.slats, seenM: 110 }), ...[-0.66, 0.66].flatMap((x) => [box([x - 0.03, x + 0.03], [0, 0.42], [-0.2, 0.24], INK.dark, { seenM: 45 }), box([x - 0.03, x + 0.03], [0.42, 0.92], [0.27, 0.31], INK.dark, { seenM: 45 })])],
  locker: [box(half(3.2), [0, 0.1], half(0.6), INK.concrete, { seenM: 60 }), box(half(3.1), [0.1, 2.05], half(0.52), D0, { face: FACE.panel, seenM: 260 }), ...Array.from({ length: 5 }, (_, i) => box([-1.5, 1.5], [0.42 + i * 0.32, 0.44 + i * 0.32], half(0.535), INK.dark, { seenM: 50 })), box([-0.25, 0.25], [1.05, 1.5], half(0.56), 0x20262a, { seenM: 70 }), box([-0.18, 0.18], [1.2, 1.44], half(0.575), 0x9ec4cf, { face: FACE.signal, seenM: 60 }), box(half(3.5), [2.2, 2.28], [-0.8, 0.4], INK.pale, { seenM: 160 })],
  kiosk: [box(half(2.6), [0, 0.9], half(1.8), D0, { face: FACE.panel, seenM: 420 }), box(half(2.56), [0.9, 2.1], half(1.76), 0x38444b, { face: FACE.glass, seenM: 420 }), box(half(3.2), [2.1, 2.3], half(2.5), D0, { front: 0.12, back: 0.12, side: 0.12, seenM: 420 }), box([-1.2, 1.2], [0.92, 1.0], [-1.3, -0.85], INK.wood, { seenM: 90 }), ...[-0.9, -0.45, 0, 0.45, 0.9].map((x, i) => box([x - 0.17, x + 0.17], [1.0, 1.25], [-1.2, -1.12], [0xc4574a, 0xe4d9b0, 0x5d86a8, 0x7fa06a, 0xd99b4a][i] ?? INK.pale, { side: 0.02, seenM: 50 })), box([-1.3, 1.3], [2.3, 2.6], half(0.12), INK.white, { seenM: 120 })],
  // 上海的线都埋在地下。别的城照自己的资料，见 street-style.ts 的 wires
  wirePole: [], wireBox: [], wire: [],
  bollard: [post(0, 0, 0.09, [0, 0.75], INK.steel, { seenM: 100 }), post(0, 0, 0.095, [0.5, 0.62], INK.yellow, { seenM: 60 })],
  cone: [post(0, 0, 0.17, [0.03, 0.7], 0xd8582c, { side: 0.14, seenM: 90 }), box(half(0.38), [0, 0.04], half(0.38), 0xd8582c, { seenM: 45 }), post(0, 0, 0.11, [0.32, 0.46], INK.white, { side: 0.02, seenM: 50 })],
  treePit: [box([-0.7, 0.7], [0.0, 0.17], [-0.7, -0.6], INK.concrete, { seenM: 70 }), box([-0.7, 0.7], [0.0, 0.17], [0.6, 0.7], INK.concrete, { seenM: 70 }), box([-0.7, -0.6], [0.0, 0.17], [-0.6, 0.6], INK.concrete, { seenM: 70 }), box([0.6, 0.7], [0.0, 0.17], [-0.6, 0.6], INK.concrete, { seenM: 70 }), box([-0.6, 0.6], [0.0, 0.155], [-0.6, 0.6], 0x6d5c47, { seenM: 90 })],
  planter: [box(half(1.8), [0, 0.42], half(0.7), INK.concrete, { side: 0.05, seenM: 120 }), box(half(1.66), [0.36, 0.74], half(0.56), 0x5c7f49, { front: 0.12, back: 0.12, side: 0.14, seenM: 200 }), ...[-0.55, -0.1, 0.4].map((x, i) => box([x - 0.12, x + 0.12], [0.68, 0.82], [-0.1 + i * 0.07, 0.12 + i * 0.07], [0xc75c72, 0xe0c15a, 0xd9d3e4][i] ?? 0xffffff, { seenM: 60 }))],
  metroGate: [
    // 示意出入口：两边矮墙、玻璃棚、往下的台阶。不带任何标志
    ...[-1, 1].flatMap((s) => [box([-3.4, 3.2], [0, 0.95], [s * 2.1 - 0.12, s * 2.1 + 0.12], INK.concrete, { seenM: 420 }), box([-3.4, 3.2], [0.95, 2.5], [s * 2.1 - 0.05, s * 2.1 + 0.05], 0x4a5a62, { face: FACE.glass, seenM: 420 }), ...[-3.3, -1.2, 1.0, 3.1].map((x) => box([x - 0.05, x + 0.05], [0.95, 2.6], [s * 2.1 - 0.09, s * 2.1 + 0.09], INK.steel, { seenM: 160 }))]),
    box([-3.5, -3.2], [0, 2.6], half(4.2), INK.pale, { face: FACE.panel, seenM: 420 }), box([-3.8, 3.9], [2.6, 2.85], half(4.9), INK.pale, { front: 0.3, back: 0.1, side: 0.2, seenM: 620 }), box([3.7, 3.95], [2.35, 2.75], half(4.3), INK.dark, { seenM: 300 }), box([3.95, 3.99], [2.45, 2.65], half(2.6), INK.lamp, { face: FACE.glow, seenM: 160 }), ...Array.from({ length: 6 }, (_, i) => box([2.6 - i * 0.4, 3.0 - i * 0.4], [0, 0.03], half(3.9), i % 2 ? 0x55585a : 0x3a3d3f, { seenM: 90 })), box([-3.1, 0.6], [0, 0.035], half(3.9), 0x1b1d1f, { seenM: 200 }),
  ],
  hoarding: [box(half(4), [0.0, 0.3], half(0.24), INK.concrete, { seenM: 200 }), box(half(4), [0.3, 2.6], half(0.08), D0, { face: FACE.panel, seenM: 520 }), box(half(4), [2.6, 2.7], half(0.12), INK.pale, { seenM: 160 }), box([-1.4, 1.4], [1.0, 2.0], half(0.1), 0xe7e4d9, { seenM: 200 }), ...[-1.95, 0, 1.95].map((x) => box([x - 0.05, x + 0.05], [0.3, 2.6], [0.05, 0.3], INK.steel, { seenM: 60 })), post(1.9, 0, 0.07, [2.7, 2.85], 0xd8452c, { face: FACE.signal, seenM: 120 })],
  shareBike: [wheel(-0.52, 0, 0.32, 0.05, INK.steel, 90), wheel(0.52, 0, 0.32, 0.05, INK.steel, 90), box([-0.45, 0.4], [0.42, 0.52], half(0.06), D0, { seenM: 90 }), box([-0.24, -0.17], [0.4, 0.9], half(0.05), D0, { seenM: 60 }), box([-0.36, -0.08], [0.88, 0.95], half(0.18), INK.dark, { seenM: 60 }), box([0.4, 0.47], [0.4, 1.0], half(0.05), D0, { seenM: 60 }), box([0.36, 0.42], [0.98, 1.03], half(0.54), INK.dark, { seenM: 46 }), box([0.48, 0.76], [0.72, 0.92], half(0.32), INK.dark, { back: -0.03, seenM: 60 })],
  railing: [box(half(1), [0.02, 0.95], half(0.05), D0, { face: FACE.bars, seenM: 260 })],
  signPole: [post(0, 0, 0.045, [0, 3.1], INK.steel, { seenM: 160 })],
  wayBoard: [post(0, 0, 0.16, [0, 6.6], INK.steel, { side: 0.04, seenM: 420 }), box([-0.08, 0.08], [6.2, 6.4], [-5.4, 0], INK.steel, { seenM: 420 })],
  // 高架和匝道边上的，每份长 1，按需要拉长
  // 大门口：门卫亭朝着小路，道闸的横杆按路宽拉长
  gateHouse: [box(half(2.4), [0, 1], half(1.9), INK.pale, { face: FACE.panel, seenM: 420 }), box(half(2.34), [1, 2.15], half(1.84), 0x38444b, { face: FACE.glass, seenM: 420 }), box(half(3), [2.15, 2.4], half(2.6), INK.steel, { side: 0.1, front: 0.1, back: 0.1, seenM: 420 })],
  boom: [box(half(0.4), [0, 1.05], [0, 0.03], INK.amber, { seenM: 160 }), box(half(0.07), [0.92, 1.03], [0.02, 1], INK.white, { face: FACE.stripes, seenM: 260 })],
  crashDrum: [0, 1, 2].flatMap((i) => [post(-i * 0.8, 0, 0.36, [0, 0.95], INK.yellow, { side: 0.03, seenM: 260 }), post(-i * 0.8, 0, 0.365, [0.3, 0.55], INK.dark, { seenM: 120 })]),
  // 跨在路上的门架：两边立柱、一根桁架、两块不写字的牌子。z 按桥面宽拉长
  gantry: [...[-0.5, 0.5].map((z) => box(half(0.28), [0, 6.7], [z - 0.011, z + 0.011], INK.steel, { seenM: 620 })), box(half(0.5), [6.1, 6.75], half(1), INK.steel, { face: FACE.bars, seenM: 620 }), ...[[-0.4, -0.02], [0.08, 0.42]].map(([a = 0, b = 0]) => box([-0.42, -0.3], [5.5, 7.6], [a, b], 0x2f6f5a, { seenM: 620 })), ...[[-0.38, -0.04], [0.1, 0.4]].flatMap(([a = 0, b = 0]) => [box([-0.44, -0.42], [6.7, 6.9], [a, a + (b - a) * 0.7], INK.white, { seenM: 200 }), box([-0.44, -0.42], [6.1, 6.25], [a, a + (b - a) * 0.45], INK.white, { seenM: 200 })])],
  soundWall: [box(half(1), [0.8, 2.1], half(0.08), 0x9fb4ae, { face: FACE.panel, seenM: 620 }), box(half(1), [2.1, 3.2], half(0.06), 0xa9c6c9, { face: FACE.panel, seenM: 620 }), box(half(1), [3.2, 3.3], half(0.14), INK.steel, { seenM: 260 })],
  joint: [box([-0.16, 0.16], [0.0, 0.03], half(1), 0x3a3b3b, { seenM: 200 })],
  // 单位大小：每份给出长、高、宽
  container: [box(half(1), [0, 1], half(1), D0, { face: FACE.ribs, seenM: 860 })],
  crop: [box(half(1), [0, 1], half(1), D0, { face: FACE.rows, front: 0.01, back: 0.01, side: 0.005, seenM: 860 })],
  greenhouse: arch(1, 1, 1, 0xe2e8e6),
  crane: [
    ...[-0.46, 0.46].flatMap((x) => [...[-0.5, 0.5].map((z) => box([x - 0.035, x + 0.035], [0, 0.9], [z - 0.03, z + 0.03], D0, { seenM: 860 })), box([x - 0.05, x + 0.05], [0.88, 1], [-0.68, 0.68], D0, { seenM: 860 })]),
    ...[-0.5, 0.5].flatMap((z) => [box([-0.46, 0.46], [0.02, 0.07], [z - 0.03, z + 0.03], INK.dark, { seenM: 400 }), box([-0.46, 0.46], [0.8, 0.86], [z - 0.02, z + 0.02], D0, { seenM: 620 })]), box([-0.4, 0.4], [0.93, 1.06], [-0.12, 0.1], INK.dark, { seenM: 620 }), box([0.1, 0.36], [0.74, 0.87], [0.12, 0.24], 0x38444b, { face: FACE.glass, seenM: 300 }),
  ],
}
export const BARGE: readonly Part[] = [
  box([-27, 24], [0, 2.1], half(10), 0x55606a, { front: -2.5, side: -0.4, seenM: 6000 }), box([-15, 21], [2.1, 3.3], half(7.6), D0, { side: 0.6, seenM: 6000 }), ...[-9, -3, 3, 9, 15].map((x) => box([x - 0.12, x + 0.12], [3.2, 3.42], half(6.6), INK.dark, { seenM: 900 })), box([-26, -18], [2.1, 6.4], half(8), INK.white, { seenM: 6000 }), box([-25.6, -18.4], [6.4, 8.8], half(6.4), 0x4d5e69, { face: FACE.windows, front: 0.4, seenM: 4000 }),
  box([-26, -18], [8.8, 9.1], half(7), INK.white, { seenM: 4000 }), box([22, 22.3], [2.1, 7], half(0.3), INK.steel, { seenM: 1500 }), post(-24, 0, 0.5, [9.1, 11], INK.dark, { seenM: 1500 }), post(-20, 0, 0.1, [9.1, 12.5], INK.steel, { seenM: 900 }), ...[-1, 1].map((s) => box([-15, 23], [2.1, 3.0], [s * 4.8 - 0.03, s * 4.8 + 0.03], INK.white, { face: FACE.bars, seenM: 260 })), ...[-18, -6, 6, 18].flatMap((x) => [-1, 1].map((s) => post(x, s * 5.2, 0.4, [0.8, 1.9], INK.rubber, { seenM: 400 }))),
]
const DYES: Readonly<Partial<Record<FixtureKind | 'barge', readonly number[]>>> = {
  container: [0x9c4f3e, 0x3f6d86, 0x4d7a5e, 0xc08a3c, 0x7d868b, 0x7a4a55, 0xcfcac0], crane: [0xc99a3c, 0x5c87a0], crop: [0x8fa858, 0x6f9350, 0xa9b464, 0xd3bf57, 0xb59f74, 0x5f8a56], busStop: [0x4f8a8f, 0xb8743f, 0x5f7f9f], cabinet: [0x8a9a8f, 0xa9adab, 0x6f8478], locker: [0xd6d2c4, 0x8fa8a4, 0xc7a25e], kiosk: [0x5f7f72, 0x8a5a48, 0x6a7f93],
  hoarding: [0x4d7a8c, 0x5f8a66, 0xb9bdb9], shareBike: [0x4f94b8, 0xd8b23c, 0x6fa35f], railing: [0xe4e6e2, 0xd7dbd6], barge: [0x8a6f57, 0x6f7f86, 0x9b5a45],
}
const drawn = new Map<FixtureKind, readonly Part[]>()
/** 这一种街具的零件。这座城的资料里写了的照资料，读一次存着 */
export function fixtureOf(kind: FixtureKind): readonly Part[] {
  const rows = HERE?.fixtures.shapes[kind]
  if (!rows) return FIXTURES[kind]
  let own = drawn.get(kind)
  if (!own) drawn.set(kind, own = rows.map((row): Part => {
    const ink = (own: string | number): number => (typeof own === 'number' ? own : inkOf(own)), look = ({ face, ...more }: FixtureMore = {}): PartLook => ({ ...more, ...(face && { face: FACE[face as keyof typeof FACE] }) }) // 名字由 street-style-check.ts 查
    return row[0] === 'box' ? box(row[1], row[2], row[3], ink(row[4]), look(row[5])) : post(row[1], row[2], row[3], row[4], ink(row[5]), look(row[6]))
  }))
  return own
}
export const dyesOf = (kind: FixtureKind | 'barge', tone: number): number[] => { const list = DYES[kind]; return list ? [pick(list, tone)] : [] }
