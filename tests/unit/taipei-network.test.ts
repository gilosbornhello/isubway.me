import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 台北。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { files, network, pack } = testCityRows('taipei', { transfers: [22, 0], viewOnly: ['br'], rows: [
  row('r', "廣慈/奉天宮", "淡水", 28, '6C381', 80, [24, 4, 0], 4, 1.3, 1),
  row('rx', "北投", "新北投", 2, '3C371', 25, [0, 1, 1], 2, 1.3, 1),
  row('g', "新店", "松山", 19, '6C371', 80, [16, 3, 0], 4, 1.3, 1),
  row('gx', "七張", "小碧潭", 2, '3C371', 65, [0, 2, 0], 2, 1.3, 1),
  row('o', "南勢角", "迴龍", 21, '6C371', 80, [16, 5, 0], 2, 1.3, 1),
  row('ol', "南勢角", "蘆洲", 17, '6C371', 80, [14, 3, 0], 2, 1.3, 1),
  row('bl', "頂埔", "南港展覽館", 23, '6C321', 80, [16, 7, 0], 4, 1.3, 1),
  row('br', "動物園", "南港展覽館", 24, '4APM 256', 70, [21, 3, 0], 2, 2.35, 1)
] })

test('文湖线走在两条水泥路面上，没有钢轨：供电轨兼导向，无人驾驶，先只能看', () => {
  const line = pack.lines['br'], { lines } = files.power as { lines: Record<string, { value: string }> } // cityProblems 已核对
  assert.deepEqual([line?.gaugeMm.value, line?.automation.value, line?.viewReason?.kind, lines['br']?.value], [1880, 4, 'vehicle', 'guide-rail'])
  assert.deepEqual(Object.keys(lines).filter((id) => lines[id]?.value !== 'third-rail'), ['br'])
})

test('两条支线各两座站，用三节的车；广慈/奉天宫站是 2026-08-30 开的', () => {
  for (const id of ['rx', 'gx']) assert.equal(pack.lines[id]?.stationOrder.value?.length, 2, id)
  assert.deepEqual(pack.lines['r']?.openings.filter(({ stations }) => stations.includes('廣慈/奉天宮')).map(({ value }) => value), ['2026-08-30'])
})

test('小碧潭支线最高速度两处写法不同：写未知，两种都列着', () => {
  const fact = pack.lines['gx']?.maxSpeedKmh
  assert.deepEqual([fact?.value, fact?.claims?.map(({ value }) => value)], [null, [80, 65]])
  assert.ok(network.lines.some(({ id }) => id === 'gx'))
})

test('北投的门：往淡水靠左行车，开左门；去新北投停 4 号站台，开右门，两种说法都列着', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[]; routes: string[]; claims?: { side: string }[] }[]> } // cityProblems 已核对
  const at = (line: string, route: string) => lines[line]?.find(({ stations, routes }) => stations.includes(`${line}/beitou`) && routes.includes(route))
  assert.equal(at('r', 'r-guangci-fengtian-temple-to-tamsui')?.side, 'left')
  const out = at('rx', 'rx-beitou-to-xinbeitou')
  assert.deepEqual([out?.side, out?.claims?.map(({ side }) => side)], ['right', ['right', 'left']])
})

test('永安市场上下两层：往回龙、芦洲在上层开右门，往南势角在下层开左门', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; routes?: string[]; stations: string[] }[]> } // cityProblems 已核对
  for (const [line, far] of [['o', 'huilong'], ['ol', 'luzhou']] as const) {
    const sides = (lines[line] ?? []).filter(({ stations }) => stations.includes(`${line}/yongan-market`))
    const side = (route: string) => sides.find(({ routes }) => routes?.includes(route))?.side
    assert.deepEqual([side(`${line}-nanshijiao-to-${far}`), side(`${line}-${far}-to-nanshijiao`)], ['right', 'left'])
  }
})
