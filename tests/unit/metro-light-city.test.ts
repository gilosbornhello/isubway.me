import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { BufferGeometry, Mesh } from 'three'
import { createRiverBridge } from '../../src/line/river-bridge.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { bridgeDecks, bridgeGeometry } from '../../src/world/city-bridge.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { FACE, shapeGeometry } from '../../src/world/city-street-shapes.ts'
import { PLATFORM_TOP } from '../../src/world/exterior-path.ts'
import { createRoutePath } from '../../src/world/exterior.ts'
import { createRideLight } from '../../src/world/ride-light.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'
import { readRise } from '../../tools/city-rise.ts'

// 城里自己的灯：闵浦二桥下层一排小灯、桥下比桥上暗；街灯的灯头亮着，灯杆不亮。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const luma = (r: number, g: number, b: number): number => r * 0.3 + g * 0.59 + b * 0.11
const corners = (geometry: BufferGeometry, name: string) => {
  const position = geometry.getAttribute('position'), own = geometry.getAttribute(name)
  return Array.from({ length: position.count }, (_, i) => ({ x: position.getX(i), y: position.getY(i), z: position.getZ(i), value: [own.getX(i), own.getY(i), own.getZ(i)] as const }))
}

test('闵浦二桥：每一节下层两侧各有一盏小灯，挂在上层桥面底下，不进列车的空间；下层桥面比上层暗', () => {
  const bridge = createRiverBridge(createShanghaiRoutes(network)) ?? assert.fail('没有桥'), { size } = bridge, { frame, detail } = bridgeGeometry(bridge)
  const lamps = corners(detail, 'color').filter(({ value }) => luma(...value) > 1.3)
  assert.equal(lamps.length, size.panels * 2 * 16, '每盏四面，每面四角')
  for (const { x, y, z } of lamps) {
    const spot = bridge.locate(x, z) ?? assert.fail()
    assert.ok(y > size.railY + 5 && y < size.roadY - 1, `灯在 ${y}`)
    assert.ok(spot.s >= 0 && spot.s <= size.lengthM && Math.abs(spot.lateralM) < size.trussHalfM)
  }
  assert.equal(corners(frame, 'color').some(({ value }) => luma(...value) > 1.3), false, '塔和墩不发亮')
  const [upper, lower] = bridgeDecks(bridge)
  assert.ok(upper && lower && luma(...lower.color) < luma(...upper.color) * 0.8)
})

test('整座桥从头开到尾：驾驶台的日光处处是个数，桥中间不黑；桁架两头和一节多长不随窗口变', () => {
  const routes = createShanghaiRoutes(network), bridge = createRiverBridge(routes) ?? assert.fail('没有桥'), heights = createTrackHeights(network, readRise('shanghai')), { size } = bridge
  for (const id of ['5-xinzhuang-to-fengxian-xincheng', '5-fengxian-xincheng-to-xinzhuang']) {
    const path = { ...createRoutePath(routes.route(id), heights.along(id)), carries: bridge.carries, trussPanelM: size.lengthM / size.panels }, light = createRideLight(), { lengthM } = routes.route(id)
    const starts: number[] = [], shades: number[] = []
    for (let m = 0; m < lengthM; m += 5) {
      const spot = path.frame.at(m), at = bridge.locate(spot.x, spot.z)
      if (!at || at.s < -300 || at.s > size.lengthM + 300) continue
      for (const isCab of [true, false]) light.update({ path, frontM: m, origin: spot, isCab, speedMs: 0 })
      light.update({ path, frontM: m, origin: spot, isCab: true, speedMs: 0 })
      assert.ok(light.eyeSky > 0.5 && light.eyeSky <= 1, `${id} ${m} 日光 ${light.eyeSky}`)
      if (at.s < 10 || at.s > size.lengthM - 10) continue
      shades.push(light.eyeSky)
      const { x, y } = (light.uniforms.truss as { value: { x: number; y: number } }).value // 同一张表里各项类型不同
      starts.push(m + x)
      assert.ok(Math.abs(y - x - size.lengthM) < 8, `${id} ${m} 桁架长 ${y - x}`)
    }
    assert.ok(shades.length > 70 && Math.max(...shades) < 0.9)
    assert.ok(Math.max(...starts) - Math.min(...starts) < 0.1, `${id} 起点在 ${Math.min(...starts)} 到 ${Math.max(...starts)} 之间变`)
  }
})

test('露天站台：站棚盖着的一段站台面暗一档，露在外面的照旧', () => {
  const tonesAt = (id: string, station: string): Map<string, number[]> => {
    const path = styledPath(id), index = createShanghaiRoutes(network).route(id).info.stops.findIndex((stop) => stop.station === station), stopM = path.stopsM[index] ?? assert.fail(), origin = path.frame.at(stopM), exterior = exteriorAt(path, id)
    exterior.update({ frontM: stopM, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true })
    const { geometry } = exterior.way as Mesh<BufferGeometry>, color = geometry.getAttribute('color'), chain = geometry.getAttribute('chainM'), position = geometry.getAttribute('position'), found = new Map<string, number[]>()
    for (let i = 0; i < geometry.drawRange.count / 6 * 4; i++) {
      const m = chain.getX(i), at = path.frame.at(m), height = position.getY(i) + origin.y - at.y, x = position.getX(i) + origin.x - at.x, z = position.getZ(i) + origin.z - at.z, lateral = Math.abs(x * Math.cos(at.heading) + z * Math.sin(at.heading))
      if (m < stopM - 60 || m > stopM + 10 || Math.abs(height - PLATFORM_TOP.topM) > 0.005 || Math.abs(lateral - (path.berth?.nearM ?? PLATFORM_TOP.nearM)) > 0.02) continue // 只看站台靠轨道的那条边，别的东西不在这里
      const tone = luma(color.getX(i), color.getY(i), color.getZ(i)).toFixed(3)
      found.set(tone, [...found.get(tone) ?? [], m - stopM])
    }
    exterior.dispose()
    return found
  }
  const open = tonesAt('3-shanghai-south-railway-station-to-north-jiangyang-road', '3/hongkou-football-stadium'), tones = [...open.keys()].map(Number).sort((a, b) => a - b), [dark = NaN, light = NaN] = tones
  assert.equal(tones.length, 2, `站台面有 ${tones.join()} 几种深浅`)
  assert.ok(dark < light * 0.85 && dark > light * 0.4, `${dark} / ${light}`)
})

test('街灯：灯头是亮着的那一种面，都在八米以上；灯杆不是；车灯以外的东西都没有', () => {
  const lit = corners(shapeGeometry('lamp'), 'face').filter(({ value }) => value[0] === FACE.glow)
  assert.ok(lit.length > 0 && lit.every(({ y }) => y > 8))
  for (const kind of ['container', 'crop', 'greenhouse', 'crane', 'barge', 'busStop'] as const) assert.equal(corners(shapeGeometry(kind), 'face').some(({ value }) => value[0] === FACE.glow), false, kind)
})
