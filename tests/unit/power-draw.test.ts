import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Mesh, Vector3, type BufferGeometry } from 'three'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { powerOf } from '../../src/line/metro-power.ts'
import type { MetroRoute, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { BEAM_RAIL, contactHeightAt, CONTACT, drawSupply, platformAt, THIRD_RAIL, thirdRailSpans } from '../../src/world/power-draw.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { pantographCars } from '../../src/world/power-train.ts'
import { hallsIn } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { styledPath } from './station-layout.shared.ts'
import { readRise } from '../../tools/city-rise.ts'

// 19 条线各自的供电画法与资料一致：接触网线有线有弓，第三轨线有轨有靴，浦江线的供电轨在导向梁里，互不混用。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))
const isUnder = (id: string, m: number) => heights.along(id)(m) < -6
type Side = 'left' | 'right' | 'both' | null
function pathOf({ id, line, stops }: MetroRoute, side?: (i: number) => Side): ExteriorPath {
  const supply = supplyOf(line)
  return { ...createRoutePath(routes.route(id), heights.along(id), berthOf(shapeOf(fleetOf(id))), side && stops.map((_, i) => ({ side: side(i) }))), ...(supply && { supply }) }
}

interface Point { readonly aheadM: number; readonly lateral: number; readonly height: number }
/** 车头停在 m，画出来的点都换到「往前、往右、离轨面」。只看车头前后不远，弯道才不影响 */
function seen(route: MetroRoute, path: ExteriorPath, m: number) {
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(route.id)), uniforms: createCityUniforms() }), origin = path.frame.at(m), sin = Math.sin(origin.heading), cos = Math.cos(origin.heading)
  exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true })
  const at = new Vector3(), matrix = new Matrix4(), way: Point[] = [], train: Point[] = [], bows: Vector3[] = []
  const toPoint = ({ x, y, z }: Vector3): Point => ({ aheadM: x * sin - z * cos, lateral: x * cos + z * sin, height: y })
  for (const mesh of exterior.group.children) {
    if (!(mesh instanceof Mesh)) continue
    const { geometry } = mesh as Mesh<BufferGeometry>, position = geometry.getAttribute('position'), count = geometry.drawRange.count / 6 * 4
    if (mesh === exterior.way) for (let i = 0; i < count; i++) way.push(toPoint(at.fromBufferAttribute(position, i)))
    else if (mesh instanceof InstancedMesh) for (let k = 0; k < mesh.count; k++) {
      mesh.getMatrixAt(k, matrix)
      if (mesh.name === 'pantographs') bows.push(new Vector3(0, 1, 0).applyMatrix4(matrix))
      else if (k === 0) for (let i = 0; i < count; i++) train.push({ aheadM: -position.getZ(i), lateral: position.getX(i), height: position.getY(i) }) // 量车身自己的坐标，弯道不影响
    }
  }
  exterior.dispose()
  const near = way.filter(({ aheadM }) => Math.abs(aheadM) < 25)
  // 弯道和坡道上按当地的轨道中线、轨面来量
  const own = near.map(({ aheadM, lateral, height }) => {
    const local = path.frame.at(m + aheadM), alongX = local.x - origin.x, alongZ = local.z - origin.z
    return { aheadM, lateral: lateral - (alongX * cos + alongZ * sin), height: height + origin.y - local.y }
  })
  return {
    bows, origin,
    wires: own.filter(({ aheadM, lateral, height }) => Math.abs(lateral) < 0.35 && Math.abs(aheadM) < 14 && Math.abs(height - contactHeightAt(path, m + aheadM)) < 0.03),
    rails: own.filter(({ lateral, height }) => Math.abs(Math.abs(lateral) - THIRD_RAIL.lateralM) < 0.045 && Math.abs(height - THIRD_RAIL.contactM) < 0.003),
    feeders: own.filter(({ lateral, height }) => Math.abs(Math.abs(lateral) - BEAM_RAIL.beamHalfM - 0.009) < 0.002 && Math.abs(height) < 0.04 && Math.abs(height) > 0.005),
    shoes: train.filter(({ lateral, height }) => Math.abs(Math.abs(lateral) - THIRD_RAIL.lateralM - 0.05) < 0.002 && height < THIRD_RAIL.contactM && height > 0.1),
  }
}
/** 两站正中，地上、地下各挑一处 */
function spotsOf(route: MetroRoute): number[] {
  const middles = route.stops.slice(1).map(({ m }, i) => (m + (route.stops[i]?.m ?? 0)) / 2), open = middles.find((m) => heights.along(route.id)(m) > 4), under = middles.find((m) => isUnder(route.id, m))
  return [open, under].filter((m) => m !== undefined)
}

test('19 条线、每个方向，地上地下都照资料画：线、弓、轨、靴只有该有的', () => {
  const kinds: Record<string, string> = {}
  for (const route of network.routes.filter(({ line }) => network.lines.some(({ id }) => id === line))) {
    const said = powerOf(route.line) ?? assert.fail(route.line), kind = said.value ?? said.claims?.[0]?.value, path = pathOf(route)
    assert.equal(path.supply, kind)
    kinds[route.line] = kind ?? ''
    for (const m of spotsOf(route)) {
      const { wires, rails, feeders, shoes, bows, origin } = seen(route, path, m), name = `${route.id} ${Math.round(m)}`
      assert.deepEqual({ wires: wires.length > 0, bows: bows.length > 0, rails: rails.length > 0, shoes: shoes.length > 0, feeders: feeders.length > 0 },
        { wires: kind === 'catenary', bows: kind === 'catenary', rails: kind === 'third-rail', shoes: kind === 'third-rail', feeders: kind === 'guide-rail' }, name)
      // 弓头顶着线：离所在处的轨面和接触线一样高。坡上车身是直的，差一点
      const { cars } = layoutTrain(shapeOf(fleetOf(route.id)))
      pantographCars(cars.length).forEach((index, i) => {
        const car = cars[index], bow = bows[i]
        if (!car || !bow) return
        const carM = m - (car.frontM + car.rearM) / 2, gapM = bow.y + origin.y - path.frame.at(carM).y - contactHeightAt(path, carM)
        assert.ok(Math.abs(gapM) < 0.06, `${name} 弓头离线 ${gapM}`)
      })
    }
  }
  assert.equal(Object.keys(kinds).length, 19)
  const by = (kind: string) => Object.keys(kinds).filter((line) => kinds[line] === kind).sort()
  assert.deepEqual([by('third-rail'), by('guide-rail'), by('catenary').length], [['16', '17'], ['pujiang'], 16])
})

test('18 号线写接触网，画面也画接触网；没有的线不画', () => {
  assert.equal(powerOf('18')?.value, 'catenary')
  assert.equal(supplyOf('18'), 'catenary')
  assert.equal(supplyOf('没有这条线'), null)
})

test('第三轨在站台对侧，换边的地方断开，不在站台上断', () => {
  const route = network.routes.find(({ line }) => line === '16') ?? assert.fail(), sides: Side[] = ['left', 'left', 'right', 'both', null], path = pathOf(route, (i) => sides[i % 5] ?? null), spans = thirdRailSpans(path)
  route.stops.forEach(({ m }, i) => {
    const own = spans.filter((span) => m > span.fromM && m < span.toM)
    assert.deepEqual(own.map(({ side }) => side), [sides[i % 5] === 'left' ? 1 : -1], `第 ${i} 站`)
  })
  spans.slice(1).forEach((span, i) => {
    const before = spans[i] ?? assert.fail()
    assert.ok(Math.abs(span.fromM - before.toM - THIRD_RAIL.gapM) < 1e-6 && span.side !== before.side)
    assert.equal(platformAt(path, (span.fromM + before.toM) / 2), null)
  })
  assert.deepEqual(thirdRailSpans(pathOf(route, () => 'left')).length, 1)
})

test('接触线露天高、洞里低，中间平着过渡，始终高过车顶；弓都在车上', () => {
  for (const route of network.routes.filter(({ line }) => supplyOf(line) === 'catenary')) {
    const path = pathOf(route)
    let last = contactHeightAt(path, 0)
    for (let m = 0; m < routes.route(route.id).lengthM; m += 10) {
      const now = contactHeightAt(path, m)
      assert.ok(now >= CONTACT.underM - 1e-9 && now <= CONTACT.openM + 1e-9 && now > fleetOf(route.id).heightM + 0.1 && Math.abs(now - last) < 0.12, `${route.id} ${m} ${last}→${now}`)
      last = now
    }
    const { cars } = fleetOf(route.id)
    assert.ok(pantographCars(cars).length >= 2 && pantographCars(cars).every((i) => i > 0 && i < cars - 1))
  }
})

test('支柱不立在站台上；三站任务那条路没有供电资料，什么都不多画', () => {
  const route = network.routes.find(({ line }) => line === '3') ?? assert.fail(), stop = route.stops[9] ?? assert.fail(), tallAt = (side: Side) => {
    const path = pathOf(route, () => side), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(route.id)), uniforms: createCityUniforms() }), origin = path.frame.at(stop.m), at = exterior.way.geometry.getAttribute('position')
    exterior.update({ frontM: stop.m, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true })
    const sin = Math.sin(origin.heading), cos = Math.cos(origin.heading), out: number[] = []
    for (let i = 0; i < exterior.way.geometry.drawRange.count / 6 * 4; i++) if (at.getY(i) > 6 && at.getY(i) < 6.3 && Math.abs(at.getX(i) * sin - at.getZ(i) * cos) < 15) out.push(at.getX(i) * cos + at.getZ(i) * sin)
    exterior.dispose()
    return out
  }
  assert.ok(tallAt('left').length > 0 && tallAt('left').every((x) => x > 3.5))
  assert.equal(tallAt('right').length, 0)
  const { supply: _supply, ...bare } = pathOf(route), plain = seen(route, bare, stop.m)
  assert.deepEqual([plain.wires.length, plain.bows.length, plain.rails.length, plain.shoes.length], [0, 0, 0, 0])
})

test('全网驾驶室里看得最远时，近景网格仍装得下', (t) => {
  let most = 0
  for (const route of network.routes.filter(({ line }) => supplyOf(line) !== null)) {
    const path = pathOf(route, (i) => (i % 2 ? 'left' : 'right')), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(route.id)), uniforms: createCityUniforms() })
    for (const [i, { m }] of route.stops.entries()) if (i % 5 === 0) {
      exterior.update({ frontM: m - 200, doorProgress: 0, origin: path.frame.at(m), grown: 0, lidM: 6.2, isAlone: true, isCab: true })
      most = Math.max(most, exterior.way.geometry.drawRange.count / 6)
    }
    exterior.dispose()
  }
  t.diagnostic(`最多 ${most} / ${WAY_QUADS}`)
  assert.ok(most < WAY_QUADS * 0.85, `最多 ${most}`)
})

test('支柱、吊架和第三轨支架前后两头都有面，正面看不是空心的', () => {
  for (const [line, zone] of [['3', 'bridge'], ['3', 'cut'], ['16', 'bridge']] as const) {
    const route = network.routes.find((own) => own.line === line) ?? assert.fail(), path = pathOf(route), m = ((route.stops[1]?.m ?? 0) + (route.stops[2]?.m ?? 0)) / 2
    let ahead = 0, back = 0
    drawSupply(({ m: atM = m, normal: [x, , z] }) => {
      const { heading } = path.frame.at(atM), along = x * Math.sin(heading) - z * Math.cos(heading)
      if (along > 0.99) ahead += 1
      if (along < -0.99) back += 1
    }, path, { part: { fromM: m - 40, toM: m + 40 }, zone, lidM: 6.2 })
    assert.ok(ahead > 0 && ahead === back, `${line} ${zone} ${ahead} ${back}`)
  }
})

test('开左门的侧式站，对向轨道画在右边，支柱不立在那条轨道当中', () => {
  const hit = new Set<string>()
  let count = 0
  for (const { id, stops } of network.routes.filter(({ line }) => supplyOf(line) === 'catenary' && network.lines.some((own) => own.id === line))) {
    const path: ExteriorPath = { ...styledPath(id), supply: 'catenary' }
    for (const { station, m } of stops) for (const { fromM, toM, trackM } of hallsIn(path, { fromM: m - 1, toM: m + 1 })) {
      if (trackM === null || trackM < 0 || trackM > 6) continue
      count += 1
      drawSupply(({ m: atM = m, at: [x, , z] }) => {
        const own = path.frame.at(atM), lateral = (x - own.x) * Math.cos(own.heading) + (z - own.z) * Math.sin(own.heading)
        if (Math.abs(lateral - trackM) < 1.5) hit.add(`${id} ${station}`)
      }, path, { part: { fromM, toM }, zone: 'bridge', lidM: 6.2 })
    }
  }
  assert.ok(count > 0)
  assert.deepEqual([...hit], [])
})
