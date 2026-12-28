import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withAdded } from '../../src/line/added-lines.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { TROUGH, withMate } from '../../src/world/exterior-path.ts'
import { tubeOutline } from '../../src/world/exterior-way.ts'
import { clearOf } from '../../src/world/rail-clear.ts'
import { boxHollow, ringHollow, wideOutline } from '../../src/world/rail-wide.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, routes, WEST } from './airport.shared.ts'

// 大洞和别的洞形相接处的墙：全线每一处都从驾驶室里看过去，照真画出来的面量，不许漏天。

const rise = readRise('shanghai'), heights = createTrackHeights(open, rise && withAdded(rise)), RADIUS_M = 6.25, BOX_WALL_M = TROUGH.wallM, CLEAR = clearOf(createRoutePath(routes.route(EAST), heights.along(EAST), berthOf(shapeOf(fleetOf(EAST))))), BOX_TOP_M = CLEAR.roofM
type Dot = readonly [x: number, h: number]
const isIn = ([x, h]: Dot, [a, b, c]: readonly [Dot, Dot, Dot]): boolean => { const turn = (p: Dot, q: Dot) => (q[0] - p[0]) * (h - p[1]) - (q[1] - p[1]) * (x - p[0]), all = [turn(a, b), turn(b, c), turn(c, a)]; return all.every((t) => t >= -1e-4) || all.every((t) => t <= 1e-4) }

for (const id of [EAST, WEST]) test(`${id === EAST ? '去浦东' : '去虹桥'}：全线每一处换洞形的墙都封严`, (t) => {
  const route = routes.route(id), other = routes.route(route.info.opposite), path = withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id))
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), boreAt = (m: number) => path.mate?.boreAt(m)
  const at: { m: number; way: -1 | 1 }[] = []
  // 顺着开只看得见前面的墙：大洞在这边、别的洞形在那边
  for (let m = 40; m < route.lengthM - 40; m += 1) if (boreAt(m) === 'wide' && boreAt(m + 1) !== 'wide') at.push({ m, way: 1 })
  const spots = [...at.map(({ m }) => m), ...route.info.stops.map((stop) => stop.m - 300).filter((m) => m > 0 && boreAt(m) === 'wide')]
  let heads = 0, dots = 0
  for (const spot of spots) {
    const frontM = Math.max(5, spot - 12), origin = path.frame.at(frontM)
    exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true, isCab: true })
    const { geometry } = exterior.way, position = geometry.getAttribute('position'), index = geometry.index ?? assert.fail('没有次序')
    // 立着、正对来车的三角形按里程归堆
    const planes = new Map<number, (readonly [Dot, Dot, Dot])[]>()
    for (let i = 0; i + 2 < geometry.drawRange.count; i += 3) {
      const ks = [0, 1, 2].map((n) => index.getX(i + n)), m0 = Math.hypot(position.getX(ks[0] ?? 0), position.getZ(ks[0] ?? 0))
      if (m0 > 330) continue
      const near = Math.round(frontM + m0)
      for (let m = near - 3; m <= near + 3; m++) {
        if (m <= frontM || boreAt(m - 0.5) !== 'wide' || boreAt(m + 0.5) === 'wide') continue
        for (let by = -1; by <= 1; by += 0.25) {
          const own = path.frame.at(m + by), s = Math.sin(own.heading), c = Math.cos(own.heading), spotsAt = ks.map((k) => { const dx = position.getX(k) + origin.x - own.x, dz = position.getZ(k) + origin.z - own.z; return [dx * c + dz * s, position.getY(k) + origin.y - own.y, dx * s - dz * c] as const })
          const [a, b, d] = spotsAt
          if (!a || !b || !d || spotsAt.some(([, , along]) => Math.abs(along) > 0.005)) continue
          const list = planes.get(m + by) ?? []; list.push([[a[0], a[1]], [b[0], b[1]], [d[0], d[1]]]); planes.set(m + by, list)
        }
      }
    }
    for (const [m, faces] of planes) {
      const offM = path.mate?.offsetAt(m - 0.1) ?? 0, side = offM < 0 ? -1 : 1, own = ringHollow(wideOutline(side, RADIUS_M, Infinity))
      // 那边是圆洞还是方箱，开口就照哪个。方箱两股共用，一直开到对向那边
      const thereM = path.mate?.offsetAt(m + 0.5) ?? 0, tube = ringHollow(tubeOutline(Infinity, CLEAR)), hole = boreAt(m + 0.5) === 'box' ? boxHollow(-BOX_WALL_M - Math.max(0, -thereM), BOX_WALL_M + Math.max(0, thereM), -5, BOX_TOP_M) : tube
      heads++
      for (let x = -3.4; x < 3.4; x += 0.05) {
        const span = own.at(x), open = hole.at(x)
        if (!span) continue
        for (let h = span[0] + 0.01; h < span[1] - 0.01; h += 0.05) {
          if (open && h > open[0] - 0.005 && h < open[1] + 0.005) continue
          dots++
          assert.ok(faces.some((face) => isIn([x, h], face)), `${m} m 处离中线 ${x.toFixed(2)}、轨面上 ${h.toFixed(2)} 漏空，隔 ${offM.toFixed(2)}，面 ${faces.length}`)
        }
      }
    }
  }
  exterior.dispose()
  t.diagnostic(`换洞形 ${at.map(({ m }) => m).join('、')}；量了 ${heads} 面墙、${dots} 点`)
  assert.ok(heads >= at.length && at.length > 0, `${heads} / ${at.length}`)
})

test('从方箱往大洞里看，对向那股的洞口敞着，往里有洞壁，不是一块黑', () => {
  const route = routes.route(EAST), other = routes.route(route.info.opposite), path = withMate(createRoutePath(route, heights.along(EAST), berthOf(shapeOf(fleetOf(EAST)))), route, other, heights.along(other.id))
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(EAST)), uniforms: createCityUniforms() }), boreAt = (m: number) => path.mate?.boreAt(m)
  let mouthM = 0
  for (let m = 40; m < route.lengthM && mouthM === 0; m++) if (boreAt(m) === 'box' && boreAt(m + 1) === 'wide') mouthM = m + 1
  const frontM = mouthM - 22, origin = path.frame.at(frontM)
  exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true, isCab: true })
  const { geometry } = exterior.way, position = geometry.getAttribute('position'), index = geometry.index ?? assert.fail('没有次序'), offM = path.mate?.offsetAt(mouthM) ?? 0
  const own = path.frame.at(mouthM), s = Math.sin(own.heading), c = Math.cos(own.heading), faces: (readonly [Dot, Dot, Dot])[] = []
  let deep = 0
  for (let i = 0; i + 2 < geometry.drawRange.count; i += 3) {
    const at = [0, 1, 2].map((n) => { const k = index.getX(i + n), dx = position.getX(k) + origin.x - own.x, dz = position.getZ(k) + origin.z - own.z; return [dx * c + dz * s, position.getY(k) + origin.y - own.y, dx * s - dz * c] as const }), [a, b, d] = at
    if (!a || !b || !d) continue
    if (at.every(([, , along]) => Math.abs(along) < 0.5)) faces.push([[a[0], a[1]], [b[0], b[1]], [d[0], d[1]]])
    // 对向那一侧的洞壁：洞口往里 5 到 40 米、离对向中线 2 到 4 米
    if (at.every(([x, h, along]) => Math.abs(along) > 5 && Math.abs(along) < 40 && Math.abs(x - offM) > 2 && Math.abs(x - offM) < 4 && h > 0.5)) deep++
  }
  exterior.dispose()
  // 正对来车、挡在对向车身位置上的面一块也没有
  for (let x = offM - 1.2; x < offM + 1.2; x += 0.1) for (let h = 0.6; h < 3.6; h += 0.1) assert.ok(!faces.some((face) => isIn([x, h], face)), `离本线 ${x.toFixed(1)}、高 ${h.toFixed(1)} 挡着`)
  assert.ok(mouthM > 5900 && deep > 20, `${mouthM} ${deep}`)
})
