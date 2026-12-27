import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sideCounts } from '../../src/line/city-pack.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 利雅得。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const ALL = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']
const { files, pack, network } = testCityRows('riyadh', { transfers: [10, 1], viewOnly: ALL, rows: [
  row('r1', "ساب", "الدار البيضاء", 25, '4Inspiro（4 节）', 80, [0, 0, 25], 2, 1.3, 1.2),
  row('r2', "جامعة الملك سعود", "استاد الملك فهد", 15, '2Inspiro（2 节）', 80, [0, 0, 15], 2, 1.3, 1.2),
  row('r3', "طريق جدة", "خشم العان", 22, '2Innovia Metro 300', 80, [0, 9, 13], 2, 1.3, 1.0),
  row('r4', "مركز الملك عبدالله المالي", "المطار الصالة 1-2", 9, '2Alstom Metropolis', 80, [0, 0, 9], 2, 1.3, 1.0),
  row('r5', "وزارة التعليم", "المتحف الوطني", 12, '2Alstom Metropolis', 80, [0, 0, 12], 2, 1.3, 1.0),
  row('r6', "مركز الملك عبدالله المالي", "النسيم", 11, '2Alstom Metropolis', 80, [0, 0, 11], 2, 1.3, 1.0)
] })

test('六条线都因为开门侧不够一半先只能看；1、5 号线地图还把两个方向画成一条', () => {
  assert.deepEqual(ALL.map((line) => pack.lines[line]?.viewReason?.kind), ALL.map(() => 'doors'))
  assert.deepEqual(ALL.filter((line) => pack.lines[line]?.drawnAsOne !== undefined), ['r1', 'r5'])
})

test('只有 3 号线九座高架站推得出开门侧：苏尔塔纳开左，其余八座开右', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[] }[]> } // cityProblems 已核对
  assert.deepEqual(ALL.map((line) => sideCounts(files.doors, network, line).inferred), [0, 0, 9, 0, 0, 0])
  assert.deepEqual((lines['r3'] ?? []).filter(({ side }) => side === 'left').flatMap(({ stations }) => stations), ['r3/sultanah'])
})

test('站名保留阿拉伯文原文，中文是译名，标推定', () => {
  assert.ok(network.stations.every(({ name }) => /[\u0600-\u06ff]|^STC$/.test(name.local ?? '')))
})
