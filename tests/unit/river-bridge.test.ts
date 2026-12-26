import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import rawVehicle from '../../data/vehicles/sh-01a06.json' with { type: 'json' }
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { bridgeProblems } from '../../src/line/river-bridge-check.ts'
import { BRIDGE_CONFIG, createRiverBridge } from '../../src/line/river-bridge.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { bridgeGeometry } from '../../src/world/city-bridge.ts'
import { createCity } from '../../src/world/city.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createStreetPlan } from '../../src/world/city-street-plan.ts'
import { createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { readRise } from '../../tools/city-rise.ts'

// 闵浦二桥：跨度照资料，两个方向的列车都从桁架里面过，主跨里没有墩，公路两头落地接街道。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), city = read<ShanghaiCity>('city'), corridor = read<ShanghaiCorridor>('corridor')
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), bridge = createRiverBridge(routes) ?? assert.fail('没有桥')
const WAYS = ['5-xinzhuang-to-fengxian-xincheng', '5-fengxian-xincheng-to-xinzhuang'], { size } = bridge
const vehicle = toVehicleData(await loadVehicle(rawVehicle))
/** 一条交路在主桥上的各点 */
const onBridge = (id: string) => { const route = routes.route(id); return Array.from({ length: Math.floor(route.lengthM / 5) }, (_, i) => route.poseAt(i * 5)).flatMap((p) => { const at = bridge.locate(p.x, p.z); return at && at.s >= 0 && at.s <= size.lengthM ? [{ ...p, ...at }] : [] }) }

test('登记：公开项有来源，推定项有理由；改坏的副本会报出来', () => {
  assert.deepEqual(bridgeProblems(BRIDGE_CONFIG), [])
  interface Raw { facts: Record<string, { value: number; source?: string }>; drawn: Record<string, { value: number; level: string }> }
  const spoil = (change: (raw: Raw) => void) => { const raw = structuredClone(BRIDGE_CONFIG) as Raw; change(raw); return bridgeProblems(raw).join() }
  assert.match(spoil(({ facts }) => { if (facts.mainSpanM) facts.mainSpanM.value = 300 }), /总长/)
  assert.match(spoil(({ facts }) => { delete facts.lanes?.source }), /lanes/)
  assert.match(spoil(({ drawn }) => { if (drawn.towerAboveRoadM) drawn.towerAboveRoadM.level = 'public' }), /towerAboveRoadM/)
})

test('主桥盖住整段江面；塔把 436.65 m 分成公开的几跨，主跨里没有支点', () => {
  assert.deepEqual([size.lengthM, size.towerM, size.lengthM - size.towerM].map((v) => Math.round(v * 100) / 100), [436.65, 185.25, 251.4])
  assert.deepEqual(bridge.supportsM.filter((s) => s > size.towerM && s < size.lengthM), [])
  const wet = createCityMask({ ...city, expressways: [], parks: [], landmarks: [] }, { ...corridor, roads: [], parks: [] }, { tracks: [] })
  for (let s = -480; s <= size.lengthM + 480; s += 5) { const { x, z } = bridge.place(s, 0); if (s < 0 || s > size.lengthM) assert.equal(wet.coverAt(x, z), 'open', `${s} m 在水里，却不在主桥上`) }
})

test('上下行都从桁架里过：两边、头顶都有空；近景在桥上不立普通桥墩', () => {
  for (const id of WAYS) {
    const list = onBridge(id), yAt = heights.along(id)
    assert.ok(list.length > 80, `${id} 只有 ${list.length} 点在桥上`)
    for (const { m, lateralM } of list) {
      assert.ok(Math.abs(yAt(m) - size.railY) < 0.1, `${m} 轨面 ${yAt(m)}`)
      assert.ok(Math.abs(lateralM) + 1.6 < size.trussHalfM - 1, `离桁架只剩 ${(size.trussHalfM - Math.abs(lateralM)).toFixed(1)} m`)
    }
    const middle = list[Math.floor(list.length * 0.7)] ?? assert.fail(), plain = createRoutePath(routes.route(id), yAt), origin = { ...plain.frame.at(middle.m), x: 0, y: 0, z: 0 }
    const lowest = (path: typeof plain) => {
      const exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() }), at = exterior.way.geometry
      exterior.update({ frontM: middle.m, doorProgress: 0, origin, grown: 1, lidM: 1 })
      const position = at.getAttribute('position'), count = at.index ? Math.min(at.drawRange.count, at.index.count) : 0
      let low = Infinity
      for (let i = 0; i < count; i++) { const k = at.index?.getX(i) ?? 0, spot = bridge.locate(position.getX(k), position.getZ(k)); if (spot && spot.s > 8 && spot.s < size.lengthM - 8) low = Math.min(low, position.getY(k)) }
      exterior.dispose()
      return low
    }
    assert.ok(lowest(plain) < 1, '原来应该有落地的墩')
    assert.ok(lowest({ ...plain, carries: bridge.carries }) > size.railY - 1, '主桥里还有普通桥墩')
  }
  assert.ok(size.roadY - size.railY > 3.9 + 3)
})

test('公路：靠右各一条，桥外先离开轨道再下坡，落地正好接上街道；街道不钻到桥底', () => {
  const work = createStreetPlan({ network, city, corridor })
  let step = work.next()
  while (!step.done) step = work.next()
  const plan = step.value, mask = createCityMask(city, corridor, network)
  assert.equal(bridge.roads.length, 2)
  for (const road of bridge.roads) {
    const spots = road.map((p) => ({ ...p, ...(bridge.locate(p.x, p.z) ?? assert.fail()) })), middle = spots[spots.length >> 1] ?? assert.fail(), next = spots[(spots.length >> 1) + 1] ?? assert.fail()
    assert.equal(Math.sign(middle.lateralM), Math.sign(next.s - middle.s), '没有靠右')
    for (const { s, y, lateralM, x, z } of spots) {
      if (y < size.roadY - 0.5) assert.ok(Math.abs(lateralM) > 11.5, `${s.toFixed(0)} m 处降到 ${y.toFixed(1)}，还压着轨道`)
      if (y < 5) assert.equal(mask.coverAt(x, z, 4), 'open', `${s.toFixed(0)} m`)
    }
    for (const end of [road[0], road.at(-1)]) {
      assert.ok(end && Math.abs(end.y) < 0.05)
      const gapM = Math.min(...plan.streets.flatMap(({ points }) => [points[0], points.at(-1)]).map((p) => (p ? Math.hypot(p.x - end.x, p.z - end.z) : Infinity)))
      assert.ok(gapM < 22, `落地处离街道 ${gapM.toFixed(0)} m`)
    }
  }
  for (const { points } of plan.streets) for (const { x, z } of points) { const at = bridge.locate(x, z); assert.ok(!at || at.s < -479 || at.s > size.lengthM + 479 || Math.abs(at.lateralM) > 60, '街道还在桥下') }
})

test('车在主桥或匝道旁边时，上面的公路不揭开；离开以后照旧', () => {
  const scene = createCity({ network, city, corridor }), coverAt = (s: number) => {
    const at = (behindM: number) => bridge.place(s - behindM, 0)
    scene.setCover([at(0), at(60), at(120)], 16)
    return scene.uniforms.coverM.value.y
  }
  for (const s of [-300, 200, size.lengthM + 60, size.lengthM + 300]) assert.equal(coverAt(s), 0, `${s} m`)
  assert.ok(coverAt(-900) > 0)
  scene.dispose()
})

test('几何：面数有数，塔柱和桁架都不碰列车', () => {
  const { frame, detail } = bridgeGeometry(bridge), triangles = [frame, detail].reduce((sum, g) => sum + (g.index?.count ?? 0) / 3, 0)
  assert.ok(triangles > 2000 && triangles < 9000, `${triangles}`)
  let top = 0
  for (const geometry of [frame, detail]) {
    const at = geometry.getAttribute('position')
    for (let i = 0; i < at.count; i++) {
      const y = at.getY(i), spot = bridge.locate(at.getX(i), at.getZ(i))
      top = Math.max(top, y)
      if (spot && y > size.railY + 0.1 && y < size.railY + 5) assert.ok(Math.abs(spot.lateralM) > 5, `(${spot.s.toFixed(0)}, ${spot.lateralM.toFixed(1)}, ${y.toFixed(1)}) 在列车里`)
    }
    geometry.dispose()
  }
  assert.ok(top > size.roadY + 80)
})
