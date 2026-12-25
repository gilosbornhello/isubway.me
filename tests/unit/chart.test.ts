import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Advice, ScoreReason } from '../../src/core/index.ts'
import type { ReasonDetail } from '../../src/core/score.ts'
import { score } from '../../src/core/index.ts'
import { tipOf } from '../../src/ui/advice.ts'
import { type CurveSample, limitKnown, limitPath, pickLabels, readAt, thin, topOf } from '../../src/ui/curve.ts'
import { curveOf } from '../../src/ui/result.ts'
import { resultText } from '../../src/ui/text.result.zh.ts'
import { line } from '../helpers/autodriver.ts'
import { driveTrip, TRIP_NAMES } from '../reference/replays/trips.ts'

const at = (m: number, speedKmh: number, limitKmh: number | null = 60, handle = 0): CurveSample => ({ m, speedKmh, limitKmh, handle, atS: m / 10 })
const same = (value: number): number => value

test('抽稀：40 站长行程只剩几千点，尖峰、低谷和首末都在', () => {
  const long = Array.from({ length: 60_000 }, (_, i) => at(i, i === 31_234 ? 99 : i === 41_111 ? 0 : 50))
  const few = thin(long, 500)
  assert.ok(few.length <= 2000 && few.length > 500, String(few.length))
  assert.deepEqual([few[0], few.at(-1)], [long[0], long.at(-1)])
  assert.ok(few.some(({ speedKmh }) => speedKmh === 99) && few.some(({ m, speedKmh }) => m === 41_111 && speedKmh === 0))
  assert.ok(few.every(({ m }, i) => i === 0 || m >= (few[i - 1]?.m ?? 0)), '次序不乱')
})

test('读数：两点之间插值，限速和手柄取前一点；没开到的地方没有读数', () => {
  const samples = [at(0, 0), at(10, 20, 60, 500), at(20, 40, 45, -300)]
  assert.deepEqual(readAt(samples, 15), { m: 15, speedKmh: 30, limitKmh: 60, handle: 500, atS: 1.5 })
  assert.equal(readAt(samples, 20)?.limitKmh, 45)
  assert.equal(readAt(samples, 21), null)
  assert.equal(readAt([], 0), null)
})

test('允许速度画成台阶；未知的一段断开；全都未知就一笔不画', () => {
  assert.equal(limitPath([at(0, 0, 60), at(10, 0, 60), at(20, 0, 45), at(30, 0, 45)], same, same), 'M0.00 60.00H20.00V45.00H30.00')
  assert.equal(limitPath([at(0, 0, 60), at(10, 0, null), at(20, 0, 80), at(30, 0, 80)], same, same), 'M0.00 60.00H10.00M20.00 80.00H30.00')
  const unknown = [at(0, 0, null), at(10, 30, null)]
  assert.deepEqual([limitPath(unknown, same, same), limitKnown(unknown), limitKnown([at(0, 0), at(1, 0, null)]), limitKnown([at(0, 0)])], ['', 'none', 'some', 'all'])
  assert.ok(resultText.chart.limitMissing.none.includes('限速未知'))
  assert.equal(topOf([at(0, 81)]), 100)
})

test('站名挤不下就少写，两头总在，写出来的互不相叠', () => {
  for (const count of [2, 3, 12, 40]) {
    const places = Array.from({ length: count }, (_, i) => i / (count - 1)), widths = places.map((_, i) => 0.06 + (i % 4) * 0.02), picked = pickLabels(places, widths)
    assert.ok(picked.includes(0) && picked.includes(count - 1))
    const boxes = picked.map((i) => { const w = widths[i] ?? 0, left = Math.max(0, Math.min(1 - w, (places[i] ?? 0) - w / 2)); return [left, left + w] as const })
    boxes.forEach(([left], i) => assert.ok(i === 0 || left >= (boxes[i - 1]?.[1] ?? 0) - 1e-9, `${count} 站第 ${i} 个`))
  }
  assert.deepEqual(pickLabels([], []), [])
})

const stops = line.stations.map(({ id, name, stopM }) => ({ m: stopM, station: id, name: name.zh, errorM: null }))

test('真开出来的行程：建议都写得成句子，数都合理', () => {
  for (const name of TRIP_NAMES) {
    const trip = driveTrip(name), { advice } = score(trip.events, trip.samples, line)
    if (!advice) continue
    const words = resultText.tip(tipOf(advice, curveOf(trip.samples), stops))
    assert.doesNotMatch(words, /undefined|NaN|Infinity|null/, `${name}：${words}`)
  }
})

/** 参与建议的每一种原因，键少写一个就过不了类型检查 */
const DETAILS: Readonly<Record<ReasonDetail['code'], readonly [Advice['code'] | null, ReasonDetail]>> = {
  stoppedOver: ['over', { code: 'stoppedOver', values: { errorM: 0.2 } }], overrideOpened: ['over', { code: 'overrideOpened', values: { errorM: 0.8 } }], missed: ['over', { code: 'missed', values: { errorM: 2 } }],
  stoppedShort: ['short', { code: 'stoppedShort', values: { errorM: -0.2 } }], realigned: ['short', { code: 'realigned', values: { errorM: 0, firstErrorM: -1 } }],
  harshStop: ['harsh', { code: 'harshStop', values: { decelMs2: 0.7 } }], rebraking: ['rebraking', { code: 'rebraking', values: { count: 5 } }],
  serviceBrake: ['overspeed', { code: 'serviceBrake', values: { count: 1, atM: 12000, codeKmh: 65 } }], overspeedEmergency: ['overspeed', { code: 'overspeedEmergency', values: { count: 1, atM: 12000 } }],
  overspeedLamp: ['overspeed', { code: 'overspeedLamp', values: { seconds: 2 } }], late: ['late', { code: 'late', values: { deltaS: 20, topKmh: 50 } }],
  wrongSide: ['doors', { code: 'wrongSide', values: { count: 1 } }], openedMoving: ['doors', { code: 'openedMoving', values: { count: 1 } }], closedEarly: ['doors', { code: 'closedEarly', values: { count: 1 } }],
  notReached: [null, { code: 'notReached', values: {} }], noCoast: [null, { code: 'noCoast', values: { count: 1 } }], manualEmergency: [null, { code: 'manualEmergency', values: { count: 1, atM: 0 } }], early: [null, { code: 'early', values: { deltaS: -9 } }],
}

test('七类建议、每种原因代码都有文案；没有曲线时也说得通', () => {
  const seen = new Set<string>(), curve = curveOf(driveTrip('ideal').samples)
  for (const [code, detail] of Object.values(DETAILS)) {
    if (!code) continue
    const reason: ScoreReason = { ...detail, item: 'stop', station: 1, points: 5 }
    for (const samples of [curve, []]) {
      const words = resultText.tip(tipOf({ code, points: 5, reason }, samples, stops))
      assert.match(words, /。$/)
      assert.doesNotMatch(words, /undefined|NaN|Infinity|null/, words)
    }
    seen.add(code)
  }
  assert.equal(seen.size, 7)
})

test('建议里的数和手算相符', () => {
  // 80 km/h 进站，离停车点 200 米才制动：七成要 352.7 米，晚了约 153 米
  const near = [...stops.slice(0, 1), { m: 1000, station: 'b', name: '乙站', errorM: null }].map((stop, i) => (i ? stop : { ...stop, m: 0 }))
  const late = Array.from({ length: 1001 }, (_, m) => at(m, m < 800 ? 80 : 80 * Math.sqrt((1000 - m) / 200), 80, m < 800 ? 300 : -1000))
  const over = tipOf({ code: 'over', points: 15, reason: { code: 'stoppedOver', values: { errorM: 0.2 }, item: 'stop', station: 1, points: 15 } }, late, near)
  assert.ok(over.code === 'over' && over.station === '乙站' && over.percent === 70 && Math.abs((over.lateM ?? 0) - 152.7) < 2, JSON.stringify(over))
  const fast = Array.from({ length: 1001 }, (_, m) => at(m, 65, m < 600 ? 80 : 45))
  const drop = tipOf({ code: 'overspeed', points: 8, reason: { code: 'overspeedLamp', values: { seconds: 2 }, item: 'speed', points: 8 } }, fast, near)
  assert.deepEqual(drop, { code: 'overspeed', station: '乙站', aheadM: 400, limitKmh: 45, earlierM: 170, isDrop: true })
})
