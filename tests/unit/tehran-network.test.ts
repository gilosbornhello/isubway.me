import assert from 'node:assert/strict'
import { test } from 'node:test'
import { partialNoteOf, sideCounts, viewReasonsOf } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 德黑兰。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const ONE_TRACK = ['l1p', 'l3', 'l4', 'l6', 'l7'], VIEW = ['l1p', 'l3', 'l4', 'l4m', 'l6', 'l7']
const { files, pack, network } = testCityRows('tehran', { transfers: [17, 0], viewOnly: VIEW, rows: [
  row('l1', "تجریش", "کهریزک", 29, '7长客七节列车', 80, [0, 15, 14], 2, 1.3, 1.0),
  row('l1p', "شاهد - باقرشهر", "شهر پرند", 4, '7长客七节列车', 120, [0, 1, 3], 2, 1.3, 1.0),
  row('l2', "فرهنگسرا", "صادقیه", 22, '7长客七节列车', 80, [0, 11, 11], 2, 1.3, 1.0),
  row('l3', "قائم", "آزادگان", 25, '7长客七节列车', 80, [0, 11, 14], 2, 1.3, 1.0),
  row('l4', "شهید کلاهدوز", "علامه جعفری", 20, '7长客七节列车', 80, [0, 13, 7], 2, 1.3, 1.0),
  row('l4m', "بیمه", "فرودگاه مهرآباد ترمینال‌های ۴ و ۶", 3, '4四节短列车', 80, [0, 1, 2], 2, 1.3, 1.0),
  row('l6', "شهدای دولت‌آباد", "شهید آرمان علی‌وردی (کوهسار)", 26, '7长客七节列车', 80, [0, 20, 6], 2, 1.3, 1.0),
  row('l7', "ورزشگاه تختی", "میدان کتاب", 22, '7长客七节列车', 80, [0, 18, 4], 2, 1.3, 1.0)
] })

test('四条线和一条支线地图只画一股，4 号线机场支线推不出开门侧，都先只能看；1、2 号线能开', () => {
  const reasons = (line: string) => viewReasonsOf(pack, network, line).map(({ kind }) => kind)
  assert.deepEqual(Object.keys(pack.lines).filter((line) => reasons(line).includes('one-track')).sort(), ONE_TRACK)
  assert.deepEqual([reasons('l4m'), reasons('l1'), reasons('l2')], [['doors'], [], []])
  assert.deepEqual(['l1', 'l2'].map((line) => { const { inferred, unknown } = sideCounts(files.doors, network, line); return [inferred, unknown] }), [[15, 14], [11, 11]])
})

test('3 号线那处折角两个方向各登一条，度数和线网算的一样', () => {
  const corners = pack.extract.corners ?? []
  assert.deepEqual(corners.map(({ relation, turnDeg }) => [network.routes.find((route) => route.relation === relation)?.line, turnDeg]), [['l3', 61.4], ['l3', 61.4]])
  assert.ok(network.routes.filter(({ line }) => line === 'l3').every(({ checks }) => checks.sharpestTurnDeg === 61.4))
  assert.ok(network.routes.filter(({ line }) => line !== 'l3').every(({ checks }) => checks.sharpestTurnDeg <= 60))
})

test('5 号线不收；机场支线还没开的瓦万站写在没收里', () => {
  assert.equal(network.lines.some(({ id }) => id === 'l5'), false)
  assert.ok(pack.lines['l1p']?.missing?.some(({ what }) => what.includes('瓦万')))
  assert.equal(partialNoteOf(pack.lines['l1'] ?? assert.fail()), null)
})

test('站名保留波斯文原文，中文是译名，标推定', () => {
  assert.ok(network.stations.every(({ name }) => /[\u0600-\u06ff]/.test(name.local ?? '')))
})
