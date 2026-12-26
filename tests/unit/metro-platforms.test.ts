import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Mesh, Vector3 } from 'three'
import { doorOf, type DoorSide } from '../../src/line/metro-doors.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { EYE_BEHIND_FRONT_M } from '../../src/world/camera.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { BOARD, boardMarksOf } from '../../src/world/exterior-path.ts'
import { createExterior, createRoutePath, type Exterior, type ExteriorPath } from '../../src/world/exterior.ts'
import { berthAt, heights, IN, network, pointsOf, routes, sided, sidesIn, wantedAt, yellowOf } from './metro-platforms.shared.ts'

// 三维站台按侧画：开门的一侧才有站台、站牌、黄线和会动的门；没有资料的照旧两侧都画。
const OUT = { grown: 1, lidM: 1.05, isAlone: true } as const

// 站牌要在画布上写字，这里只看位置，画布给个空的
const context = new Proxy({}, { get: (_, name) => (name === 'measureText' ? () => ({ width: 10 }) : () => undefined), set: () => true })
Object.assign(globalThis, { document: { createElement: () => ({ width: 0, height: 0, getContext: () => context }) } })

const text = { title: '站', toward: '往', note: '示意' }
function show(path: ExteriorPath, id: string, m: number, moment: Partial<Parameters<Exterior['update']>[0]> = OUT) {
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms(), boards: path.stopsM.map(() => text) }), origin = path.frame.at(m)
  exterior.update({ frontM: m, doorProgress: 0, origin, ...OUT, ...moment })
  const board = exterior.group.children.at(-1)
  assert.ok(board instanceof Mesh)
  return { exterior, way: pointsOf(exterior.way, path, m), boards: pointsOf(board as Mesh, path, m).filter(({ height }) => height > 1) }
}

const CASES = [
  ['4-inner', '4/baoshan-road'], ['4-outer', '4/baoshan-road'], ['17-hongqiao-railway-station-to-xicen', '17/xicen'], ['6-oriental-sports-center-to-gangcheng-road', '6/gangcheng-road'],
  ['1-xinzhuang-to-fujin-road', '1/xujiahui'], ['16-longyang-road-to-dishui-lake', '16/longyang-road'], ['pujiang-shendu-highway-to-huizhen-road', 'pujiang/huizhen-road'],
] as const

test('地下、高架、长车、短车：黄线、站牌只在开门的一侧；未知和两侧都开的两边都有', () => {
  for (const [id, station] of CASES) {
    const { m } = routes.route(id).stop(station), wanted = wantedAt(id, station)
    for (const moment of [OUT, IN]) {
      const { exterior, way, boards } = show(sided(id), id, m, moment)
      assert.equal(sidesIn(yellowOf(way)), wanted, `${id} ${station} 黄线`)
      assert.equal(sidesIn(boards), wanted, `${id} ${station} 站牌`)
      exterior.dispose()
    }
  }
})

test('地下没有站台的一侧是一面墙，挨着隧道边，墙后面看不到空站厅', () => {
  const id = '1-xinzhuang-to-fujin-road', stop = routes.route(id).info.stops.find(({ station, m }) => doorOf(id, station).side === 'left' && routes.route(id).poseAt(m).structure === 'underground') ?? assert.fail()
  const { exterior, way } = show(sided(id), id, stop.m, IN), wall = way.filter(({ lateral }) => lateral > 2.6 && lateral < 3).map(({ height }) => height)
  assert.ok(Math.max(...wall) > 4.5 && Math.min(...wall) < 0, '右边没有封墙')
  exterior.dispose()
})

test('会动的只有开门那一侧；关着的一侧一点不动；没有指明时两侧一起动', () => {
  const id = '4-inner', { m } = routes.route(id).stop('4/baoshan-road'), path = sided(id), { exterior } = show(path, id, m), origin = path.frame.at(m), at = new Vector3(), matrix = new Matrix4()
  const doorsOf = (name: string): InstancedMesh => { const mesh = exterior.group.children.find((child) => child.name === name); assert.ok(mesh instanceof InstancedMesh, name); return mesh }
  const spotsOf = (name: string): Vector3[] => { const mesh = doorsOf(name); return Array.from({ length: mesh.count }, (_, i) => { mesh.getMatrixAt(i, matrix); return new Vector3().setFromMatrixPosition(matrix) }) }
  const move = (doorSide: DoorSide | null, doorProgress = 1) => { exterior.update({ frontM: m, doorProgress, doorSide, origin, ...OUT }); return [spotsOf('doors'), spotsOf('doors-right')] as const }
  const shut = move('right', 0), slidM = (now: readonly Vector3[], then: readonly Vector3[]) => now.map((spot, i) => spot.distanceTo(then[i] ?? at))
  assert.equal(shut[0].length, shut[1].length)
  for (const [side, left, right] of [['left', true, false], ['right', false, true], ['both', true, true], [null, true, true]] as const) for (const [i, isMoving] of [left, right].entries()) {
    const slid = slidM(move(side)[i] ?? [], shut[i] ?? [])
    assert.ok(slid.every((byM) => (isMoving ? byM > 0.5 : byM < 1e-6)), `${side} ${i}`)
  }
  const [first] = spotsOf('doors-right')
  assert.ok(first && first.x * Math.cos(origin.heading) + first.z * Math.sin(origin.heading) > 1.4, '右侧的门没有装在右边')
  exterior.dispose()
})

test('全网漫游不给侧：站台照旧两侧都有，也没有多出来的门', () => {
  const id = '4-inner', { m } = routes.route(id).stop('4/baoshan-road'), plain = createRoutePath(routes.route(id), heights.along(id), berthAt(id)), { exterior, way, boards } = show(plain, id, m)
  assert.equal(exterior.group.children.some(({ name }) => name === 'doors-right'), false)
  assert.deepEqual([sidesIn(yellowOf(way)), sidesIn(boards)], ['left,right', 'left,right'])
  exterior.dispose()
})

test('停稳时坐在车头看前面那块站牌，最短的车也看得全：最外边离正前方不超过 30 度，再偏就被左边的窗柱挡住', () => {
  for (const { id, line } of network.routes) {
    if (!network.lines.some((own) => own.id === line)) continue // 磁浮只有资料
    const ahead = Math.max(...boardMarksOf(sided(id))), outerM = BOARD.lateral + BOARD.halfM
    const awayDeg = Math.atan2(outerM, ahead + EYE_BEHIND_FRONT_M) * 180 / Math.PI
    assert.ok(awayDeg <= 30, `${id} 的站牌最外边偏了 ${awayDeg.toFixed(1)} 度`)
  }
})
