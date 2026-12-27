import { pathPoints } from '../line/shanghai-city.ts'
import { streetHalfM, type CityMask } from '../line/shanghai-mask.ts'
import type { ShanghaiCorridor } from '../line/shanghai-schema.ts'
import type { StreetKind } from '../line/street-scenes.ts'
import type { Block } from './city-blocks.ts'
import { chance } from './city-districts.ts'
import { resample, type Flat, type Point } from './city-geometry.ts'
import type { Street } from './city-street-plan.ts'
import { isStreetDeck, type DeckLine } from './street-deck.ts'
import type { RoadDeckPoint } from '../line/road-decks.ts'

// 真实道路上的车流和黄浦江上的泊船。路和江的走向照资料，车和船是示意。
// 资料没写单行还是双行：只顺着画线的方向走、只用靠右的车道，两种情况都不逆行。

const ROAD: Omit<StreetKind, 'id' | 'carsPerKm' | 'busShare' | 'truckShare'> = { label: '', front: {}, heightM: [4, 5], tone: [0, 1], treeM: 60, lampM: 60, filled: 0 }
const EXPRESS: StreetKind = { ...ROAD, id: 'express', carsPerKm: 27, busShare: 0.02, truckShare: 0.1 }
const LOCAL: StreetKind = { ...ROAD, id: 'local', carsPerKm: 15, busShare: 0.12, truckShare: 0.02 }
const EXPRESS_KMH = 62
const LEAST_M = 120

/** 首尾相接、方向一致的短段连成长线，车不会在接头处没了 */
export function chained(lines: readonly (readonly Point[])[]): Point[][] {
  const keyOf = (p: Point | undefined) => (p ? `${p.x.toFixed(1)},${p.z.toFixed(1)},${p.y.toFixed(0)}` : ''), starts = new Map<string, number[]>(), ends = new Map<string, number>()
  lines.forEach((line, i) => { const key = keyOf(line[0]); starts.set(key, [...(starts.get(key) ?? []), i]); ends.set(keyOf(line.at(-1)), (ends.get(keyOf(line.at(-1))) ?? 0) + 1) })
  const used = new Set<number>(), out: Point[][] = []
  const follow = (i: number): void => {
    const own: Point[] = []
    for (let at: number | undefined = i; at !== undefined && !used.has(at);) {
      used.add(at)
      const line: readonly Point[] = lines[at] ?? []
      own.push(...(own.length > 0 ? line.slice(1) : line))
      at = starts.get(keyOf(own.at(-1)))?.find((next) => !used.has(next))
    }
    if (own.length > 1) out.push(own)
  }
  lines.forEach((line, i) => { if (!ends.has(keyOf(line[0]))) follow(i) })
  lines.forEach((_, i) => { if (!used.has(i)) follow(i) })
  return out
}
function streetOf(points: readonly Point[], id: number, kind: StreetKind, more: Partial<Street>): Street {
  const at = [0]
  points.forEach((p, i) => { const q = points[i - 1]; if (q) at.push((at[i - 1] ?? 0) + Math.hypot(p.x - q.x, p.z - q.z)) })
  return { id, line: '', kind, points, at, lengthM: at.at(-1) ?? 0, railAt: points[0] ?? { x: 0, z: 0 }, ...more }
}

/** 高架路和匝道，一幅一条。编号照给的先后，宽的在先；全程只有一条车道的，车也只排一列 */
export const deckStreets = (lines: readonly (readonly RoadDeckPoint[])[], firstId: number): DeckLine[] => lines.map((points, i) => ({ ...streetOf(points, firstId + i, EXPRESS, { speedKmh: EXPRESS_KMH, lanes: points.every(({ lanes }) => lanes > 1) ? 2 : 1 }), points }))
/** 太短的一截桥面上不放车 */
export const isDriven = (deck: DeckLine): boolean => deck.lengthM >= LEAST_M && !isStreetDeck(deck)
/** firstId 接在沿途街道的编号后面，种子不重 */
export function roadTraffic(decks: readonly (readonly Point[])[], grounds: readonly (readonly Flat[])[], corridor: ShanghaiCorridor, firstId: number): Street[] {
  const lift = (line: readonly Flat[], y: number): Point[] => line.map(({ x, z }) => ({ x, y, z }))
  const express = [...chained(decks.map((line) => line.map((p) => ({ ...p, y: p.y + 0.08 })))), ...chained(grounds.map((line) => lift(line, 0)))]
  const local = chained(corridor.roads.filter(({ structure, roadClass }) => structure === 'surface' && streetHalfM(roadClass) >= 8 && !/_link/.test(roadClass)).map(({ points }) => lift(pathPoints(points), 0)))
  return [...express.map((line) => ({ line, kind: EXPRESS, more: { speedKmh: EXPRESS_KMH } })), ...local.map((line) => ({ line, kind: LOCAL, more: { lanes: 1 as const } }))]
    .map(({ line, kind, more }, i) => streetOf(line, firstId + i, kind, more)).filter(({ lengthM }) => lengthM >= LEAST_M)
}

/** 大桥上的两条单向路 */
export const bridgeTraffic = (roads: readonly (readonly Point[])[], firstId: number): Street[] => roads.map((road, i) => streetOf(road.map((p) => ({ ...p, y: p.y + 0.08 })), firstId + i, EXPRESS, { speedKmh: EXPRESS_KMH }))

const BARGE = { everyM: 420, inM: 26, clearM: 150, share: 0.62 } as const
/** 泊在黄浦江两岸的货船。离桥、离轨道 150 m 以上，船身整个在水面里 */
export function mooredBarges(river: { readonly points: readonly Flat[]; readonly halfM: number }, mask: CityMask, tracks: CityMask): Block[] {
  const line = resample(river.points, BARGE.everyM, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })), out: Block[] = []
  let sinceM = 0
  line.forEach((b, i) => {
    const a = line[i - 1], lengthM = a ? Math.hypot(b.x - a.x, b.z - a.z) : 0
    if (!a || lengthM < 80) return
    sinceM += lengthM
    if (sinceM < BARGE.everyM * 0.7) return
    sinceM = 0
    const turnRad = Math.atan2(b.z - a.z, b.x - a.x)
    for (const side of [-1, 1]) {
      if (chance(i, side, 70) > BARGE.share) continue
      const offM = side * (river.halfM - BARGE.inM - 10 * chance(i, side, 71)), x = (a.x + b.x) / 2 - Math.sin(turnRad) * offM, z = (a.z + b.z) / 2 + Math.cos(turnRad) * offM
      const isWet = [-27, 0, 27].every((along) => [-6, 0, 6].every((across) => mask.coverAt(x + Math.cos(turnRad) * along - Math.sin(turnRad) * across, z + Math.sin(turnRad) * along + Math.cos(turnRad) * across) === 'river'))
      if (!isWet || tracks.coverAt(x, z, BARGE.clearM) !== 'open') continue
      out.push({ x, z, eastWestM: 1, northSouthM: 1, heightM: 1, baseM: 0, turnRad: turnRad + (side > 0 ? 0 : Math.PI), kind: 'mass', tone: chance(i, side, 72) })
    }
  })
  return out
}
