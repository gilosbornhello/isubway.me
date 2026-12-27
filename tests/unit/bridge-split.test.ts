import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, type Exterior, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { platformAt } from '../../src/world/power-draw.ts'
import { createBesides } from '../../src/world/rail-beside.ts'
import { readRise } from '../../tools/city-rise.ts'

// 两座桥并成一座、一座分成两座的地方：中间的栏板从桥面上慢慢长起来，不许有一堵端头立在桥面中间。
afterEach(() => resetCity())
const STEP_M = 6, REACH_M = 45
/** 交界处高出桥面多少算突然冒出来。电缆槽盖板、步道板不到 0.3 m */
const TALL_M = 0.45, DECK_M = -0.42, NEAR_M = 2

/** 交界两边 NEAR_M 以内，两股道中间从桥面冒出来、高过 TALL_M 的点，各离交界多远、多高 */
function blunt({ way }: Exterior, { frame, mate }: ExteriorPath, m: number): string[] {
  const at = way.geometry.getAttribute('position'), origin = frame.at(m), count = way.geometry.drawRange.count / 6 * 4, out = new Set<string>()
  const spots = Array.from({ length: 2 * NEAR_M + 1 }, (_, i) => m - NEAR_M + i).map((own) => ({ own, s: frame.at(own), by: mate?.offsetAt(own) ?? null }))
  for (let q = 0; q < count; q++) {
    const x = at.getX(q) + way.position.x + origin.x, y = at.getY(q) + way.position.y + origin.y, z = at.getZ(q) + way.position.z + origin.z
    for (const { own, s, by } of spots) {
      const dx = x - s.x, dz = z - s.z, alongM = dx * Math.sin(s.heading) - dz * Math.cos(s.heading), lateral = (dx * Math.cos(s.heading) + dz * Math.sin(s.heading)) * Math.sign(by ?? 0), high = y - s.y
      if (by !== null && Math.abs(alongM) < 0.5 && lateral > 2.2 && lateral < Math.abs(by) - 2.2 && high > DECK_M + TALL_M && high < 1) out.add(`${(own + alongM - m).toFixed(0)}/${high.toFixed(1)}`)
    }
  }
  return [...out]
}

const CITIES = readdirSync(new URL('../../src/line/cities', import.meta.url)).map((name) => name.replace('.ts', ''))
for (const city of ['shanghai', ...CITIES]) test(`${city}：桥面并拢、分开的地方，中间的栏板慢慢长起来，交界处没有突然冒出来的`, (t) => {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  if (city !== 'shanghai') resetCity({ id: city, files: Object.fromEntries((['metro-fleets', 'metro-cabs'] as const).filter((name) => existsSync(url(name))).map((name) => [name, read(name)])) })
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), found: string[] = [], bads: string[] = [], seen = new Set<string>()
  // 磁浮不走钢轨，车另有一套，两股道一直并排
  for (const { id, line } of network.routes) {
    if (line === 'maglev') continue
    const route = routes.route(id), other = routes.route(route.info.opposite), shape = shapeOf(fleetOf(id)), mated = withMate(createRoutePath(route, heights.along(id), berthOf(shape)), route, other, heights.along(other.id)), { mate, frame, groundY } = mated
    if (!mate) continue
    const besides = createBesides(mated, besideTracks(network, id), (station) => route.stop(station).m, (x, z) => route.project(x, z).m), path: ExteriorPath = { ...mated, ...(besides && { besides }) }
    let exterior: Exterior | null = null
    const isBridge = (m: number) => groundY - frame.at(m).y < -2.2
    for (let m = STEP_M; m < route.lengthM - STEP_M; m += STEP_M) {
      const [before, after] = [m - STEP_M / 2, m + STEP_M / 2]
      if (!isBridge(before) || !isBridge(after) || mate.offsetAt(before) === null || mate.offsetAt(after) === null || mate.isShared(before) === mate.isShared(after)) continue
      // 岛式站台正好在两股道中间，那里没有栏板
      if (platformAt(path, m, NEAR_M + 1) !== null) continue
      const { x, z } = frame.at(m), key = `${Math.round(x / 40)},${Math.round(z / 40)}`
      if (seen.has(key)) continue
      seen.add(key)
      found.push(`${id} ${m}`)
      exterior ??= createExterior({ path, vehicle: shape, uniforms: createCityUniforms() })
      exterior.update({ frontM: Math.min(route.lengthM, m + REACH_M), doorProgress: 0, origin: frame.at(m), grown: 0, lidM: 6.2, isAlone: true, isCab: false })
      const bad = blunt(exterior, path, m)
      if (bad.length) bads.push(`${id} ${m}：${bad.join()}`)
    }
    exterior?.dispose()
  }
  t.diagnostic(`${found.length} 处：${found.slice(0, 40).join('；')}`)
  assert.deepEqual(bads, [])
})
