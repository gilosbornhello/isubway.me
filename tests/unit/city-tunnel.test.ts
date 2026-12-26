import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Mesh } from 'three'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, createRoutePath, WAY_KIND, WAY_QUADS } from '../../src/world/exterior.ts'
import { readRise } from '../../tools/city-rise.ts'

// 全网漫游的地下段：车头前方看得到管片环、灯带和示意站厅，不再是一根灰管子。
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const network = read('shanghai/network.json') as ShanghaiNetwork, vehicle = toVehicleData(await loadVehicle(read('vehicles/sh-01a06.json')))
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), LINE_1 = '1-xinzhuang-to-fujin-road'
const pathOf = (id: string) => createRoutePath(routes.route(id), heights.along(id)), path = pathOf(LINE_1), stopM = routes.route(LINE_1).stop('1/xujiahui').m

interface Point { readonly aheadM: number; readonly lateral: number; readonly height: number; readonly kind: number; readonly glow: number }
/** 画出来的每个顶点：离车头多远、离中线多远、离轨面多高 */
function drawnAt(id: string, m: number, lidM: number): { readonly points: Point[]; readonly quads: number } {
  const own = pathOf(id), exterior = createExterior({ path: own, vehicle, uniforms: createCityUniforms() }), origin = own.frame.at(m)
  exterior.update({ frontM: m, doorProgress: 0, origin, grown: 0, lidM, isAlone: true })
  const { geometry }: Mesh = exterior.way, at = geometry.getAttribute('position'), quality = geometry.getAttribute('finish'), quads = geometry.drawRange.count / 6
  const points = Array.from({ length: quads * 4 }, (_, i): Point => {
    const x = at.getX(i), z = at.getZ(i), aheadM = x * Math.sin(origin.heading) - z * Math.cos(origin.heading)
    return { aheadM, lateral: x * Math.cos(origin.heading) + z * Math.sin(origin.heading), height: at.getY(i), kind: quality.getY(i), glow: quality.getZ(i) }
  })
  exterior.dispose()
  return { points, quads }
}
const near = (points: readonly Point[], fromM: number, toM: number) => points.filter(({ aheadM }) => aheadM > fromM && aheadM < toM)

test('区间：一圈管片围住列车，每 10 m 一盏灯带，灯在车体以外', () => {
  const m = stopM + 600, { points } = drawnAt(LINE_1, m, 6.2), lining = near(points, 0, 60).filter(({ kind }) => kind === WAY_KIND.lining)
  assert.ok(lining.length > 200, `${lining.length}`)
  assert.ok(Math.max(...lining.map(({ height }) => height)) > 4.4 && Math.min(...lining.map(({ height }) => height)) < -0.7, '管片没有合成一圈')
  const lamps = near(points, 0, 60).filter(({ glow }) => glow > 0.9), at = [...new Set(lamps.map(({ aheadM }) => Math.round((aheadM + m) / 10)))].sort((a, b) => a - b)
  assert.ok(at.length >= 5 && at.slice(1).every((k, i) => k - (at[i] ?? 0) === 1), `灯在 ${at.join()}`)
  assert.ok(lamps.every(({ lateral, height }) => Math.abs(lateral) > 1.6 || height > 3.9), '灯碰到车体')
})

test('车站：站台两侧有墙和顶，管子不穿过站厅；车头前方还有一截站台和端墙', () => {
  const { points } = drawnAt(LINE_1, stopM, 6.2), hall = near(points, -60, 8)
  assert.equal(hall.filter(({ kind }) => kind === WAY_KIND.lining).length, 0, '站厅里还套着管子')
  const room = hall.filter(({ kind }) => kind === WAY_KIND.wall)
  assert.ok(room.some(({ lateral }) => lateral > 5.5) && room.some(({ lateral }) => lateral < -5.5) && Math.max(...room.map(({ height }) => height)) > 4.2)
  assert.ok(near(points, 8, 20).some(({ kind, lateral }) => kind === WAY_KIND.wall && Math.abs(lateral) > 3), '车头前方没有站台那一截')
  assert.ok(near(points, 30, 90).some(({ kind }) => kind === WAY_KIND.lining), '出站以后没有隧道')
  // 揭开以后只剩站台高度以下，从上面看得见车
  assert.ok(Math.max(...near(drawnAt(LINE_1, stopM, 1.05).points, -60, 8).filter(({ kind }) => kind === WAY_KIND.wall).map(({ height }) => height)) < 1.2)
})

test('高架和地面不画站厅、管片和隧道灯', () => {
  const id = '3-shanghai-south-railway-station-to-north-jiangyang-road', { points } = drawnAt(id, routes.route(id).stop('3/hongkou-football-stadium').m, 6.2)
  assert.ok(points.length > 0 && points.every(({ kind, glow }) => kind !== WAY_KIND.lining && kind !== WAY_KIND.wall && glow < 0.9))
})

test('用量：全网每座站和站间都装得下，留有余量', () => {
  let most = 0
  for (const { id, stops } of network.routes) {
    const own = pathOf(id), exterior = createExterior({ path: own, vehicle, uniforms: createCityUniforms() })
    for (const [i, { m }] of stops.entries()) if (i % 3 === 0) for (const lidM of [6.2, 1.05]) {
      exterior.update({ frontM: m, doorProgress: 0, origin: own.frame.at(m), grown: 0, lidM, isAlone: true })
      most = Math.max(most, exterior.way.geometry.drawRange.count / 6)
    }
    exterior.dispose()
  }
  assert.ok(most < WAY_QUADS * 0.85, `最多 ${most} / ${WAY_QUADS}`)
  assert.ok(path.stopsM.length === 28)
})
