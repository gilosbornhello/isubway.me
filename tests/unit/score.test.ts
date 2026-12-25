import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CodeKmh, SimEvent } from '../../src/core/index.ts'
import type { Sample } from '../../src/core/replay.ts'
import { MAX_POINTS, score, type ScoreCard, type ScoreItem } from '../../src/core/score.ts'
import { line } from '../helpers/autodriver.ts'

// 评分规则逐条和逐个边界：docs/01 第 5 节

type Event<T extends SimEvent['type']> = SimEvent & { type: T }
type Arrival = Partial<Omit<Event<'arrived'>, 'type' | 'station'>>

const RUN_TICKS = [0, 110 * 50, 100 * 50]
const DEPARTED = [0, 1000, 10_000]
const onTime = (station: number, lateTicks = 0) => DEPARTED[station]! + RUN_TICKS[station]! + lateTicks // 只有 1、2 两站

const arrive = (station: number, change: Arrival = {}): SimEvent =>
  ({ type: 'arrived', tick: onTime(station), station, errorM: 0, decelAtStop: 0.3, realigned: false, ...change })
const depart = (to: number): SimEvent => ({ type: 'departed', tick: DEPARTED[to]!, station: to - 1 }) // 同上
const marker = (station: number): SimEvent => ({ type: 'marker', tick: onTime(station) - 1500, station, distance: 350 })
const open = (station: number, override = false): SimEvent => ({ type: 'doorOpened', tick: onTime(station) + 160, station, override })
const FINISHED: SimEvent = { type: 'finished', tick: onTime(2) + 160 }

/** 一趟没有失分的车。first、second 换掉两站的到站情况，extra 是另外发生的事 */
function trip({ first = [arrive(1), open(1)], second = [arrive(2), open(2)], extra = [], samples = [] }: {
  first?: SimEvent[]; second?: SimEvent[]; extra?: SimEvent[]; samples?: Sample[]
} = {}): ScoreCard {
  const events = [depart(1), marker(1), ...first, depart(2), marker(2), ...second, FINISHED, ...extra]
  const card = score(events.sort((a, b) => a.tick - b.tick), samples, line)
  checkSums(card)
  return card
}

function checkSums(card: ScoreCard) {
  const items = Object.keys(MAX_POINTS) as ScoreItem[] // 键就是五项
  assert.equal(card.total, items.reduce((sum, item) => sum + card.items[item], 0))
  for (const item of items) {
    const points = card.items[item]
    assert.ok(Number.isInteger(points) && points >= 0 && points <= MAX_POINTS[item])
    const lost = card.reasons.filter((reason) => reason.item === item).reduce((sum, reason) => sum + reason.points, 0)
    assert.ok(Math.abs(MAX_POINTS[item] - lost - points) <= 0.5 + 1e-6, '原因合起来就是失分')
  }
}

const near = (actual: number | undefined, expected: number) => assert.ok(Math.abs((actual ?? NaN) - expected) < 1e-6, `${actual} 应为 ${expected}`)
const lostBy = (card: ScoreCard, code: string) => card.reasons.filter((reason) => reason.code === code).reduce((sum, reason) => sum + reason.points, 0)
const codes = (card: ScoreCard) => card.reasons.map((reason) => reason.code)

/** 从 fromTick 起每 5 步一个采样，每段为 [手柄, 采样数, 速度 km/h, 速度码] */
function samplesOf(fromTick: number, parts: [handle: number, count: number, kmh?: number, codeKmh?: CodeKmh][]): Sample[] {
  const list: Sample[] = []
  for (const [handle, count, kmh = 40, codeKmh = 80] of parts) {
    for (let i = 0; i < count; i++) list.push({ tick: fromTick + list.length * 5, x: 12_000, v: kmh / 3.6, a: 0, handle, codeKmh })
  }
  return list
}
const approach = (handles: number[], station = 1) => samplesOf(onTime(station) - 1000, handles.map((handle) => [handle, 2]))

test('没有失分：100 分，没有原因，也没有建议', () => {
  const card = trip()
  assert.deepEqual(card, { items: { stop: 30, smooth: 25, speed: 25, schedule: 10, doors: 10 }, total: 100, medal: 'gold', isFinished: true, reasons: [], advice: null })
  assert.equal(Object.values(MAX_POINTS).reduce((a, b) => a + b), 100)
})

for (const [errorM, lost] of [[0.1, 0], [-0.1, 0], [0.1 + 1e-12, 0], [0.175, 1.5], [-0.175, 1.5], [0.25, 3], [-0.25, 3], [0.25 + 1e-12, 3], [0.26, 15], [-0.26, 15]] as const) {
  test(`停准：误差 ${errorM} m 失 ${lost} 分`, () => {
    const card = trip({ first: [arrive(1, { errorM }), open(1)] })
    near(lostBy(card, errorM > 0 ? 'stoppedOver' : 'stoppedShort'), lost)
    assert.equal(card.reasons.length, lost > 0 ? 1 : 0)
    if (lost > 0) assert.deepEqual([card.reasons[0]?.station, card.reasons[0]?.values], [1, { errorM }])
  })
}

test('停准：补对标取最后一次的误差，再乘 0.7；减速度和到站时刻也取最后一次', () => {
  const short = arrive(1, { errorM: -3, decelAtStop: 0.9, tick: onTime(1) - 400 })
  const card = trip({ first: [short, arrive(1, { errorM: 0.25, realigned: true }), open(1)] })
  assert.deepEqual(codes(card), ['realigned'])
  near(card.reasons[0]?.points, 15 - 15 * 0.8 * 0.7)
  assert.deepEqual(card.reasons[0]?.values, { errorM: 0.25, firstErrorM: -3 })
  assert.equal(card.advice?.code, 'short')
  const twoStations = trip({ first: [arrive(1, { realigned: true }), open(1)], second: [arrive(2, { realigned: true }), open(2)] })
  assert.equal(twoStations.items.stop, 21)
})

test('停准：授权开门得 0，补过对标也一样', () => {
  for (const realigned of [false, true]) {
    const card = trip({ first: [arrive(1, { errorM: 0.8, realigned }), open(1, true)] })
    assert.deepEqual([card.items.stop, codes(card)], [15, ['overrideOpened']])
  }
})

test('越站：该站停准为 0；没到的站拿不到停准、平稳和准点的分', () => {
  const missed: SimEvent[] = [
    { type: 'missed', tick: onTime(1), station: 1, errorM: 1.6, kmh: 30 }, { type: 'failed', tick: onTime(1), reason: 'missed' },
  ]
  const card = score([depart(1), marker(1), ...missed], [], line)
  checkSums(card)
  assert.deepEqual(card.items, { stop: 0, smooth: 15, speed: 25, schedule: 0, doors: 10 })
  assert.deepEqual([card.isFinished, card.total, card.medal, card.advice?.code], [false, 50, null, 'over'])
  assert.deepEqual(card.reasons[0], { item: 'stop', station: 1, points: 15, code: 'missed', values: { errorM: 1.6 } })
})

for (const [decelAtStop, lost] of [[0.35, 0], [0.625, 2.5], [0.9, 5], [1.3, 5]] as const) {
  test(`平稳：停下时 ${decelAtStop} m/s²，这一站 5 分里失 ${lost}`, () => {
    const card = trip({ second: [arrive(2, { decelAtStop }), open(2)] })
    near(lostBy(card, 'harshStop'), lost)
    if (lost > 0) assert.deepEqual([card.reasons[0]?.station, card.reasons[0]?.values], [2, { decelMs2: decelAtStop }])
  })
}

test('反复制动：减小和增大都满 10 个百分点才算一次', () => {
  const twice = [-500, -400, -500, -400, -500] // 已用掉不扣的两次
  for (const [tail, count] of [[[-400, -500], 3], [[-401, -500], 2], [[-400, -499], 2], [[-450, -400, -450, -500], 3], [[0, -100], 3]] as const) {
    const card = trip({ samples: approach([...twice, ...tail]) })
    assert.equal(lostBy(card, 'rebraking'), (count - 2) * 2, `${tail}`)
    if (count > 2) assert.deepEqual([card.reasons[0]?.station, card.reasons[0]?.values], [1, { count }])
  }
})

test('反复制动：每站各有两次不扣，两站合计最多扣 10 分', () => {
  const swing = (times: number) => [-500, ...Array.from({ length: times }, () => [-300, -500]).flat()]
  const both = (a: number, b: number) => trip({ samples: [...approach(swing(a), 1), ...approach(swing(b), 2)] })
  assert.equal(lostBy(both(2, 2), 'rebraking'), 0)
  assert.equal(lostBy(both(3, 4), 'rebraking'), 6)
  const worst = both(9, 9)
  assert.deepEqual([lostBy(worst, 'rebraking'), worst.items.smooth], [10, 15])
})

test('反复制动：过 350 米标之前的、停着时拉手柄的不算', () => {
  const swings = Array.from({ length: 9 }, (_, i) => i % 2 ? -200 : -600)
  assert.equal(lostBy(trip({ samples: samplesOf(2000, swings.map((handle) => [handle, 2])) }), 'rebraking'), 0)
  const halted = approach(swings).map((sample) => ({ ...sample, v: 0 }))
  assert.equal(lostBy(trip({ samples: halted }), 'rebraking'), 0)
})

test('惰行：牵引到制动之间满 1 秒不扣，不足就扣 1 分，最多 5 分', () => {
  const run = (coast: number, times = 1) => trip({ samples: samplesOf(2000, Array.from({ length: times }, (): [number, number][] => [[600, 3], [0, coast], [-300, 3]]).flat()) })
  assert.equal(lostBy(run(10), 'noCoast'), 0) // 10 个采样就是 1 秒
  assert.equal(lostBy(run(9), 'noCoast'), 1)
  assert.equal(lostBy(run(0), 'noCoast'), 1)
  assert.deepEqual([lostBy(run(0, 8), 'noCoast'), run(0, 8).items.smooth], [5, 20])
  const viaStop = samplesOf(2000, [[600, 3], [0, 2, 0], [-1000, 3, 0]])
  assert.equal(lostBy(trip({ samples: viaStop }), 'noCoast'), 0) // 停着时拉制动不算
})

const over = (tick: number): SimEvent => ({ type: 'overspeed', tick, x: 12_801, kmh: 66, codeKmh: 65 })
const brake = (tick: number, level: 'service' | 'emergency' = 'service'): SimEvent => ({ type: 'intervention', tick, level, x: 12_801 })

test('守限速：自动制动每次 8 分，紧急制动每次 25 分，不低于 0', () => {
  const service = trip({ extra: [over(3000), brake(3000), over(4000), brake(4000)] })
  assert.deepEqual([service.items.speed, codes(service)], [9, ['serviceBrake']])
  assert.deepEqual(service.reasons[0]?.values, { count: 2, atM: 12_801, codeKmh: 65 })
  const manual = trip({ extra: [brake(3000, 'emergency')] })
  assert.deepEqual([manual.items.speed, codes(manual), manual.advice], [0, ['manualEmergency'], null])
  const many = trip({ extra: [1, 2, 3, 4, 5].flatMap((i) => [over(i * 1000 + 1000), brake(i * 1000 + 1000)]) })
  assert.deepEqual([many.items.speed, many.total], [0, 75])
})

test('守限速：超速引起的紧急制动单独记', () => {
  const card = trip({ extra: [over(3000), brake(3000), brake(3200, 'emergency')], samples: samplesOf(3005, [[0, 60, 90]]) })
  assert.equal(card.items.speed, 0)
  assert.ok(codes(card).includes('overspeedEmergency'))
  assert.equal(card.advice?.code, 'overspeed')
})

test('守限速：超速灯累计每满 1 秒扣 1 分，恰好等于限速不亮', () => {
  const lamp = (parts: [number, number, number, CodeKmh][]) => lostBy(trip({ samples: samplesOf(2000, parts) }), 'overspeedLamp')
  assert.equal(lamp([[0, 9, 80.01, 80]]), 0)
  assert.equal(lamp([[0, 10, 80.01, 80]]), 1)
  assert.equal(lamp([[0, 29, 66, 65]]), 2)
  assert.equal(lamp([[0, 5, 66, 65], [0, 20, 60, 65], [0, 5, 66, 65]]), 1)
  assert.equal(lamp([[0, 50, 80, 80]]), 0)
})

for (const [lateS, lost] of [[5, 0], [-5, 0], [5.02, 0.004], [17.5, 2.5], [-17.5, 2.5], [30, 5], [-30, 5], [60, 5]] as const) {
  test(`准点：差 ${lateS} 秒，这一站 5 分里失 ${lost}`, () => {
    const card = trip({ first: [arrive(1, { tick: onTime(1, Math.round(lateS * 50)) }), open(1)] })
    near(lostBy(card, lateS > 0 ? 'late' : 'early'), lost)
    assert.equal(card.advice?.code ?? null, lost > 0 && lateS > 0 ? 'late' : null) // 早到没有对应的建议
  })
}

test('准点：晚点带上区间最高车速', () => {
  const card = trip({ first: [arrive(1, { tick: onTime(1, 1000) }), open(1)], samples: samplesOf(2000, [[0, 3, 41], [0, 3, 52.5], [0, 3, 30]]) })
  const [reason] = card.reasons
  assert.ok(reason?.code === 'late')
  assert.equal(reason.values.deltaS, 20)
  near(reason.values.topKmh, 52.5)
})

const refuse = (reason: Event<'doorRefused'>['reason'], station = 1): SimEvent => ({ type: 'doorRefused', tick: 5000 * station, station, request: 'openLeft', reason })
const close = (station: number, early: boolean): SimEvent => ({ type: 'doorClosing', tick: 9000, station, early })

test('车门：错侧 5 分，过早 3 分，提前关门 2 分，其余被拒不扣，不低于 0', () => {
  const card = trip({ extra: [refuse('wrongSide'), refuse('moving'), close(1, true), close(0, false)] })
  assert.deepEqual([card.items.doors, codes(card)], [0, ['wrongSide', 'openedMoving', 'closedEarly']])
  assert.equal(trip({ extra: [refuse('moving'), refuse('moving')] }).items.doors, 4)
  assert.equal(trip({ extra: [refuse('notAligned'), refuse('notAvailable')] }).items.doors, 10)
  const many = trip({ extra: [refuse('wrongSide'), refuse('wrongSide'), refuse('wrongSide', 2)] })
  assert.equal(many.items.doors, 0)
  assert.deepEqual(many.reasons.map(({ station, points }) => [station, points]), [[1, 10]]) // 扣完为止
  const split = trip({ extra: [refuse('moving'), refuse('moving', 2)] })
  assert.deepEqual(split.reasons.map(({ station, values }) => [station, values]), [[1, { count: 1 }], [2, { count: 1 }]])
})

test('奖章：90、75、60 分起', () => {
  const service = [over(3000), brake(3000)]
  const doors = [refuse('wrongSide'), refuse('wrongSide')]
  assert.deepEqual([trip({ extra: doors })].map(({ total, medal }) => [total, medal]), [[90, 'gold']])
  assert.deepEqual([trip({ extra: [...doors, close(1, true), ...service] })].map(({ total, medal }) => [total, medal]), [[82, 'silver']])
  const at = (extra: SimEvent[], first?: SimEvent[]) => { const { total, medal } = trip({ extra, first }); return [total, medal] }
  assert.deepEqual(at([refuse('wrongSide'), refuse('moving'), refuse('moving')]), [90, 'gold'])
  assert.deepEqual(at([brake(3000, 'emergency')]), [75, 'silver'])
  assert.deepEqual(at([brake(3000, 'emergency')], [arrive(1, { errorM: 0.8 }), open(1, true)]), [60, 'bronze'])
  assert.deepEqual(at([brake(3000, 'emergency'), close(1, true)], [arrive(1, { errorM: 0.8 }), open(1, true)]), [58, null])
})

test('建议：选失分最多的一类，同类两站相加', () => {
  const card = trip({ first: [arrive(1, { decelAtStop: 0.9 }), open(1)], second: [arrive(2, { decelAtStop: 0.9 }), open(2)], extra: [over(3000), brake(3000)] })
  assert.deepEqual(card.advice, { code: 'harsh', points: 10, reason: card.reasons[0] })
})

test('建议：失分相同时按规则表的顺序', () => {
  // 每一类都恰好失 4 分，依次去掉排在最前的一类
  const swing = [-500, ...Array.from({ length: 4 }, () => [-300, -500]).flat()]
  const four = {
    over: { errorM: 0.25 }, short: { errorM: -0.25 }, harsh: { decelAtStop: 0.35 + 0.55 * 0.6 }, late: { tick: onTime(1, 1000) },
  }
  const at = (change: Arrival) => trip({ first: [arrive(1, change), open(1)] }).advice?.code
  assert.deepEqual([at(four.over), at(four.short), at(four.harsh), at(four.late)], ['over', 'short', 'harsh', 'late'])
  const threes = { over: arrive(1, { errorM: 0.25 }), short: arrive(2, { errorM: -0.25 }) }
  assert.equal(trip({ first: [threes.over, open(1)], second: [threes.short, open(2)] }).advice?.code, 'over')
  // 停短 3 分对停下太冲 3 分；太冲、反复制动、超速灯、晚点、车门各 2 分
  const harsh = (points: number) => 0.35 + 0.55 * points / 5
  assert.equal(trip({ first: [arrive(1, { errorM: -0.25, decelAtStop: harsh(3) }), open(1)] }).advice?.code, 'short')
  const regrip = approach(swing.slice(0, 7), 1), lamp = samplesOf(2000, [[0, 20, 81]]), late = { tick: onTime(2, 750) }
  const rest = { samples: [...lamp, ...regrip], second: [arrive(2, late), open(2)], extra: [close(1, true)] }
  assert.equal(trip({ ...rest, first: [arrive(1, { decelAtStop: harsh(2) }), open(1)] }).advice?.code, 'harsh')
  assert.equal(trip(rest).advice?.code, 'rebraking')
  assert.equal(trip({ ...rest, samples: lamp }).advice?.code, 'overspeed')
  assert.equal(trip({ ...rest, samples: [] }).advice?.code, 'late')
  assert.equal(trip({ extra: rest.extra }).advice?.code, 'doors')
})
