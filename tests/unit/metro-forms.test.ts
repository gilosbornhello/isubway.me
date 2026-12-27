import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { berthKindOf, FORM_CONFIG, formProblems, formSourceOf, platformFormOf } from '../../src/line/metro-forms.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork

test('523 个分线站各有一种站台形式和来源；没登记的未知，不猜', () => {
  assert.deepEqual(formProblems(FORM_CONFIG, network), [])
  assert.equal(network.lines.reduce((sum, { stations }) => sum + stations.length, 0), 523)
  for (const [station, form] of [['11/huaqiao', 'side'], ['3/north-jiangyang-road', 'side'], ['7/huamu-road', 'island'], ['9/caolu', 'island'], ['17/hongqiao-railway-station', 'island'], ['10/hangzhong-road', 'island'], ['18/longyang-road', 'island'], ['18/yuqiao', 'side'], ['11/caoyang-road', 'stacked'], ['14/caoyang-road', 'mixed'], ['6/gangcheng-road', 'mixed'], ['4/nanpu-bridge', 'stacked'], ['pujiang/shendu-highway', 'mixed'], ['pujiang/huizhen-road', 'island'], ['pujiang/sanlu-highway', 'side']] as const) {
    const fact = platformFormOf(station)
    assert.deepEqual([fact.form, fact.level], [form, 'public'], station)
    assert.match(formSourceOf(fact.source ?? '').url, /^https:/)
  }
  assert.deepEqual(platformFormOf('1/将来的站'), { form: 'unknown', level: 'unknown', source: null })
})

test('岛还是侧由形式和开门侧一起定：开右的岛、开左的侧都认得；又有岛又有侧的分方向', () => {
  const cases = [
    ['7-meilan-lake-to-huamu-road', '7/huamu-road', 'right', 'island'], ['17-hongqiao-railway-station-to-xicen', '17/hongqiao-railway-station', 'right', 'island'],
    ['18-hangtou-to-kangwen-road', '18/yuqiao', 'left', 'side'], ['11-huaqiao-to-disney-resort', '11/caoyang-road', 'left', 'side'],
    ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3/north-jiangyang-road', 'left', 'side'],
    ['14-fengbang-to-guiqiao-road', '14/caoyang-road', 'left', 'island'], ['14-guiqiao-road-to-fengbang', '14/caoyang-road', 'right', 'side'],
    // 同一座站往另一头开右，停的是侧式站台；登记过的几趟开右却停在岛上
    ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3/baoshan-road', 'right', 'side'], ['3-north-jiangyang-road-to-shanghai-south-railway-station', '3/baoshan-road', 'right', 'island'],
    ['10-hongqiao-railway-station-to-jilong-road', '10/longxi-road', 'right', 'island'], ['11-north-jiading-to-disney-resort', '11/jiading-xincheng', 'right', 'island'],
    // 港城路：中间的岛两边是 6 号线终到和 10 号线往基隆路，各自往回开时停外面的侧式站台
    ['6-oriental-sports-center-to-gangcheng-road', '6/gangcheng-road', 'right', 'island'], ['6-gangcheng-road-to-oriental-sports-center', '6/gangcheng-road', 'right', 'side'],
    ['10-hangzhong-road-to-jilong-road', '10/gangcheng-road', 'right', 'island'], ['10-jilong-road-to-hangzhong-road', '10/gangcheng-road', 'right', 'side'],
    ['16-longyang-road-to-dishui-lake', '16/longyang-road', null, null], ['pujiang-huizhen-road-to-shendu-highway', 'pujiang/shendu-highway', 'both', null], ['x', '1/将来的站', 'left', null],
  ] as const
  for (const [route, station, side, kind] of cases) assert.equal(berthKindOf(route, station, side), kind, `${route} ${station}`)
})

test('坏资料早报：少一座站、写了两次、站名写错、来源不对', () => {
  type Raw = { lines: Record<string, { source: string; island: string[]; side: string[] }>; rightIsland: { station: string }[] }
  const spoil = (change: (raw: Raw) => void): string => { const raw = structuredClone(FORM_CONFIG) as Raw; change(raw); return formProblems(raw, network).join() }
  assert.match(spoil((raw) => { raw.lines['1']?.island.pop() }), /没有写/)
  assert.match(spoil((raw) => { const line = raw.lines['1']; if (line) line.side.push(...line.island.slice(0, 1)) }), /写了两次/)
  assert.match(spoil((raw) => { raw.lines['1']?.side.push('没有这站') }), /没有车站/)
  assert.match(spoil((raw) => { const line = raw.lines['1']; if (line) line.source = 'x' }), /来源/)
  assert.match(spoil((raw) => { const [item] = raw.rightIsland; if (item) item.station = '1/xujiahui' }), /不停/)
})
