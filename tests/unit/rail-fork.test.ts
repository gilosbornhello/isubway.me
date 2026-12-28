import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { createExterior, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { overheadOf } from '../../src/world/power-draw.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { createBesides } from '../../src/world/rail-beside.ts'
import { forkFrame, forksOf, joinOf } from '../../src/world/rail-fork.ts'
import { SPAN_M } from '../../src/world/rail-wire.ts'
import { berthAt, heights, IN, network, routes } from './metro-platforms.shared.ts'

function pathOf(id: string): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite), supply = supplyOf(route.info.line), path = withMate(createRoutePath(route, heights.along(id), berthAt(id)), route, other, heights.along(other.id))
  const besides = createBesides(path, besideTracks(network, id), (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
  return { ...path, ...(besides && { besides }), ...(supply && { supply }) }
}
const ENDS = ['7-meilan-lake-to-huamu-road', '7-huamu-road-to-meilan-lake', '3-north-jiangyang-road-to-shanghai-south-railway-station', '3-shanghai-south-railway-station-to-north-jiangyang-road']

test('折返站的岔口：对向的钢轨画到和本线合上，接触网并到本线的线上，都不断在半路', () => {
  for (const id of ENDS) {
    const { frame, mate, besides, ...path } = pathOf(id)
    assert.ok(mate && besides, id)
    const forks = forksOf(frame, mate, besides, SPAN_M), [fork] = forks
    assert.ok(fork && forks.length === 1, `${id} ${forks.length}`)
    const own = frame.at(fork.meetM), met = forkFrame(mate.frame, fork).at(fork.meetM), start = mate.frame.at(fork.edgeM), low = forkFrame(mate.frame, fork).at(fork.edgeM)
    assert.ok(Math.hypot(own.x - met.x, own.z - met.z) < 0.06, id)
    assert.deepEqual([low.x, low.y, low.z], [start.x, start.y, start.z], id)
    const line = overheadOf({ ...path, frame }), joined = overheadOf({ ...path, frame: mate.frame, wireOn: joinOf(forks, frame, mate, line.wireAt) }), [x, y, z] = line.wireAt(fork.wireM), [jx, jy, jz] = joined.wireAt(fork.wireM)
    assert.ok(Math.hypot(x - jx, y - jy, z - jz) < 1e-6 && Math.abs(fork.wireM - fork.edgeM) <= 3 * SPAN_M, `${id} 接触网`)
  }
})
test('没有这种岔口的站一处也不加', () => {
  for (const id of ['16-longyang-road-to-dishui-lake', '16-dishui-lake-to-longyang-road']) { const { frame, mate, besides } = pathOf(id); assert.ok(mate && besides); assert.equal(forksOf(frame, mate, besides, SPAN_M).length, 0) }
})
test('侧线两头接到旁边的正线上：美兰湖、江杨北路靠区间的一头差不到 5 厘米', () => {
  for (const id of ENDS) {
    const { frame, mate, besides } = pathOf(id), [side] = besides?.list ?? []
    assert.ok(side && mate)
    const apart = (m: number): number => Math.min(Math.abs(side.offsetAt(m) ?? Infinity), Math.abs((side.offsetAt(m) ?? Infinity) - (mate.offsetAt(m) ?? -Infinity)))
    assert.ok(Math.min(apart(side.fromM), apart(side.toM)) < 0.05, `${id} ${apart(side.fromM)} ${apart(side.toM)}`)
    assert.ok(frame.fromM <= side.fromM + 1)
  }
})
test('侧线的接触网照离车头多远画粗细，不会粗到几十公里', () => {
  for (const [id, m] of [[ENDS[0], 200], [ENDS[2], 150], ['16-longyang-road-to-dishui-lake', 38600]] as const) {
    if (!id) continue
    const path = pathOf(id), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() })
    exterior.update({ frontM: m, doorProgress: 0, origin: path.frame.at(m), ...IN })
    const { drawRange, attributes: { position }, index } = exterior.way.geometry
    assert.ok(position)
    let most = 0
    for (let i = 0; i < drawRange.count; i++) { const k = index ? index.getX(i) : i; most = Math.max(most, Math.abs(position.getX(k)), Math.abs(position.getY(k)), Math.abs(position.getZ(k))) }
    assert.ok(most < 2000, `${id} ${most}`)
    exterior.dispose()
  }
})
