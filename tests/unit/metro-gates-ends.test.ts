import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Mesh, Vector3, type BufferGeometry } from 'three'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { GATE_QUADS } from '../../src/world/exterior-halls.ts'
import { fixedOf, GATES_MOST, gateRows } from '../../src/world/station-gates.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { gateCounts } from '../../src/line/metro-gates.ts'
import { IN, network, routes } from './metro-platforms.shared.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'

/** 登记了站台门的交路，停在挪过以后的地方 */
const gated = network.routes.filter(({ line }) => gateCounts(line)).map(({ id, line }) => ({ id, line, stops: routes.route(id).info.stops }))

// 站台比列车长的两头：固定玻璃一直接到站台尽头，尽头横着一扇端头门。全网每座站的每一排门都量。

test('每一排门从站台这头到那头都接得上：除了门口，没有哪一段敞着', () => {
  let rows = 0
  const open: string[] = []
  for (const { id, stops } of gated) {
    const path = styledPath(id), { doors } = layoutTrain(shapeOf(fleetOf(id)))
    stops.forEach(({ station, m }, index) => {
      const hall = hallOf(path, index, m), { gate, fromM, toM } = hall
      if (!gate) return
      const wideM = 1.4 + 2 * gate.toleranceM
      for (const row of gateRows(path, hall, doors)) {
        rows++
        const parts = [...fixedOf(row, hall, wideM), ...row.centresM.map((at) => [at - wideM / 2, at + wideM / 2] as const)].sort((a, b) => a[0] - b[0])
        let atM = fromM
        for (const [from, to] of parts) { if (from - atM > 0.45) open.push(`${id} ${station} 离停车点 ${(atM - m).toFixed(1)} 起空着 ${(from - atM).toFixed(1)}`); assert.ok(from >= fromM && to <= toM + 0.2, `${station} 伸出站台`); atM = Math.max(atM, to) }
        if (toM - atM > 0.45) open.push(`${id} ${station} 站台前头空着 ${(toM - atM).toFixed(1)}`)
      }
    })
  }
  assert.ok(rows > 1500, `只量到 ${rows} 排`)
  assert.deepEqual(open, [])
})

test('浦江线：两头的玻璃和端头门真的摆出来了；全网最大的站也装得下', (t) => {
  let mostQuads = 0, mostPanes = 0
  const matrix = new Matrix4()
  for (const { id, line, stops } of gated) {
    const path = styledPath(id), exterior = exteriorAt(path, id)
    const frames = exterior.group.children.filter((child): child is Mesh<BufferGeometry> => child instanceof Mesh && child.name === 'gate-frames')
    const panes = exterior.group.children.find((child): child is InstancedMesh => child instanceof InstancedMesh && child.name === 'gate-panes')
    stops.forEach(({ station, m }, index) => {
      exterior.update({ frontM: m, origin: path.frame.at(m), doorProgress: 0, ...IN })
      const hall = hallOf(path, index, m)
      if (!hall.gate || !panes) return
      mostPanes = Math.max(mostPanes, panes.count)
      mostQuads = Math.max(mostQuads, ...frames.map((mesh) => (mesh.visible ? mesh.geometry.drawRange.count / 6 : 0)))
      if (line !== 'pujiang') return
      const rows = gateRows(path, hall, layoutTrain(shapeOf(fleetOf(id))).doors), ends = [hall.fromM, hall.toM].map((at) => path.frame.at(at)), here = path.frame.at(m)
      const near = Array.from({ length: panes.count }, (_, i) => { panes.getMatrixAt(i, matrix); return new Vector3().setFromMatrixPosition(matrix) })
      for (const end of ends) assert.ok(near.filter(({ x, z }) => Math.hypot(x - (end.x - here.x), z - (end.z - here.z)) < 7).length >= rows.length, `${station} 站台一头没有玻璃`)
    })
    exterior.dispose()
  }
  t.diagnostic(`门框最多 ${mostQuads} / ${GATE_QUADS} 块，玻璃最多 ${mostPanes} / ${GATES_MOST} 片`)
  assert.ok(mostQuads < GATE_QUADS * 0.95 && mostPanes < GATES_MOST)
})
