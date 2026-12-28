import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MeshBasicMaterial, type BufferGeometry, type Mesh } from 'three'
import { createExteriorWay, type ExteriorWay } from '../../src/world/exterior-way.ts'
import { withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import type { Range } from '../../src/world/frame.ts'
import { heights, routes, sided } from './metro-platforms.shared.ts'

// 轨道每 30 m 换一格，下一格提前分几帧填好。填的过程里画面不能动，换上来的要和当场画的一位不差。
const NAMES = ['position', 'normal', 'uv', 'uv1', 'color', 'finish', 'chainM'] as const
const pathOf = (id: string): ExteriorPath => { const route = routes.route(id), back = routes.route(route.info.opposite); return withMate(sided(id), route, back, heights.along(back.id)) }
const cellOf = (atM: number, isCab: boolean): { readonly range: Range; readonly view: { readonly atM: number; readonly isCab: boolean } } => ({ range: isCab ? { fromM: atM - 45, toM: atM + 450 } : { fromM: atM - 225, toM: atM + 165 }, view: { atM, isCab } })
function copyOf({ mesh }: ExteriorWay): { readonly count: number; readonly data: readonly number[][] } {
  const { geometry } = mesh as Mesh<BufferGeometry>, count = geometry.drawRange.count / 6 * 4
  return { count, data: NAMES.map((name) => { const own = geometry.getAttribute(name); return Array.from(own.array.subarray(0, count * own.itemSize)) }) }
}
const LINES = [['3-shanghai-south-railway-station-to-north-jiangyang-road', 8010], ['5-xinzhuang-to-fengxian-xincheng', 13_710], ['1-xinzhuang-to-fujin-road', 6000], ['4-inner', 9000]] as const

for (const [id, startM] of LINES) for (const isCab of [true, false]) test(`${id} ${isCab ? '驾驶室里' : '车外'}：提前填好换上来的，和当场画的一样；没填完就到了、掉头、跳走也一样`, () => {
  const path = pathOf(id), lidM = isCab ? 6.2 : 1.05, rolling = createExteriorWay(path, new MeshBasicMaterial()), fresh = (atM: number) => {
    const way = createExteriorWay(path, new MeshBasicMaterial()), { range, view } = cellOf(atM, isCab)
    way.update(range, path.frame.at(atM), lidM, isCab, view)
    const own = copyOf(way)
    way.dispose()
    return own
  }
  const stay = (atM: number, nextM: number, frames: number): void => {
    const now = cellOf(atM, isCab), origin = path.frame.at(atM), show = () => rolling.update(now.range, origin, lidM, isCab, now.view, cellOf(nextM, isCab))
    show()
    const before = copyOf(rolling)
    assert.ok(before.count > 1000)
    assert.deepEqual(before, fresh(atM), `${atM} m 换上来的不一样`)
    for (let i = 0; i < frames; i++) show()
    assert.deepEqual(copyOf(rolling), before, `${atM} m 填下一格时画面动了`)
  }
  stay(startM, startM + 30, 200) // 填满了再走
  stay(startM + 30, startM + 60, 2) // 只填了一点就到
  stay(startM + 60, startM + 90, 5) // 填着往前的，却掉头
  stay(startM + 30, startM, 200)
  stay(startM + 600, startM + 630, 0) // 跳走
  rolling.dispose()
})

test('只换原点时不重画，坐标仍和当场画的一位不差', () => {
  const [id, startM] = LINES[0], path = pathOf(id), { range, view } = cellOf(startM, true), way = createExteriorWay(path, new MeshBasicMaterial()), other = createExteriorWay(path, new MeshBasicMaterial())
  way.update(range, path.frame.at(startM), 6.2, true, view)
  way.update(range, path.frame.at(startM + 200), 6.2, true, view)
  other.update(range, path.frame.at(startM + 200), 6.2, true, view)
  assert.deepEqual(copyOf(way), copyOf(other))
  assert.deepEqual(way.mesh.geometry.boundingSphere, other.mesh.geometry.boundingSphere)
})
