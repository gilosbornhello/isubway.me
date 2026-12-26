import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 大连全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network } = testCityRows('dalian', { transfers: [8, 2], rows: [
  row('1', '姚家', '河口', 22, '6B', 80, [0, 22, 0], 2, 1.2),
  row('2', '海之韵', '大连北站', 29, '6B', 80, [0, 29, 0], 2, 1.2),
  row('3', '大连站', '金石滩', 12, '4B', 100, [0, 12, 0], 2, 1.2),
  row('3b', '开发区', '九里', 7, '4B', 100, [0, 7, 0], 2, 1.2),
  row('5', '虎滩新区', '后关', 18, '6B', 80, [1, 17, 0], 2, 1.2),
  row('12', '河口', '旅顺新港', 8, '4B', 100, [0, 8, 0], 2, 1.2),
  row('13', '九里', '普兰店振兴街', 12, '4B', 120, [0, 12, 0], 2, 1.2),
] })

test('2 号线大连北站站外折回去的一截剪掉了，停车点外面还停得下 117 米的车', () => {
  const [trim] = pack.extract?.trims ?? []
  if (!trim || !('beyond' in trim)) assert.fail()
  assert.equal(trim.cutM, 28.7)
  const route = network.routes.find(({ relation }) => relation === trim.relation) ?? assert.fail()
  const outsideM = route.stops[0]?.m ?? 0
  assert.ok(outsideM > 117, `${outsideM} m`)
})

test('没有开的站和只给员工用的站都没有收；九里支线和 13 号线分开收的写明了', () => {
  const names = new Set(network.stations.map(({ name }) => name.zh))
  for (const name of ['梭鱼湾西', '高城山', '黄海大道', '地铁海湾基地', '李塘沟', '石板桥', '平安河', '西三十里']) assert.ok(!names.has(name), name)
  for (const line of ['3b', '13']) assert.ok(pack.lines[line]?.missing?.some(({ what }) => what.includes('贯通车')), line)
})
