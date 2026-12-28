import assert from 'node:assert/strict'
import { createHash, type Hash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import type { Mesh } from 'three'
import { looksFor } from '../../src/app/metro-stations.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { createBesides } from '../../src/world/rail-beside.ts'
import { designStops, hallOf } from '../../src/world/station-hall.ts'
import { readRise } from '../../tools/city-rise.ts'

// 上海第二批改了几处共用的画法：侧线的头收拢、折返岔口补钢轨和接触网、离得远的对向接触网画粗、窄站台的长椅、中线的尽头。
// 这些只对上海生效。别的城市画出来的要和第一批 6eea170fe 一模一样，所以锁住指纹：线路、站厅的每个顶点和站台上每样东西的位置。
// 指纹是在 6eea170fe 上跑这个文件得来的：LOOK_PRINT=1 node --import tsx --test tests/unit/other-cities-look.test.ts
const LOCKED: Readonly<Record<string, string>> = {
  beijing: '86607d39841883eb', guangzhou: '0ef1f4e22fe173c3', moscow: '938d5c32286c3e51', newyork: 'b6c976e245fc7b49', shenzhen: '692c9c853565626e', tokyo: 'b1152ce353cc9d96',
}
const FILES = ['metro-doors', 'metro-fleets', 'metro-forms', 'metro-limits', 'metro-power', 'metro-cabs', 'metro-gates'] as const
const CITIES = readdirSync(new URL('../../src/line/cities', import.meta.url)).map((name) => name.replace('.ts', ''))
/** 每条交路看几座站；有侧线的站另外全看 */
const SOME = 2
afterEach(() => resetCity())

function addMesh(hash: Hash, { geometry }: Mesh): void {
  const { index, drawRange: { start, count } } = geometry, position = geometry.getAttribute('position')
  const total = index?.count ?? position.count, end = Math.min(total, start + count), out: number[] = []
  // 按毫米记，免得末位舍入算成变了
  for (let i = start; i < end; i++) { const k = index ? index.getX(i) : i; out.push(Math.round(position.getX(k) * 1000), Math.round(position.getY(k) * 1000), Math.round(position.getZ(k) * 1000)) }
  hash.update(Int32Array.from(out))
}

for (const city of CITIES) test(`${city}：画出来的和第一批一样`, (t) => {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  resetCity({ id: city, files: Object.fromEntries(FILES.filter((name) => existsSync(url(name))).map((name) => [name, read(name)])) })
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), styles = createStationStyles(read('metro-stations') as Parameters<typeof createStationStyles>[0])
  const hash = createHash('sha256')
  let seen = 0
  for (const { id } of network.routes) {
    const route = routes.route(id), other = routes.route(route.info.opposite), along = heights.along(id), supply = supplyOf(route.info.line), shape = shapeOf(fleetOf(id)), { stops } = route.info
    const mated = withMate(createRoutePath(route, along, berthOf(shape), designStops(route, other, along, looksFor(route.info, undefined, styles))), route, other, heights.along(other.id))
    const besides = createBesides(mated, besideTracks(network, id), (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
    const path: ExteriorPath = { ...mated, ...(besides && { besides }), ...(supply && { supply }) }
    for (const m of [-200, 0, route.lengthM, route.lengthM + 200]) { const { x, y, z, heading } = path.frame.at(m); hash.update([x, y, z, heading].map((v) => v.toFixed(3)).join()) }
    stops.forEach(({ m }, index) => { const { fromM, toM, sides } = hallOf(path, index, m); hash.update(JSON.stringify([fromM, toM, sides], (_, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) : v))) })
    const spots = new Set([...(besides?.list.map(({ stopM }) => stopM) ?? []), ...Array.from({ length: SOME }, (_, i) => stops[Math.round(i * (stops.length - 1) / (SOME - 1))]?.m ?? 0)])
    const exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() })
    for (const m of spots) for (const [by, isCab] of [[-150, true], [0, false]] as const) {
      const at = Math.max(0, Math.min(route.lengthM, m + by))
      exterior.update({ frontM: at, doorProgress: 0, origin: path.frame.at(at), grown: 0, lidM: 6.2, isAlone: true, isCab })
      for (const mesh of [exterior.way, ...exterior.halls.filter(({ visible }) => visible)]) addMesh(hash, mesh)
      seen++
    }
    exterior.dispose()
  }
  const made = hash.digest('hex').slice(0, 16)
  t.diagnostic(`${network.routes.length} 条交路，看了 ${seen} 眼`)
  if (process.env.LOOK_PRINT) { console.log(`LOOK ${city} ${made}`); return }
  assert.equal(made, LOCKED[city])
})
