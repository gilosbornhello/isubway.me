import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cabProblems } from '../../src/line/metro-cabs-check.ts'
import { CAB_CONFIG, cabSourceOf, lineCabOf, trainOf, trainsOf, wayOf } from '../../src/line/metro-cabs.ts'
import { FLEET_CONFIG, fleetOf } from '../../src/line/metro-fleet.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 19 条线平时怎么开、驾驶室是哪一类：资料齐不齐，分组对不对，可换的车对不对。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const lineIds = network.lines.map(({ id }) => id), drivable = network.routes.filter(({ line }) => lineIds.includes(line))
const fleets = new Map(Object.entries((FLEET_CONFIG as { fleets: Record<string, { line: string }> }).fleets).map(([id, { line }]) => [id, line]))

test('资料：19 条线都有驾驶方式、信号、速度、驾驶室和车头，每项有等级和来源；缺一样就报出来', () => {
  assert.equal(lineIds.length, 19)
  assert.deepEqual(cabProblems(CAB_CONFIG, network, fleets), [])
  type Fact = { value: unknown; level: string; sources: string[] }
  type Raw = { sources: Record<string, { scope?: string }>; lines: Record<string, Record<string, Fact>>; play: Record<string, Fact>; trains: Record<string, { of: string }>; ways: Record<string, { manual?: Fact }> }
  const spoil = (change: (raw: Raw) => void): number => { const raw = structuredClone(CAB_CONFIG) as Raw; change(raw); return cabProblems(raw, network, fleets).length }
  assert.ok(spoil((raw) => { delete raw.lines['7'] }) > 0, '少一条线')
  assert.ok(spoil((raw) => { delete raw.sources['wiki-7']?.scope }) > 0, '来源没写范围')
  assert.ok(spoil((raw) => { const way = raw.lines['7']?.way; if (way) way.sources = [] }) > 0, '没有来源')
  assert.ok(spoil((raw) => { const front = raw.lines['7']?.front; if (front) front.level = 'official' }) > 0, '推定写成公开')
  assert.ok(spoil((raw) => { const dwell = raw.play.dwellS; if (dwell) { dwell.level = 'secondary'; dwell.sources = ['wiki-7'] } }) > 0, '游戏参数写成资料')
  assert.ok(spoil((raw) => { const train = raw.trains['8-6c']; if (train) train.of = '6-4c' }) > 0, '配到别的线')
  assert.ok(spoil((raw) => { delete raw.ways.GoA4?.manual }) > 0, '没说明手动是游戏设定')
})

test('分组：司机值守、有人值守、无人值守各是哪几条线；2 号线写试用，3、4 号线写打算', () => {
  const by = (id: string) => lineIds.filter((line) => lineCabOf(line).way.value === id)
  assert.deepEqual(by('GoA2').sort((a, b) => Number(a) - Number(b)), ['1', '2', '3', '4', '6', '7', '8', '9', '11', '12', '13', '16'])
  assert.deepEqual(by('GoA3').sort((a, b) => Number(a) - Number(b)), ['5', '17'])
  assert.deepEqual(by('GoA4').sort(), ['10', '14', '15', '18', 'pujiang'])
  assert.match(lineCabOf('2').later?.value ?? '', /试用 GoA3/)
  for (const line of ['3', '4']) assert.match(lineCabOf(line).later?.value ?? '', /打算升到 GoA3/)
  assert.match(wayOf('GoA4').manual?.value ?? '', /游戏设定/)
  assert.deepEqual(['1', '6', '10', '14', '15', '17', '18', 'pujiang'].map((line) => lineCabOf(line).cab.value), ['dial', 'screen', 'open', 'open', 'open', 'screen', 'open', 'view'])
  assert.match(lineCabOf('10').cab.note ?? '', /10A02 没有查到.*推定/)
  assert.match(cabSourceOf('atc-line1').scope, /双指针速度表/)
})

test('没有运营方的词：不写真实还原、司机培训，步骤都标成游戏约定', () => {
  const text = JSON.stringify(CAB_CONFIG)
  assert.doesNotMatch(text, /真实还原|司机培训/)
  for (const id of ['GoA2', 'GoA3', 'GoA4'] as const) assert.match(wayOf(id).steps.note ?? '', /游戏/)
})

test('可换的车：只有 8 号线和 16 号线能换，第一个总是原来的代表列车', () => {
  for (const { id, line } of drivable) {
    const all = trainsOf(id)
    assert.equal(all[0]?.fleet, fleetOf(id))
    assert.equal(all.length, line === '8' || line === '16' ? 2 : 1, id)
    assert.equal(trainOf(id, '没有这列').fleet, fleetOf(id))
  }
  const short = trainOf('8-shiguang-road-to-shendu-highway', '8-6c'), pair = trainOf('16-longyang-road-to-dishui-lake', '16-3x2')
  assert.deepEqual([short.fleet.cars, short.fleet.lengthM, short.units], [6, 116.74, 1])
  assert.deepEqual([pair.fleet.cars, pair.fleet.doorsPerCar, pair.units, pair.fleet.topKmh], [6, 3, 2, 120])
})

test('平时系统开的线，写明这一趟是练习；真线路上什么时候手动开，只写查到的三条', () => {
  for (const id of ['GoA3', 'GoA4'] as const) assert.match(wayOf(id).manual?.value ?? '', /平时这条线由系统开，这一趟是练习，换你手动开/)
  assert.equal(wayOf('GoA2').manual, undefined)
  const told = lineIds.filter((line) => lineCabOf(line).byHand)
  assert.deepEqual(told.sort(), ['10', '15', '18'])
  for (const line of told) {
    const own = lineCabOf(line).byHand
    assert.equal(own?.level, 'secondary')
    assert.match(own?.note ?? '', /20(19|21) 年.*没有查到/)
    for (const id of own?.sources ?? []) assert.match(cabSourceOf(id).url, /^https:/)
  }
})
