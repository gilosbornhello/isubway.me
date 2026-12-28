import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { BufferGeometry, Mesh } from 'three'
import { nearIdOf, unpackMoves, type PierPack } from '../../src/line/pier-plan.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior } from '../../src/world/exterior.ts'
import { network, routes } from './metro-platforms.shared.ts'
import { matedPath } from './rail-mate.shared.ts'

// 罗山路：16 号线的站画在 11 号线的站正上方。上面那座的桥、墩、站台、站厅、楼梯，一样都不能伸进下面的车和接触网。
const pack = JSON.parse(readFileSync(new URL('../../data/shanghai/piers.json', import.meta.url), 'utf8')) as PierPack
const NAME = '/luoshan-road', idsOf = (line: string) => network.routes.filter((own) => own.line === line && own.stops.some(({ station }) => station.endsWith(NAME))).map(({ id }) => id)
/** 11 号线车体到中线 1.6 m；接触网、承力索在中线两边 0.4 m，最高 5.8 m */
const isInside = (acrossM: number, highM: number): boolean => (Math.abs(acrossM) < 1.6 && highM > 0.4 && highM < 3.8) || (Math.abs(acrossM) < 0.4 && highM > 0.4 && highM < 5.85)

test('罗山路 16 号线的整座站，不伸进 11 号线的车和接触网', (t) => {
  const under = idsOf('11').flatMap((id) => { const route = routes.route(id), path = matedPath(id), stopM = route.info.stops.find(({ station }) => station.endsWith(NAME))?.m ?? assert.fail(id); return Array.from({ length: 141 }, (_, i) => path.frame.at(stopM - 140 + i * 2)) })
  let count = 0
  for (const id of idsOf('16')) {
    const path = { ...matedPath(id), piers: unpackMoves(pack.near[nearIdOf(id, false)] ?? assert.fail(id)) }, stopM = routes.route(id).info.stops.find(({ station }) => station.endsWith(NAME))?.m ?? assert.fail(id), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), origin = path.frame.at(stopM), bad: string[] = []
    for (const frontM of [stopM - 120, stopM]) {
      exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: false })
      for (const mesh of [exterior.way, ...exterior.halls.filter(({ visible }) => visible)]) {
        const { geometry } = mesh as Mesh<BufferGeometry>, at = geometry.getAttribute('position'), most = Math.min(at.count, geometry.drawRange.count / 6 * 4), name = mesh === exterior.way ? '桥和轨道' : '车站'
        for (let q = 0; q + 3 < most; q += 4) {
          const low = Math.min(...[0, 1, 2, 3].map((c) => at.getY(q + c))) + origin.y
          if (low > 17 || low < 0) continue
          for (let u = 0; u <= 1; u += 0.125) for (let v = 0; v <= 1; v += 0.125) {
            const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], [x = 0, y = 0, z = 0] = [0, 1, 2].map((k) => w.reduce((sum, own, c) => sum + own * at.getComponent(q + c, k), 0))
            const p = { x: x + origin.x + mesh.position.x, y: y + origin.y + mesh.position.y, z: z + origin.z + mesh.position.z }
            if (p.y < 11 || p.y > 17) continue
            count++
            for (const s of under) {
              const dx = p.x - s.x, dz = p.z - s.z
              if (Math.abs(dx * Math.sin(s.heading) - dz * Math.cos(s.heading)) > 1) continue
              const acrossM = dx * Math.cos(s.heading) + dz * Math.sin(s.heading)
              if (isInside(acrossM, p.y - s.y)) bad.push(`${id} ${name} 离中线 ${acrossM.toFixed(1)} 高 ${(p.y - s.y).toFixed(1)}`)
            }
          }
        }
      }
    }
    exterior.dispose()
    assert.deepEqual([...new Set(bad)].slice(0, 8), [], id)
  }
  t.diagnostic(`在 11 号线轨面以上、16 号线桥底以下查了 ${count} 点`)
  assert.ok(count > 500)
})
