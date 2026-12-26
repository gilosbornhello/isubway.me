import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 新加坡地铁。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { network, city, pack } = testCityRows('singapore', { transfers: [45, 2], rows: [
  row('nsl', 'Jurong East', 'Marina South Pier', 27, '6R151', 80, [0, 26, 1], 2, 1.3, 1.2),
  row('ewl', 'Pasir Ris', 'Tuas Link', 33, '6R151', 80, [0, 30, 3], 2, 1.3, 1.2),
  row('cgl', 'Tanah Merah', 'Changi Airport', 3, '6R151', 80, [0, 2, 1], 2, 1.3, 1.2),
  row('nel', 'HarbourFront', 'Punggol Coast', 17, '6C751A', 90, [0, 17, 0], 2, 1.3, 1.1),
  row('ccl', 'Promenade', 'Bayfront', 30, '3C830', 75, [0, 28, 2], 2, 1.3, 1.1),
  row('ccb', 'Dhoby Ghaut', 'Prince Edward Road', 31, '3C830', 75, [0, 29, 2], 4, 1.3, 1.1),
  row('dtl', 'Bukit Panjang', 'Expo', 35, '3C951', 80, [0, 32, 3], 2, 1.4, 1.1),
  row('tel', 'Woodlands North', 'Bayshore', 27, '4T251', 90, [0, 21, 6], 2, 1.3, 1.1),
] })

const namesOf = (id: string) => city.stopsOf(id).map(city.nameOf)

test('环线：逆时针那条在地图上停靠点列反了，按轨道排好以后两个方向的站序互为倒序', () => {
  const [inner, outer] = ['ccl-inner', 'ccl-outer'].map((id) => network.routes.find((own) => own.id === id) ?? assert.fail(id))
  assert.ok(inner && outer)
  assert.deepEqual(namesOf(inner.id).slice(0, 3), ['宝门廊', '尼诰大道', '体育场'])
  assert.deepEqual(namesOf(outer.id), [...namesOf(inner.id)].reverse())
  assert.deepEqual(pack.corrections?.filter(({ tag }) => tag === 'stops:order').map(({ element }) => element).sort(), ['relation/2076291', 'relation/7981668'])
})

test('多美歌方向：平峰只开到体育场，另有一条小交路', () => {
  assert.deepEqual(namesOf('ccb-dhoby-ghaut-to-stadium'), ['多美歌', '百胜', '滨海中心', '宝门廊', '尼诰大道', '体育场'])
})

test('截至 2026-12-25 没有开的站都没有收', () => {
  const names = new Set(network.stations.map(({ name }) => name.en))
  for (const name of ['Xilin', 'Sungei Bedok', 'Bedok South', 'Brickland', 'Sungei Kadut', 'Bukit Brown', 'Mount Pleasant', 'Marina South', "Founders' Memorial"]) assert.ok(!names.has(name), name)
  assert.ok(names.has('Punggol Coast') && names.has('Keppel'))
})
