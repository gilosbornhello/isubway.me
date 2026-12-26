import assert from 'node:assert/strict'
import { test } from 'node:test'
import { viewReasonsOf } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 重庆全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const MONORAIL = ['2', '3', '3k']
const { pack, network, city } = testCityRows('chongqing', { transfers: [57, 54], viewOnly: [...MONORAIL, '6'], rows: [
  row('1', '璧山', '朝天门', 25, '6B', 90, [1, 24, 0], 2, 1.2),
  row('2', '鱼洞', '较场口', 25, '8monorail', 75, [0, 25, 0], 4, 1.2),
  row('3', '鱼洞', '江北机场T2航站楼', 39, '8monorail', 75, [0, 38, 1], 2, 1.2),
  row('3k', '举人坝', '碧津', 7, '8monorail', 75, [0, 7, 0], 2, 1.2),
  row('4', '石马河立交', '黄岭', 32, '6As', 90, [0, 32, 0], 2, 1.2),
  row('5', '跳磴', '悦港北路', 32, '6As', 100, [0, 31, 1], 2, 1.2),
  row('6', '北碚', '茶园', 28, '6B', 90, [0, 27, 1], 4, 1.2),
  row('6g', '礼嘉', '沙河坝', 13, '6B', 90, [0, 12, 1], 2, 1.2),
  row('6d', '重庆东站', '刘家坪', 4, '6B', 90, [0, 4, 0], 2, 1.2),
  row('9', '花石沟', '高滩岩', 29, '6As', 100, [0, 29, 0], 2, 1.2),
  row('10', '王家庄', '兰花路', 26, '6As', 100, [0, 26, 0], 2, 1.2),
  row('15', '井口', '两江影视城', 18, '6D', 140, [0, 18, 0], 2, 1.2),
  row('18', '跳磴南', '富华路', 19, '6As', 100, [0, 19, 0], 2, 1.2),
  row('0', '重庆西站', '华龙', 33, '6As', 90, [0, 33, 0], 2, 1.2),
  row('JT', '跳磴', '圣泉寺', 7, '6As', 110, [0, 7, 0], 2, 1.2),
  row('BT', '铜梁西', '璧山', 8, '4D', 140, [0, 8, 0], 2, 1.2),
] })

test('跨座式单轨先只能看，原因写的是车；6 号线是龙凤溪到向家岗的线形没有查到', () => {
  for (const line of MONORAIL) assert.deepEqual(viewReasonsOf(pack, network, line).map(({ kind }) => kind), ['vehicle'], line)
  const [reason, ...others] = viewReasonsOf(pack, network, '6')
  assert.match(reason?.note ?? '', /龙凤溪到向家岗.*线形没有查到/)
  assert.equal(others.length, 0)
})

test('环线内环、外环各走一圈，次序正好相反', () => {
  const [inner, outer] = ['inner', 'outer'].map((loop) => network.routes.find((route) => route.line === '0' && route.loop === loop) ?? assert.fail(loop))
  const namesOf = (route: typeof inner) => route?.stops.map(({ station }) => city.nameOf(station)) ?? []
  assert.deepEqual(namesOf(inner).slice(0, 3), ['重庆西站', '上桥', '凤鸣山'])
  assert.deepEqual(namesOf(outer), namesOf(inner).reverse())
})

test('15 号线只收开了的井口到两江影视城；地图写错的福惠大道改过来了；没有开的站都没有收', () => {
  const names = new Set(network.stations.map(({ name }) => name.zh))
  assert.ok(pack.lines['15']?.stationOrder.value?.includes('福惠大道'))
  for (const name of ['现代大道', '曾家', '重庆科技大学', '新桥', '邮轮母港', '青龙湖', '几江', '鼎山', '顺水寺公园']) assert.ok(!names.has(name), name)
  // 3 号线的南坪早就开了，没有开的是 10 号线那一座
  assert.deepEqual(network.stations.filter(({ name }) => name.zh === '南坪').map(({ line }) => line), ['3'])
})

test('几条线贯通、越站的车没有收，都写进了缺的那一栏', () => {
  for (const line of ['4', '5', '0']) assert.ok(pack.lines[line]?.missing?.some(({ kind, what }) => kind === 'through' && what.includes('直通快速车')), line)
  assert.ok(pack.lines['JT']?.missing?.some(({ kind }) => kind === 'through'))
  assert.ok(pack.lines['10']?.missing?.some(({ kind }) => kind === 'express'))
})
