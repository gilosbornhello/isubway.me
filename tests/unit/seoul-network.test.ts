import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { partialNoteOf, viewReasonsOf } from '../../src/line/city-pack.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 首尔。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network } = testCityRows('seoul', { transfers: [73, 1], viewOnly: [], rows: [
  row('s1', "청량리", "구로", 18, '101000 型', 100, [0, 17, 1], 2, 1.25, 0.97),
  row('s2', "시청", "충정로", 43, '102000 型', 90, [0, 43, 0], 2, 1.25, 0.97),
  row('s2s', "성수", "신설동", 5, '42000 型', 90, [0, 4, 1], 2, 1.25, 0.97),
  row('s2k', "신도림", "까치산", 5, '62000 型', 90, [0, 5, 0], 2, 1.25, 0.97),
  row('s3', "오금", "지축", 34, '103000 型', 80, [0, 34, 0], 6, 1.25, 0.97),
  row('s3k', "삼송", "대화", 10, '103000 型', 80, [0, 10, 0], 0, 1.25, 0.97),
  row('s4', "진접", "남태령", 29, '104000 型', 100, [0, 29, 0], 6, 1.25, 0.97),
  row('s4k', "선바위", "오이도", 22, '104000 型', 100, [0, 20, 2], 0, 1.25, 0.97),
  row('s5', "방화", "하남검단산", 49, '85000 型', 80, [0, 49, 0], 4, 1.25, 0.97),
  row('s5m', "방화", "마천", 46, '85000 型', 80, [0, 46, 0], 2, 1.25, 0.97),
  row('s6', "응암", "신내", 34, '86000 型', 80, [1, 33, 0], 4, 1.25, 0.97),
  row('s7', "장암", "석남", 53, '87000 型', 80, [1, 52, 0], 8, 1.25, 0.97),
  row('s8', "별내", "모란", 24, '68000 型', 80, [0, 24, 0], 2, 1.25, 0.97),
  row('s9', "개화", "중앙보훈병원", 38, '69000 型', 80, [0, 38, 0], 2, 1.25, 0.97),
  row('sdx', "신사", "광교", 16, '6D000 型', 90, [0, 16, 0], 2, 1.25, 0.97)
] })
const lineOf = (id: string) => pack.lines[id] ?? assert.fail(id)
const orderOf = (id: string) => lineOf(id).stationOrder.value ?? assert.fail(id)

test('每条线都能开', () => {
  for (const line of Object.keys(pack.lines)) assert.deepEqual(viewReasonsOf(pack, network, line), [], line)
})

test('靠左行车的只有 1 号线、4 号线立岩以南、新盆唐线', () => {
  const left = Object.entries(pack.lines).filter(([, { runningSide }]) => runningSide.value === 'left').map(([line]) => line)
  assert.deepEqual(left.sort(), ['s1', 's4k', 'sdx'])
})

test('4 号线过南泰岭：行车侧、供电、信号分开写，断电区的位置写没有查到', () => {
  const { lines } = JSON.parse(readFileSync(cityUrl('seoul', 'metro-power.json'), 'utf8')) as { lines: Record<string, { note?: string }> } // cityProblems 已核对
  const [north, south] = [lineOf('s4'), lineOf('s4k')]
  assert.deepEqual([orderOf('s4').at(-1), orderOf('s4k')[0]], ['남태령', '선바위'])
  assert.deepEqual([north.runningSide.value, south.runningSide.value], ['right', 'left'])
  assert.deepEqual([north.signalSystem.value, south.signalSystem.value], ['ATC', '果川线 ATC，安山线 ATS'])
  assert.match(lines['s4']?.note ?? '', /直流 1500 V.*没有查到/)
  assert.match(lines['s4k']?.note ?? '', /交流 25 kV.*没有查到/)
})

test('3、4 号线贯通：一条交路开到底，换段的两座站都停，没有单开后半段的交路', () => {
  for (const [line, joined, ends, pair] of [['s3', 's3k', ['오금', '대화'], ['지축', '삼송']], ['s4', 's4k', ['진접', '오이도'], ['남태령', '선바위']]] as const) {
    const all = [...orderOf(line), ...orderOf(joined)], through = network.routes.filter((route) => route.line === line && route.stops.length === all.length)
    assert.deepEqual([all[0], all.at(-1)], ends)
    assert.equal(through.length, 2, line)
    assert.equal(network.routes.filter((route) => route.line === joined).length, 0, joined)
    const names = through.map(({ stops }) => stops.map(({ station }) => network.stations.find(({ id }) => id === station)?.name.local))
    assert.deepEqual(names, names.map((_, at) => (names[at]?.[0] === all[0] ? all : [...all].reverse())))
    assert.ok(names.every((own) => Math.abs(own.indexOf(pair[0]) - own.indexOf(pair[1])) === 1))
  }
})

test('6 号线不收鹰岩的环：两次停的站台分别登记，写明真车不折返', () => {
  const trim = pack.extract.trims?.find((own) => 'loop' in own) ?? assert.fail('没有登记')
  assert.ok('loop' in trim)
  assert.deepEqual([trim.loop, trim.arrive, trim.depart, trim.stations], ['응암', 5916874386, 5916874385, ['역촌', '불광', '독바위', '연신내', '구산']])
  assert.ok(trim.stations.every((name) => !orderOf('s6').includes(name)))
  assert.match(partialNoteOf(lineOf('s6')) ?? '', /真车到这里不折返，会接着绕一圈/)
})

test('1 号线写明只收九老到清凉里', () => {
  assert.deepEqual([orderOf('s1')[0], orderOf('s1').at(-1)].sort(), ['구로', '청량리'])
  assert.match(partialNoteOf(lineOf('s1')) ?? '', /只收九老到清凉里/)
})
