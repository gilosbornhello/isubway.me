import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, createRoutePath, isTrough, slotAlong, WAY_KIND, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { readRise } from '../../tools/city-rise.ts'

// 驾驶室往前看的线路：看得够远；从高架、地面下到隧道，先是敞开的引道，再是洞口，路面不横切进来。
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
// 数据包已由 data:check 校验
const network = read('shanghai/network.json') as ShanghaiNetwork, vehicle = toVehicleData(await loadVehicle(read('vehicles/sh-01a06.json')))
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))
const paths = new Map(network.routes.map(({ id }) => [id, createRoutePath(routes.route(id), heights.along(id))]))
const depthAt = (path: ExteriorPath, m: number) => path.groundY - path.frame.at(m).y
/** 一条交路上的引道，从浅到深或从深到浅 */
function troughsOf(id: string, path: ExteriorPath): { fromM: number; toM: number }[] {
  const out: { fromM: number; toM: number }[] = []
  for (let m = 0; m < routes.route(id).lengthM; m += 6) {
    if (!isTrough(path, m)) continue
    const last = out.at(-1)
    if (last?.toM === m) last.toM = m + 6
    else out.push({ fromM: m, toM: m + 6 })
  }
  return out
}
interface Point { readonly aheadM: number; readonly lateral: number; readonly height: number; readonly kind: number }
function cabSees(path: ExteriorPath, m: number): { readonly points: Point[]; readonly quads: number } {
  const exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() }), origin = path.frame.at(m), sin = Math.sin(origin.heading), cos = Math.cos(origin.heading)
  exterior.update({ frontM: m, doorProgress: 0, origin, grown: 0, lidM: 6.2, isAlone: true, isCab: true })
  const { geometry } = exterior.way, at = geometry.getAttribute('position'), quality = geometry.getAttribute('finish'), quads = geometry.drawRange.count / 6
  const points = Array.from({ length: quads * 4 }, (_, i): Point => ({ aheadM: at.getX(i) * sin - at.getZ(i) * cos, lateral: at.getX(i) * cos + at.getZ(i) * sin, height: at.getY(i), kind: quality.getY(i) }))
  exterior.dispose()
  return { points, quads }
}

test('驾驶室里前方 400 m 都有轨道；全网各处都装得下', () => {
  const id = '3-shanghai-south-railway-station-to-north-jiangyang-road', path = paths.get(id) ?? assert.fail()
  assert.ok(Math.max(...cabSees(path, routes.route(id).stop('3/hongkou-football-stadium').m).points.map(({ aheadM }) => aheadM)) > 400)
  let most = 0
  for (const { id: route, stops } of network.routes) {
    const own = paths.get(route) ?? assert.fail(), exterior = createExterior({ path: own, vehicle, uniforms: createCityUniforms() })
    for (const [i, { m }] of stops.entries()) if (i % 4 === 0) {
      exterior.update({ frontM: m - 200, doorProgress: 0, origin: own.frame.at(m), grown: 0, lidM: 6.2, isAlone: true, isCab: true })
      most = Math.max(most, exterior.way.geometry.drawRange.count / 6)
    }
    exterior.dispose()
  }
  assert.ok(most < WAY_QUADS * 0.85, `最多 ${most} / ${WAY_QUADS}`)
})

test('下地的坡道：先是两面挡墙的敞开引道，路面在这里让开；进洞以后才有管片，路面合上', (t) => {
  let count = 0, atStops = 0
  for (const [id, path] of paths) for (const { fromM, toM } of troughsOf(id, path)) {
    count++
    // 有站正好在坡道上，那里要让到站台（中线外 5.6 m）以外。上海现在没有这样的站，这半条碰不到，由 trough-walls.test.ts 用纽约的站补上
    const stops = path.stopsM.filter((stop) => stop + 18 > fromM && stop - 190 < toM), spots = slotAlong(path, fromM - 100, toM + 100, 0)
    atStops += stops.length
    for (let m = fromM + 3; m < toM; m += 6) {
      const at = path.frame.at(m), near = spots.reduce((a, b) => (Math.hypot(b.x - at.x, b.z - at.z) < Math.hypot(a.x - at.x, a.z - at.z) ? b : a)), isNear = Math.hypot(near.x - at.x, near.z - at.z) < 2.9
      if (isNear) assert.ok(near.halfM > (stops.some((stop) => m > stop - 190 && m < stop + 18) ? 5.6 : 2.8) && near.halfM < 6.2, `${id} ${m} 引道上路面没让开：${near.halfM}`)
    }
  }
  assert.ok(count >= 20, `只有 ${count} 处`)
  t.diagnostic(`全网 ${count} 处引道，其中 ${atStops} 处挨着车站`)

  const id = '1-fujin-road-to-xinzhuang', path = paths.get(id) ?? assert.fail(), down = troughsOf(id, path).find(({ fromM, toM }) => depthAt(path, toM) > depthAt(path, fromM)) ?? assert.fail(), { points } = cabSees(path, down.fromM)
  const lengthM = down.toM - down.fromM, trough = points.filter(({ aheadM }) => aheadM > 0 && aheadM < lengthM - 8), tunnel = points.filter(({ aheadM }) => aheadM > lengthM + 8 && aheadM < lengthM + 80)
  assert.ok(trough.length > 100 && trough.every(({ kind }) => kind !== WAY_KIND.lining), '引道上还套着管子')
  assert.ok(tunnel.some(({ kind }) => kind === WAY_KIND.lining), '进洞以后没有管片')
  assert.ok(slotAlong(path, down.toM + 7, down.toM + 200, 0).every(({ halfM }) => halfM === 0), '洞顶的路面没合上')
})

test('站台上面有平桥：站棚到桥边断开，不横在桥面的街上；桥以外照常有棚', () => {
  const newyork = read('newyork/network.json') as ShanghaiNetwork, id = 'b-bedford-park-blvd-to-brighton-beach', lined = createShanghaiRoutes(newyork).route(id), city = createTrackHeights(newyork, readRise('newyork')), stop = newyork.routes.find((route) => route.id === id)?.stops.find(({ station }) => station === 'b/newkirk-plaza')
  assert.ok(stop)
  const lids = city.lids(id), whole = createRoutePath(lined, city.along(id)), fromM = stop.m - 120
  // 站棚底比轨面高 4.9 m，桥两头的栏板不算
  const covered = (path: ExteriorPath) => cabSees(path, fromM).points.filter(({ lateral, height }) => Math.abs(lateral) > 2.5 && Math.abs(lateral) < 6 && height > 4.85 && height < 5.6).map(({ aheadM }) => fromM + aheadM).filter((m) => m > stop.m - 110 && m < stop.m)
  const isUnder = (m: number) => lids.some((lid) => m > lid.fromM + 0.5 && m < lid.toM - 0.5)
  assert.ok(covered(whole).some(isUnder), '不给平桥时棚子从上面过，量得出来')
  const cut = covered({ ...whole, lids })
  assert.deepEqual(cut.filter(isUnder), [])
  assert.ok(cut.length > 0)
})

test('剖口分得清揭开的和本来敞着的：路堑里的几段记作 isCut，旁边的真楼不跟着沉；洞里和别的城没有', () => {
  const newyork = read('newyork/network.json') as ShanghaiNetwork, id = 'b-bedford-park-blvd-to-brighton-beach', city = createTrackHeights(newyork, readRise('newyork')), cuttings = city.cuttings(id), whole = createRoutePath(createShanghaiRoutes(newyork).route(id), city.along(id)), cut = { ...whole, cuttings }
  const own = cuttings.find(({ fromM, toM }) => toM - fromM > 150) ?? assert.fail(), spots = slotAlong(cut, own.fromM + 20, own.toM - 20, 0)
  assert.ok(spots.some(({ halfM }) => halfM > 0) && spots.every(({ isCut }) => isCut))
  assert.ok(slotAlong(whole, own.fromM + 20, own.toM - 20, 0).every(({ isCut }) => !isCut))
  for (const path of paths.values()) assert.ok(slotAlong(path, 500, 900, 1).every(({ isCut }) => !isCut))
})
