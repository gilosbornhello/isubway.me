// 公路高架的墩子，让开往地下走、槽还敞着的一截轨道。只有上海算；由 tools/piers.ts 调用，写进 piers.json 的 road。
// 游戏里 deckPiers 只看得到露在地上的轨道，也不知道车行道在哪，所以这几根先在这里摆好。
import { readFileSync } from 'node:fs'
import type { DugPier } from '../src/line/pier-plan.ts'
import { unpackDecks, type RoadDeckPack } from '../src/line/road-decks.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { MetroNetwork } from '../src/line/shanghai-schema.ts'
import type { Flat } from '../src/line/street-tiles.ts'
import type { Block } from '../src/world/city-blocks.ts'
import type { Point } from '../src/world/city-geometry.ts'
import type { TrackHeights } from '../src/world/city-heights.ts'
import { deckStreets } from '../src/world/city-street-traffic.ts'
import { levelled, openTracks } from '../src/world/city-viaducts.ts'
import { TROUGH } from '../src/world/exterior-path.ts'
import { createLineMap, deckPiers } from '../src/world/street-deck.ts'
import { footOf, type GroundMap } from '../src/world/street-piers.ts'

/** 离轨道中线留多宽，和 street-deck.ts 的 PIER 一样；引道槽连墙半宽 3.1 m，落在这以外就不在槽里、也不悬在槽上 */
const RAIL_M = 4.3, PLATFORM_M = 10.5, STATION_M = 125
/** 离路边再留一点；柱子半宽；柱子偏到多少还不用横梁，再偏就加一根从桥中线伸过来的，最多偏到桥面边上；门式墩一边最远伸多少；两根柱子至少离多远，更近就合用一根 */
const KERB_M = 0.3, LEG_M = 0.85, ASIDE_M = 3, ARM_M = 7, MOST_M = 20, APART_M = 3.5
const awayOf = ({ x, z }: Flat, a: Point, b: Point): number => { const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) }
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }

/** 引道槽还敞着的轨道，连地上的 */
export const dugTracks = (network: MetroNetwork, heights: TrackHeights): Point[][] => openTracks(network, heights, -TROUGH.deepM)
export const stopsOf = (network: MetroNetwork): Flat[] => { const routes = createShanghaiRoutes(network); return network.routes.flatMap(({ id, stops }) => stops.map(({ station }) => routes.route(id).poseAt(routes.route(id).stop(station).m))) }
/** 全城的公路墩，照 city.ts 的摆法 */
export function roadPiers(network: MetroNetwork, heights: TrackHeights, dug?: readonly DugPier[]): Block[] {
  const pack = JSON.parse(readFileSync(new URL('../data/shanghai/road-decks.json', import.meta.url), 'utf8')) as RoadDeckPack // 由 data:check 重算核对
  return drain(deckPiers(deckStreets(unpackDecks(pack), 0), levelled(openTracks(network, heights)), stopsOf(network), dug))
}
/** 这一处离轨道够不够远，halfM 是墩子横桥的半宽 */
export function roomByTracks(network: MetroNetwork, heights: TrackHeights): (at: Flat, halfM: number, topM: number) => boolean {
  const map = createLineMap(dugTracks(network, heights)), stops = stopsOf(network)
  return (at, halfM, topM) => {
    const clearM = halfM + (stops.some((stop) => Math.hypot(stop.x - at.x, stop.z - at.z) < STATION_M) ? PLATFORM_M : RAIL_M)
    return !map.around(at, clearM, -TROUGH.deepM, topM).some(({ a, b }) => awayOf(at, a, b) < clearM - 0.02) // 存成分米会差一点
  }
}

export function planRoadPiers(network: MetroNetwork, heights: TrackHeights, ground: GroundMap): DugPier[] {
  const all = roadPiers(network, heights), hasRoom = roomByTracks(network, heights), bad = all.filter((pier) => pier.baseM === 0 && !hasRoom(pier, pier.northSouthM / 2, pier.heightM)), others: Flat[] = all.filter((pier) => pier.baseM === 0 && !bad.includes(pier)), rows: DugPier[] = [], left: Block[] = []
  const dm = (m: number): number => Math.round(m * 10), near = (at: Flat): Flat | undefined => others.find((own) => Math.hypot(own.x - at.x, own.z - at.z) < APART_M)
  const isFree = (at: Flat, topM: number): boolean => hasRoom(at, LEG_M, topM) && ground.clearOf(at, LEG_M + KERB_M) >= LEG_M + KERB_M
  // 先摆偏一点就够的，再摆门式的：门式的一条腿可以落在旁边那座桥的柱子上
  for (const pier of bad) {
    const aside = Array.from({ length: ARM_M * 4 + 1 }, (_, i) => Math.ceil(i / 2) * 0.5 * (i % 2 ? 1 : -1)).find((offM) => { const at = footOf(pier, 0, offM); return isFree(at, pier.heightM) && !near(at) })
    if (aside === undefined) { left.push(pier); continue }
    others.push(footOf(pier, 0, aside))
    rows.push([dm(pier.x), dm(pier.z), ...(Math.abs(aside) > ASIDE_M ? [dm(Math.min(0, aside)), dm(Math.max(0, aside))] : [0, 0]), dm(aside)])
  }
  for (const pier of left) {
    const legs: number[] = [], ends = ([-1, 1] as const).map((sign) => {
      for (let m = 1.5; m <= MOST_M; m += 0.5) {
        const at = footOf(pier, 0, sign * m)
        if (!isFree(at, pier.heightM)) continue
        const shared = near(at)
        if (!shared) legs.push(dm(sign * m))
        return shared ? (shared.x - pier.x) * -Math.sin(pier.turnRad) + (shared.z - pier.z) * Math.cos(pier.turnRad) : sign * m
      }
      return null
    }), [from, to] = ends
    if (from == null || to == null) throw new Error(`公路墩 ${pier.x.toFixed(0)},${pier.z.toFixed(0)} 两边都让不开`)
    for (const leg of legs) others.push(footOf(pier, 0, leg / 10))
    rows.push([dm(pier.x), dm(pier.z), dm(from), dm(to), ...legs])
  }
  return rows
}
