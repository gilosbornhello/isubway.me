import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 曼谷。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { network, city, pack } = testCityRows('bangkok', { transfers: [9, 2], viewOnly: ['gold', 'yellow', 'pink', 'mtt'], rows: [
  row('suk', 'คูคต', 'เคหะฯ', 47, '4EMU-A2', 80, [2, 45, 0], 4, 1.2, 0.9),
  row('sil', 'สนามกีฬาแห่งชาติ', 'บางหว้า', 14, '4EMU-A2', 80, [13, 0, 1], 2, 1.2, 0.9),
  row('gold', 'กรุงธนบุรี', 'คลองสาน', 3, '2APM300', 80, [2, 0, 1], 2, 1.2, 1),
  row('blue', 'ท่าพระ', 'หลักสอง', 39, '3EMU-BLE', 80, [24, 14, 0], 4, 1.2, 0.9),
  row('purple', 'คลองบางไผ่', 'เตาปูน', 16, '3S24', 80, [0, 16, 0], 2, 1.2, 0.9),
  row('yellow', 'ลาดพร้าว', 'สำโรง', 23, '4Monorail300', 80, [23, 0, 0], 2, 1.2, 1),
  row('pink', 'ศูนย์ราชการนนทบุรี', 'มีนบุรี', 30, '4Monorail300', 80, [0, 29, 1], 2, 1.2, 1),
  row('mtt', 'เมืองทองธานี', 'ทะเลสาบเมืองทองธานี', 3, '4Monorail300', 80, [0, 2, 1], 2, 1.2, 1),
] })

const namesOf = (id: string) => city.stopsOf(id).map(city.nameOf)

test('蓝线：从塔帕出发绕一圈又回到塔帕，停两次，不是环线', () => {
  const names = namesOf('blue-tha-phra-to-lak-song')
  assert.deepEqual(names.flatMap((name, at) => name === '塔帕' ? [at] : []), [0, 32])
  assert.equal(names.length, 39)
  assert.deepEqual(namesOf('blue-lak-song-to-tha-phra'), [...names].reverse())
})

test('紫线往空曼派：地图关系漏列首站岛本，按轨道上的停靠点补了', () => {
  assert.equal(namesOf('purple-tao-poon-to-khlong-bang-phai')[0], '岛本')
  assert.deepEqual(pack.extract.stops?.map((own) => own.kind === 'list' ? [own.kind, own.relation] : [own.kind]), [['list', 7725057]])
})

test('没有开的和不归这几条线的都没有收', () => {
  const names = new Set(network.stations.map(({ name }) => name.en))
  for (const name of ['Sena Ruam', 'Suvarnabhumi', 'Bang Sue Grand', 'Rangsit', 'Makkasan', 'Democracy Monument']) assert.ok(!names.has(name), name)
})

test('是隆线郑皇桥以西两股道照轨道标的行车方向互换，靠左行车，对向在右', () => {
  assert.deepEqual(pack.extract.swaps?.map(({ relations }) => relations), [[2067854, 7989385]])
  assert.equal(network.findings.filter(({ kind }) => kind === 'swapped-track').length, 1)
  assert.deepEqual(namesOf('sil-bang-wa-to-national-stadium'), [...namesOf('sil-national-stadium-to-bang-wa')].reverse())
})
