import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 长春全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network } = testCityRows('changchun', { transfers: [26, 5], rows: [
  row('1', '北环城路', '红嘴子', 15, '6B', 80, [0, 15, 0], 2, 1.2),
  row('2', '汽车公园', '雾开河大街', 27, '6B', 80, [0, 27, 0], 2, 1.2),
  row('3', '伪满皇宫', '长影世纪城', 34, '6LRV', 70, [0, 34, 0], 2, 1.5, 1.1),
  row('4', '长春站北', '天新路', 21, '6LRV', 70, [0, 21, 0], 2, 1.5, 1.1),
  row('5', '东大桥', '卓越大街', 18, '6B', 80, [0, 17, 1], 2, 1.2),
  row('6', '双丰', '长影世纪城', 22, '6B', 80, [0, 22, 0], 2, 1.2),
  row('7', '东环城路', '汽车公园', 19, '6B', 80, [0, 19, 0], 2, 1.2),
  row('8', '北环城路', '广通路', 12, '6LRV', 80, [0, 12, 0], 2, 1.5, 1.1),
] })

test('1 号线只收到红嘴子：里程和站数按全线写，另写收了多少，没收的四座站不画', () => {
  const partial = pack.lines['1']?.partial ?? assert.fail(), names = new Set(network.stations.map(({ name }) => name.zh))
  assert.equal(partial.stations, 19)
  assert.equal(partial.uncollected.length, 4)
  for (const name of ['红石', '兴启路', '柳家', '永春南']) assert.ok(![...names].some((own) => own.startsWith(name)), name)
})

test('3 号线伪满皇宫站外折回去的一截剪掉了，停车点外面还停得下 56.64 米的车', () => {
  const [trim] = pack.extract?.trims ?? []
  if (!trim || !('beyond' in trim)) assert.fail()
  assert.equal(trim.cutM, 12.7)
  const route = network.routes.find(({ relation }) => relation === trim.relation) ?? assert.fail()
  const outsideM = route.stops[0]?.m ?? 0
  assert.ok(outsideM > 56.64, `${outsideM} m`)
})
