import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Step } from '../../tools/street-encode.ts'
import { steps } from '../../tools/street-source.ts'
import { createWidths, type WidthRow } from '../../tools/street-widths.ts'

// 公开的路宽按段对到地图上的路。这里一“度”当一米，好写。

const at = (x: number, z: number): Step => [steps(x), steps(z)]
const row = (name: string, feet: number | null, trafdir: string, line: [number, number][]): WidthRow => ({ full_street_name: name, trafdir, ...(feet !== null && { streetwidth: String(feet) }), the_geom: { coordinates: [line] } })
const widthOf = createWidths([
  row('MAIN ST', 60, 'TW', [[0, 0], [100, 0]]), row('MAIN ST', 30, 'TW', [[100, 0], [200, 0]]), row('MAIN ST', null, 'TW', [[200, 0], [300, 0]]),
  row('SIDE ST', 40, 'TW', [[0, 4], [300, 4]]), row('WIDE BLVD', 32, 'FT', [[0, 50], [100, 50]]),
], { 'Main Street': ['MAIN ST'], 'Wide Boulevard': ['WIDE BLVD'] }, ({ lat, lon }) => at(lon, lat))

test('按段取公开路宽：英尺换成米，只认同名的，两份资料错开几米也认得', () => {
  assert.equal(widthOf('Main Street', [at(5, 5), at(95, 5)], false)?.toFixed(3), '18.288')
  assert.equal(widthOf('Main Street', [at(105, 0), at(195, 0)], false)?.toFixed(3), '9.144')
})
test('对不上就没有：没写宽度的一段、没列到的街、走向不同的、离得远的', () => {
  assert.equal(widthOf('Main Street', [at(205, 0), at(295, 0)], false), null)
  assert.equal(widthOf('Side Street', [at(5, 4), at(95, 4)], false), null)
  assert.equal(widthOf(undefined, [at(5, 0), at(95, 0)], false), null)
  assert.equal(widthOf('Main Street', [at(50, -10), at(50, 10)], false), null)
  assert.equal(widthOf('Main Street', [at(5, 20), at(95, 20)], false), null)
})
test('表里是整条街、地图上画成一来一去两条的，各算一半；反过来的不用', () => {
  assert.equal(widthOf('Main Street', [at(5, 6), at(95, 6)], true)?.toFixed(3), '9.144')
  assert.equal(widthOf('Main Street', [at(5, 1), at(95, 1)], true)?.toFixed(3), '18.288')
  assert.equal(widthOf('Wide Boulevard', [at(5, 44), at(95, 44)], false), null)
  assert.equal(widthOf('Wide Boulevard', [at(5, 47), at(95, 47)], true)?.toFixed(3), '9.754')
})
