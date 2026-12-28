import type { MetroNetwork } from '../src/line/shanghai-schema.ts'
import type { StreetTile } from '../src/line/street-tiles.ts'
import type { TrackHeights } from '../src/world/city-heights.ts'
import { openTracks } from '../src/world/city-viaducts.ts'
import { METRO_LOW_M, metroRoom } from '../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../src/world/main-rail-near.ts'
import { planMainRail } from '../src/world/main-rail.ts'
import { createLineMap } from '../src/world/street-deck.ts'

// 挨着正线走的场线，照画出来的位置和高低，写进 track-rise.json 的 yards：近处的栏板、围栏、支柱照着让开（src/world/rail-mouths.ts）。
// 线来自街道格子里的 OpenStreetMap 股道，高低是推定。由 city-rise.ts 调用。

/** 离正线中线多远的一段才碰得着站台边、第三轨、栏板：再近的就是接着正线直走，太远的在栏板外面。两条正线共一座宽桥、场线从中间沉下去的，离两边都有 8 米多 */
const NEAR_M = [0.15, 8.6] as const
/** 比正线低过、高过这么多的不算，与 rail-mouths.ts 一致，留一点余量 */
const LOW_M = 4.4, HIGH_M = 1.4
/** 国铁上桥的坡就在旁边，栏板碰不着，支柱还碰得着，多认一段 */
const RAMP_M = 4.4
const STEP_M = 3

/** beside 给一条线：只要挨着它的，而且要国铁的股道，不要地铁场线。市域机场线出虹桥后夹在国铁中间走 */
export function yardsOf(network: MetroNetwork, heights: TrackHeights, tiles: readonly StreetTile[], beside?: string): number[][] {
  const isWanted = ({ owner }: { readonly owner?: string | null }): boolean => (owner === 'metro') === (beside === undefined)
  const open = openTracks(network, heights), layered = openTracks(network, heights, METRO_LOW_M, undefined, true), map = createLineMap(beside === undefined ? layered : openTracks({ ...network, routes: network.routes.filter(({ line }) => line === beside), stationTracks: [] }, heights, METRO_LOW_M))
  const mine = tiles.filter(({ rail }) => rail?.tracks.some(isWanted)).map((tile) => ({ ...tile, buildings: [] }))
  const { runs } = planMainRail(railDataOf(mine, metroCover(open), () => true, metroBeside(open), metroRoom(layered)))
  const isNear = (p: { readonly x: number; readonly y: number; readonly z: number }): boolean => map.around(p, NEAR_M[1], p.y - (beside === undefined ? HIGH_M : RAMP_M), p.y + LOW_M).some(({ a, b }) => {
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))), awayM = Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z)
    return awayM > NEAR_M[0] && awayM < NEAR_M[1]
  })
  return runs.filter(({ track }) => isWanted(track)).flatMap(({ spots }) => {
    const out: number[][] = []
    let isOn = false
    spots.slice(1).forEach((b, i) => {
      const a = spots[i] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / STEP_M)), put = ({ x, y, z }: typeof a) => [x, z, y].map((v) => Math.round(v * 10))
      if (!Array.from({ length: count + 1 }, (_, k) => k / count).some((t) => isNear({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }))) { isOn = false; return }
      if (isOn) out.at(-1)?.push(...put(b))
      else out.push([...put(a), ...put(b)])
      isOn = true
    })
    return out
  })
}
