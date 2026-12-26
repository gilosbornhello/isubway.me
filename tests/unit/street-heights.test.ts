import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHeights, heightOfStoreys, type HeightArea, type Known } from '../../tools/street-heights.ts'
import { boxOf, type Ring } from '../../tools/street-shape.ts'
import { metres, steps } from '../../tools/street-source.ts'

/** 一栋宽 wideM、深 deepM 的楼，西北角在 x、z，米 */
const block = (x: number, z: number, wideM: number, deepM: number, own: Partial<Known> = {}): Known => {
  const ring: Ring = [[steps(x), steps(z)], [steps(x + wideM), steps(z)], [steps(x + wideM), steps(z + deepM)], [steps(x), steps(z + deepM)]]
  return { use: 'lane', useLevel: 'inferred', ring, box: boxOf(ring), m2: wideM * deepM, heightM: null, ...own }
}
/** 用例里经纬度就当米用 */
const place = ({ lat, lon }: { lat: number; lon: number }): [number, number] => [steps(lon), steps(lat)]
const areas: readonly HeightArea[] = [
  { name: '老城', basis: '用例', ring: [[0, 0], [0, 1000], [1000, 1000], [1000, 0]], rules: [{ uses: ['lane'], underM2: 500, storeys: 1 }, { uses: ['slab'], underM2: 500, storeys: 1, as: 'lane' }] },
  { name: '全城', basis: '用例', rules: [{ uses: ['lane'], storeys: 7 }] },
]

test('推楼高：老城里按一层，板楼样子的平房改成里弄；圈外照全城那条', () => {
  const heights = createHeights([], areas, place)
  assert.deepEqual(heights(block(100, 100, 12, 12)), { heightM: heightOfStoreys(1), use: 'lane' })
  assert.deepEqual(heights(block(100, 100, 30, 10, { use: 'slab' })), { heightM: heightOfStoreys(1), use: 'lane' })
  assert.deepEqual(heights(block(5000, 100, 12, 12)), { heightM: heightOfStoreys(7), use: 'lane' })
})

test('推楼高：地图写明是公寓的、占地大的，不当平房', () => {
  const heights = createHeights([], areas, place)
  assert.equal(heights(block(100, 100, 30, 10, { use: 'slab', useLevel: 'public' })).use, 'slab')
  for (const own of [block(100, 100, 30, 10, { use: 'slab', useLevel: 'public' }), block(100, 100, 60, 14, { use: 'slab' })]) assert.ok(heights(own).heightM > 15)
})

test('推楼高：附近有三栋同类写明高度的，先听邻居的；窄的再收一收', () => {
  const near = [0, 20, 40].map((x) => block(100 + x, 200, 12, 12, { heightM: 10 })), heights = createHeights(near, areas, place)
  assert.equal(heights(block(100, 100, 12, 12)).heightM, 10)
  const slim = block(5000, 100, 5, 20), short = metres(steps(5))
  assert.equal(createHeights([], areas, place)(slim).heightM, short * 2.2)
})

test('推楼高：写了 isFirm 的不听邻居的', () => {
  const near = [0, 20, 40].map((x) => block(100 + x, 200, 12, 12, { heightM: 16 })), firm: readonly HeightArea[] = [{ name: '老城', basis: '用例', rules: [{ uses: ['lane'], storeys: 1, isFirm: true }] }]
  assert.equal(createHeights(near, firm, place)(block(100, 100, 12, 12)).heightM, heightOfStoreys(1))
})
