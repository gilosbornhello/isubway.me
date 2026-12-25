import assert from 'node:assert/strict'
import { test } from 'node:test'
import { wheelStep, zoomKeyOf } from '../../src/app/city-input.ts'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import { createSpots } from '../../src/world/city-spots.ts'

const wheel = (deltaY: number, more: { deltaMode?: number; ctrlKey?: boolean } = {}) => wheelStep({ deltaY, deltaMode: 0, ctrlKey: false, ...more })

test('滚轮往后是拉远，往前是拉近；一次再猛也只走一小段；触控板细细地滑也有反应', () => {
  assert.ok(wheel(100) > 0.02 && wheel(-100) === -wheel(100))
  assert.ok(wheel(5000) <= 0.12 && wheel(-5000) >= -0.12)
  assert.ok(wheel(2) > 0 && wheel(2) < 0.002)
  assert.ok(Math.abs(wheel(3, { deltaMode: 1 }) - wheel(100)) < 0.02, '有的鼠标按行报，三行约等于一格')
  assert.ok(wheel(5, { ctrlKey: true }) > wheel(5) * 3, '双指捏合报的数小，要放大')
  assert.equal(wheel(NaN), 0)
})

test('键盘：加号拉近、减号拉远、0 回驾驶室；玩家把这个键绑给了驾驶，就让给驾驶', () => {
  assert.deepEqual(['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0', 'Numpad0', 'KeyW'].map((code) => zoomKeyOf(code, DEFAULT_BINDINGS)), ['in', 'in', 'out', 'out', 'home', 'home', null])
  assert.equal(zoomKeyOf('Minus', { ...DEFAULT_BINDINGS, brake: ['Minus'] }), null)
})

test('标哪些字：列车和这趟的站最要紧；换乘站只标一次；看得近时不标远处的', () => {
  const stations = [
    { id: '1/a', line: '1', name: '甲', x: 0, y: -11, z: 0 }, { id: '9/a', line: '9', name: '甲', x: 60, y: -11, z: 0 },
    { id: '1/b', line: '1', name: '乙', x: 900, y: -11, z: 0 }, { id: '3/c', line: '3', name: '丙', x: 30_000, y: 9, z: 0 },
  ]
  const spots = createSpots({ stations, places: [{ id: 'tower', name: '塔', x: 500, z: 0, topM: 400, isHeightKnown: true }] })
  const view = { focus: { x: 0, z: 0 }, train: { x: 100, y: 0, z: 0, text: '列车' }, own: ['1/b'], line: null }
  const near = spots.pick({ ...view, distanceM: 2000 }), ranked = [...near].sort((a, b) => b.weight - a.weight).map(({ text }) => text)
  assert.deepEqual(ranked.slice(0, 2), ['列车', '乙'])
  assert.equal(near.filter(({ text }) => text === '甲').length, 1)
  assert.ok(!near.some(({ text }) => text === '丙') && near.some(({ text }) => text === '塔'))
  assert.ok(spots.pick({ ...view, distanceM: 60_000 }).some(({ text }) => text === '丙'))
  assert.ok(near.every(({ y }) => y >= 0), '地下的站标在路面上')
  assert.deepEqual(spots.pick({ ...view, distanceM: 60_000, line: '3', train: null, own: [] }).filter(({ kind }) => kind === 'station').map(({ text }) => text), ['丙'], '突出一条线时只标它的站')
  assert.deepEqual(spots.pick({ ...view, distanceM: 40 }).filter(({ kind }) => kind !== 'own'), [], '贴着车看时不标')
})
