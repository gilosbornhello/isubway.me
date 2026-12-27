import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { looksFor } from '../../src/app/metro-stations.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { berthOf, createRoutePath, slotAlong, slotOf, type ExteriorPath, type SlotSpot } from '../../src/world/exterior.ts'
import { isTrough, slotFrameOf, TROUGH, withMate } from '../../src/world/exterior-path.ts'
import { createBesides } from '../../src/world/rail-beside.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { berthAt, heights, network, routes } from './metro-platforms.shared.ts'

// 车外看地下列车：路面开的口不能比下面画的土壁还宽，不然中间露出天色。上海每一处忽然变宽变窄的地方，每个窗口都量。

const styles = createStationStyles(JSON.parse(readFileSync(new URL('../../data/shanghai/metro-stations.json', import.meta.url), 'utf8')))
/** 土壁按这么长一格画，上沿压进路面底下这么多，见 exterior-way.ts 的 drawCut */
const CELL_M = 6, UNDER_M = 0.6
const SHIFT_M = 30, WINDOW = { behindM: 225, aheadM: 165 } as const
/** 一格里宽窄变了这么多才值得量 */
const JUMP_M = 1

type At = readonly [x: number, z: number]
function pathOf(id: string): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite), along = heights.along(id)
  const mated = withMate(createRoutePath(route, along, berthAt(id), designStops(route, other, along, looksFor(route.info, undefined, styles))), route, other, heights.along(other.id))
  const besides = createBesides(mated, besideTracks(network, id), (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
  return { ...mated, ...(besides && { besides }), lids: heights.lids(id) }
}
const edgesOf = ({ x, z, halfM, heading }: SlotSpot): readonly [At, At] => [[x - Math.cos(heading) * halfM, z - Math.sin(heading) * halfM], [x + Math.cos(heading) * halfM, z + Math.sin(heading) * halfM]]
/** 路面的口比土壁宽出多少米，最多的一处 */
function overAt(path: ExteriorPath, spots: readonly SlotSpot[], m: number): number {
  const own = slotFrameOf(path).at(m), sin = Math.sin(own.heading), cos = Math.cos(own.heading)
  /** 一条边在这道横线上落在中线哪里，不经过就没有 */
  const cross = ([px, pz]: At, [qx, qz]: At): number | null => {
    const a = (px - own.x) * sin - (pz - own.z) * cos, b = (qx - own.x) * sin - (qz - own.z) * cos
    if (a * b > 0 || Math.abs(a - b) < 1e-9 || Math.min(Math.abs(a), Math.abs(b)) > 80) return null
    const t = a / (a - b)
    return (px + (qx - px) * t - own.x) * cos + (pz + (qz - pz) * t - own.z) * sin
  }
  const soilAt = (at: number): readonly [At, At] => { const { leftM, rightM } = slotOf(path, at), there = slotFrameOf(path).at(at), [lx, , lz] = there.place(leftM - UNDER_M, 0), [rx, , rz] = there.place(rightM + UNDER_M, 0); return [[lx, lz], [rx, rz]] }
  const low = Math.floor(m / CELL_M) * CELL_M, from = soilAt(low), to = soilAt(low + CELL_M), left = cross(from[0], to[0]), right = cross(from[1], to[1])
  if (left === null || right === null) return 0
  return Math.max(0, ...spots.slice(1).flatMap((b, i) => {
    const a = spots[i]
    if (!a || (a.halfM <= 0 && b.halfM <= 0)) return []
    const [al, ar] = edgesOf(a), [bl, br] = edgesOf(b), l = cross(al, bl), r = cross(ar, br)
    return [...(l === null || Math.abs(l) > 40 ? [] : [left - l]), ...(r === null || Math.abs(r) > 40 ? [] : [r - right])]
  }))
}

test('上海每处剖口忽然变宽变窄的地方，路面都开在土壁里面，不露天色', (t) => {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), bads: { readonly overM: number; readonly said: string }[] = []
  let spotsAsked = 0
  for (const { id, line, stops, lengthM } of network.routes) {
    if (line === 'maglev') continue
    const path = pathOf(id), isDeep = (m: number): boolean => !isTrough(path, m) && path.groundY - path.frame.at(m).y > TROUGH.deepM
    const jumps: number[] = []
    let last = slotOf(path, 0)
    for (let m = CELL_M; m < lengthM; m += CELL_M) {
      const now = slotOf(path, m)
      if (Math.max(Math.abs(now.leftM - last.leftM), Math.abs(now.rightM - last.rightM)) > JUMP_M && isDeep(m - CELL_M / 2)) jumps.push(m - CELL_M)
      last = now
    }
    // 按窗口走，一个窗口只取一次点，再量落在里面的每一处
    const overs = jumps.map(() => 0)
    spotsAsked += jumps.length
    for (let at = 0; at <= lengthM; at += SHIFT_M) {
      const fromM = at - WINDOW.behindM, toM = at + WINDOW.aheadM, near = jumps.flatMap((jumpM, i) => (jumpM >= fromM && jumpM <= toM ? [{ jumpM, i }] : []))
      if (near.length === 0) continue
      const spots = slotAlong(path, fromM, toM), known = new Map<number, number>()
      for (const { jumpM, i } of near) for (let m = Math.max(1, fromM + CELL_M, jumpM - 21); m <= Math.min(lengthM - 1, toM - CELL_M, jumpM + 27); m += 2) {
        if (!isDeep(m)) continue
        const overM = known.get(m) ?? overAt(path, spots, m)
        known.set(m, overM)
        overs[i] = Math.max(overs[i] ?? 0, overM)
      }
    }
    for (const [i, jumpM] of jumps.entries()) {
      const overM = overs[i] ?? 0, from = stops.filter(({ m }) => m <= jumpM).at(-1) ?? stops[0]
      if (overM > 0.05) bads.push({ overM, said: `${id} ${names.get(from?.station ?? '')}后 ${Math.round(jumpM - (from?.m ?? 0))} m：${overM.toFixed(1)}` })
    }
  }
  t.diagnostic(`${spotsAsked} 处变宽变窄，${bads.length} 处露出来`)
  for (const { said } of bads.sort((a, b) => b.overM - a.overM).slice(0, 25)) t.diagnostic(said)
  assert.ok(spotsAsked > 50)
  assert.equal(bads.length, 0)
})
