import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 大阪。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, network, city, pack, carOf } = testCityRows('osaka', { transfers: [23, 0], viewOnly: ['port'], rows: [
  row('mid', "江坂", "なかもず", 20, '1030000', 70, [0, 20, 0], 4, 1.111, 0.972),
  row('tani', "大日", "八尾南", 26, '630000', 70, [1, 25, 0], 6, 1.111, 0.972),
  row('yotsu', "西梅田", "住之江公園", 11, '623', 70, [0, 10, 1], 4, 1.25, 0.972),
  row('chuo', "夢洲", "長田", 15, '6400', 95, [0, 15, 0], 4, 1.25, 0.972),
  row('sen', "野田阪神", "南巽", 14, '425', 70, [0, 14, 0], 2, 1.25, 0.972),
  row('sakai', "天神橋筋六丁目", "天下茶屋", 10, '866', 70, [0, 10, 0], 2, 1.111, 0.972),
  row('naga', "大正", "門真南", 17, '470', 70, [0, 17, 0], 2, 1.25, 0.972),
  row('ima', "井高野", "今里", 11, '480', 70, [0, 11, 0], 4, 1.25, 0.972),
  row('port', "コスモスクエア", "住之江公園", 10, '4200', 55, [0, 10, 0], 2, 1.389, 1.111)
] })

const kindsOf = (id: string) => (pack.lines[id]?.missing ?? []).map(({ kind }) => kind)

test('供电两种：五条第三轨、三条架空线，胶轮线走供电轨', () => {
  const { lines } = files.power as { lines: Record<string, { value: string }> } // cityProblems 已核对
  const by = (kind: string) => Object.keys(lines).filter((id) => lines[id]?.value === kind).sort()
  assert.deepEqual([by('third-rail'), by('catenary'), by('guide-rail')], [['chuo', 'mid', 'sen', 'tani', 'yotsu'], ['ima', 'naga', 'sakai'], ['port']])
})

test('直线电机只有长堀鹤见绿地线和今里筋线', () => {
  const linear = new Set(network.routes.filter(({ id }) => carOf(id).motor?.value === 'linear').map(({ line }) => line))
  assert.deepEqual([...linear].sort(), ['ima', 'naga'])
})

test('直通别家公司的三条线只收地铁一段，直通写在没收的里', () => {
  for (const id of ['mid', 'chuo', 'sakai']) assert.ok(kindsOf(id).includes('through'), id)
  const names = new Set(network.stations.map(({ name }) => name.local))
  for (const name of ['千里中央', '箕面萱野', '生駒', '学研奈良登美ヶ丘', '淡路', '高槻市']) assert.ok(!names.has(name), name)
})

test('梦洲是中央线的西头，只有梦洲到大阪港能开到 95', () => {
  assert.equal(city.stopsOf('chuo-yumeshima-to-nagata').map(city.nameOf)[0], '梦洲')
  assert.deepEqual(pack.lines['chuo']?.caps?.map(({ kind, value }) => [kind, value]), [['section', 70]])
})
