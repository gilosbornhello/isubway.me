import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Vector3 } from 'three'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { Exterior, ExteriorMoment, ExteriorPath } from '../../src/world/exterior.ts'
import { PEOPLE_MOST } from '../../src/world/exterior-crowd.ts'
import { metroPeopleAt, planMetroCrowd, type MetroVisit } from '../../src/world/metro-crowd.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { IN, routes, sided } from './metro-platforms.shared.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'

// 画出来的乘客：和规则算的一个不差，跟着时刻走；揭开顶、拉远以后收起来；没有造型的画面里没有人。

const NORTH = '1-xinzhuang-to-fujin-road', STATION = '1/xujiahui', HIGH = '3-shanghai-south-railway-station-to-north-jiangyang-road'
const bodies = (exterior: Exterior): InstancedMesh[] => exterior.group.children.filter((child): child is InstancedMesh => child instanceof InstancedMesh && child.name.startsWith('people-'))
interface Placed { readonly aheadM: number; readonly lateral: number; readonly height: number; readonly tallM: number }
/** 画面里的人，换到离停车点往前、往右多远。只取停车点前后的直线距离以内 */
function placed(exterior: Exterior, { frame }: ExteriorPath, stopM: number): Placed[] {
  const matrix = new Matrix4(), at = new Vector3(), origin = frame.at(stopM)
  return bodies(exterior).flatMap((mesh) => (mesh.visible ? Array.from({ length: mesh.count }, (_, i) => {
    mesh.getMatrixAt(i, matrix)
    at.setFromMatrixPosition(matrix)
    const x = at.x + origin.x, z = at.z + origin.z
    let best = { aheadM: 0, lateral: 0, away: Infinity }
    for (let m = -190; m <= 20; m += 0.5) {
      const s = frame.at(stopM + m), along = (x - s.x) * Math.sin(s.heading) - (z - s.z) * Math.cos(s.heading)
      if (Math.abs(along) < best.away) best = { aheadM: m + along, lateral: (x - s.x) * Math.cos(s.heading) + (z - s.z) * Math.sin(s.heading), away: Math.abs(along) }
    }
    return { aheadM: best.aheadM, lateral: best.lateral, height: at.y + origin.y - frame.at(stopM + best.aheadM).y, tallM: matrix.getMaxScaleOnAxis() }
  }) : []))
}
function sceneOf(id: string, station: string) {
  const path = styledPath(id), { m, index } = routes.route(id).stop(station), exterior = exteriorAt(path, id), shape = shapeOf(fleetOf(id)), hall = hallOf(path, index, m)
  const show = (own: Partial<ExteriorMoment> = {}) => { exterior.update({ frontM: m, origin: path.frame.at(m), doorProgress: 0, timeS: 0, visits: [], ...IN, ...own }); return placed(exterior, path, m) }
  return { path, m, exterior, show, hall, crowd: planMetroCrowd({ hall, doors: layoutTrain(shape).doors, halfM: shape.widthM / 2, isTerminus: false }) }
}
const visit = (frontM: number, side: MetroVisit['side']): MetroVisit => ({ frontM, side, alignS: 100, openS: 102.5, closeS: null })

test('画的就是规则算的那些人，每个都在自己的位置上；时刻一走就跟着动', () => {
  for (const [id, station, side] of [[NORTH, STATION, 'left'], [HIGH, '3/chifeng-road', 'right']] as const) {
    const { m, exterior, show, crowd } = sceneOf(id, station)
    for (const [timeS, visits] of [[0, []], [105, [visit(m, side)]], [110.5, [visit(m, side)]]] as const) {
      const drawn = show({ timeS, visits, doorProgress: 1, doorSide: side }), due = metroPeopleAt(crowd, visits[0] ?? null, timeS)
      assert.equal(drawn.length, due.length, `${station} ${timeS}`)
      for (const person of due) assert.ok(drawn.some((own) => Math.hypot(own.aheadM - (person.m - m), own.lateral - person.lateral) < 0.05 && Math.abs(own.height - person.height) < 0.02 && Math.abs(own.tallM - person.size) < 1e-3), `${station} ${timeS} ${person.id} 没画对`)
    }
    exterior.dispose()
  }
})

test('地下揭开顶以后，剖口外面的土里没有人；露天不受影响；拉远就不画', () => {
  const under = sceneOf(NORTH, STATION), open = sceneOf(HIGH, '3/chifeng-road'), lid = { lidM: 1.05 }
  assert.ok(under.show().some(({ lateral }) => Math.abs(lateral) > 6))
  const cut = under.show(lid)
  assert.ok(cut.length > 8 && cut.every(({ lateral }) => Math.abs(lateral) < 5.7))
  assert.equal(open.show(lid).length, open.show().length)
  assert.equal(open.show({ awayM: 2000 }).length, 0)
  assert.ok(open.show({ awayM: 130 }).length > 8)
  under.exterior.dispose()
  open.exterior.dispose()
})

test('右侧门洞是贴在车皮上的亮面：门里的人贴着它外面画，不被切开；左侧是真门洞，不用贴；走远的人也不贴', () => {
  /** 贴着的人：离亮面多远（负的在车里），那个面离当地轨道中线多远 */
  const pressed = (id: string, station: string, side: MetroVisit['side'], timeS: number) => {
    const { path, m, exterior, show } = sceneOf(id, station), matrix = new Matrix4(), at = new Vector3(), origin = path.frame.at(m)
    show({ timeS, visits: [visit(m, side)], doorProgress: 1, doorSide: side, grown: 1 })
    const out = bodies(exterior).flatMap((mesh) => Array.from({ length: mesh.count }, (_, i) => {
      const wall = mesh.geometry.getAttribute('wall'), [nx, nz, d] = [wall.getX(i), wall.getY(i), wall.getZ(i)]
      mesh.getMatrixAt(i, matrix)
      at.setFromMatrixPosition(matrix)
      return { nx, nz, d, inM: at.x * nx + at.z * nz - d, x: at.x + origin.x, z: at.z + origin.z }
    })).filter(({ d }) => d > -1e5)
    exterior.dispose()
    return out
  }
  const right = pressed(HIGH, '3/chifeng-road', 'right', 102.6)
  assert.ok(right.length >= 3, `只有 ${right.length} 人`)
  for (const { nx, nz, inM } of right) {
    assert.ok(Math.abs(Math.hypot(nx, nz) - 1) < 1e-4)
    assert.ok(inM < 0.45 && inM > -1.7, `离门 ${inM}`)
  }
  assert.ok(right.some(({ inM }) => inM < -0.4))
  assert.deepEqual(pressed(NORTH, STATION, 'left', 102.6), [])
})

test('没有造型就没有人，牌子仍在最后；一人不到一千个三角形，两座站也装得下；拆掉都释放', () => {
  const plain = exteriorAt(sided(NORTH), NORTH)
  assert.deepEqual(bodies(plain), [])
  plain.dispose()
  const { exterior, show } = sceneOf(NORTH, STATION), drawn = bodies(exterior)
  show()
  assert.equal(drawn.length, 3)
  for (const mesh of drawn) {
    assert.ok((mesh.geometry.index?.count ?? Infinity) / 3 < 1000)
    assert.ok(mesh.count * 2 < PEOPLE_MOST)
  }
  let freed = 0
  for (const mesh of drawn) mesh.geometry.addEventListener('dispose', () => { freed++ })
  exterior.dispose()
  assert.equal(freed, 3)
})
