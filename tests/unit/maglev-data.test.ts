import assert from 'node:assert/strict'
import { limitText } from '../../src/ui/text.metro-limits.zh.ts'
import { stationText } from '../../src/ui/text.stations.zh.ts'
import { weatherText } from '../../src/ui/text.metro-weather.zh.ts'
import { wayLine } from '../../src/ui/metro-auto.ts'
import { doorLine } from '../../src/ui/metro-doors.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { zonesOf } from '../../src/line/metro-traffic.ts'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroSim, startOf, type MetroCommand } from '../../src/core/metro.ts'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import { createLimitWatch } from '../../src/app/metro-limits-run.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { AUTO_PLAY, autoLevelOf } from '../../src/line/metro-cabs.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { fleetOf, fleetProblems, rulesOf, FLEET_CONFIG } from '../../src/line/metro-fleet.ts'
import { joinFacts } from '../../src/line/city-facts.ts'
import { lineNote } from '../../src/line/metro-drive.ts'
import { limitsOf } from '../../src/line/metro-limits.ts'
import { trainSoundOf } from '../../src/line/metro-sound.ts'
import { gripOf } from '../../src/line/metro-weather.ts'
import { soundOf, SILENT_MOMENT } from '../../src/audio/params.ts'
import { buildMaglev } from '../../tools/maglev.ts'
import { driveTrip, routes, tripOf } from './metro-limits.shared.ts'
import { EAST, open, pack, WEST } from './maglev.shared.ts'
import { gateSentence, powerSentence } from '../../src/ui/power-note.ts'
import { dialMaxKmh, needleAngle } from '../../src/world/gauges.ts'

// 磁浮线用真资料：生成的文件没过期、每个数有等级和出处、停车距离和手算相符、两个方向都能从头开到尾。

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}`, import.meta.url), 'utf8'))
const IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
const rules = () => rulesOf(fleetOf(EAST))

test('maglev.json 和 research/maglev.json 对得上，不是手改的', () => {
  const [research, network] = [read('research/maglev.json'), read('network.json')] as unknown as Parameters<typeof buildMaglev>
  assert.deepEqual(JSON.parse(JSON.stringify(buildMaglev(research, network))), pack)
})

test('车的每个数都有等级和出处；设计最高 430，现在限速 300', () => {
  assert.deepEqual(fleetProblems(joinFacts(FLEET_CONFIG, pack.files['metro-fleets'] ?? {}), open), [])
  const fleet = fleetOf(EAST)
  assert.equal(fleet.topKmh, 430)
  assert.ok(fleet.glide)
  for (const id of [EAST, WEST]) {
    const { rows } = limitsOf(id)
    assert.deepEqual(rows.map(([, kmh]) => kmh), [300, 225, 300])
    // 弯道限速是推的，不挂公开来源
    assert.ok(rows.every(([, kmh, , source]) => (kmh < 300) === (source === undefined)))
    assert.deepEqual(sidesOf(id, routes.route(id).info.stops.map(({ station }) => station)), id === EAST ? ['left', 'right'] : ['right', 'right'])
  }
})

/** 常用制动到底，加上阻力，逐小格积分：手算用的格子和仿真不同，算法也只用能量式 */
function byHandM(fromMs: number, ms2At: (v: number) => number): number {
  let sum = 0
  for (let v = fromMs; v > 0; v -= 0.01) sum += (v - 0.005) * 0.01 / ms2At(v - 0.005)
  return sum
}
const lerp = (table: readonly (readonly [number, number])[], v: number): number => {
  const i = Math.max(1, table.findIndex(([at]) => at >= v)), [a, x] = table[i - 1] ?? [0, 0], [b, y] = table[i] ?? [1, 0]
  return x + (y - x) * (v - a) / (b - a)
}
test('停车距离和手算相差不到 1%，从 100 km/h 一直到设计最高速', (t) => {
  const own = rules(), { glide } = own
  assert.ok(glide)
  for (const kmh of [100, 200, 300, 430]) for (const emergency of [false, true]) {
    const v = kmh / 3.6, sim = createMetroSim([0, 60_000], own, { ...startOf([0, 60_000]), stop: 1, door: 'closed', x: 1000, v, lift: 1, drive: emergency ? 0 : -own.serviceBrakeMs2 })
    const expected = byHandM(v, (at) => lerp(glide.resist, at) + (emergency ? lerp(glide.eddy, at) : own.serviceBrakeMs2))
    while (sim.snapshot().v > 0) sim.step({ ...IDLE, handle: emergency ? 0 : -1000, emergency })
    const wentM = sim.snapshot().x - 1000
    t.diagnostic(`${kmh} km/h ${emergency ? '紧急' : '常用'}：开出来 ${wentM.toFixed(1)} m，手算 ${expected.toFixed(1)} m`)
    assert.ok(Math.abs(wentM / expected - 1) < 0.01, `${kmh} ${emergency}：${wentM} 对 ${expected}`)
  }
})

test('手动两个方向都能从头开到尾：不超速、不触发防护，全程比公开的 490 秒稍慢', (t) => {
  for (const id of [EAST, WEST]) for (const assist of [false, true]) {
    const { seconds, interventions, fastestOverKmh, events } = driveTrip(tripOf(id), assist)
    t.diagnostic(`${id} ${assist ? '辅助进站' : '自己进站'}：${Math.round(seconds)} 秒`)
    assert.equal(interventions, 0)
    assert.ok(fastestOverKmh < 1, String(fastestOverKmh))
    assert.ok(events.some(({ type }) => type === 'doorOpened'))
    // 试开的司机一直压在限速下 3 到 6 km/h，只会比公开的慢，不会快
    assert.ok(seconds > 490 && seconds < 560, String(seconds))
  }
})

function driveAuto(id: string): { readonly seconds: number; readonly fastestKmh: number; readonly errorM: number; readonly refused: number } {
  const { plan, rules: own, limits } = tripOf(id), { lengthM } = fleetOf(id), quiet = () => undefined
  let fastestKmh = 0, errorM = Infinity, refused = 0, ms = 0
  const pilot = createAutoPilot({ level: autoLevelOf('maglev'), rules: own, play: AUTO_PLAY, stops: plan.stations.length, limits, lengthM }), watch = createLimitWatch({ mode: 'limits', plan, limits, lengthM, rules: own })
  const run = createMetroRun({
    plan, rules: own, pilot, watch, assist: false, sides: sidesOf(id, plan.stations), onPause: quiet, onView: quiet, onAssist: quiet,
    onEvent(event) { if (event.type === 'arrived') errorM = event.errorM; if (event.type === 'doorRefused' || event.type === 'endBrake') refused++ },
    onStep(now) { fastestKmh = Math.max(fastestKmh, now.v * 3.6) },
  })
  for (run.frame(0); ms < 1800_000 && !run.now.finished;) { ms += 100; run.frame(ms); if (pilot.ask(run.now)) pilot.confirm(ms + 1) }
  assert.ok(run.now.finished, `${id} 没开完`)
  return { seconds: run.now.timeS, fastestKmh, errorM, refused }
}
test('照平时的方式开：两个方向停准、开门，同样的输入每次一样', (t) => {
  for (const id of [EAST, WEST]) {
    const first = driveAuto(id), again = driveAuto(id)
    t.diagnostic(`${id}：${Math.round(first.seconds)} 秒，最高 ${first.fastestKmh.toFixed(1)} km/h，差 ${first.errorM.toFixed(2)} m`)
    assert.ok(Math.abs(first.errorM) <= 0.5 && first.fastestKmh <= 300.5 && first.fastestKmh > 290)
    assert.equal(first.refused, 0)
    assert.deepEqual(first, again)
  }
})

test('自由开：不管限速能推到设计最高速', () => {
  const own = rules(), sim = createMetroSim([0, 60_000], own)
  for (let i = 0; i < 50 * 20; i++) sim.step({ ...IDLE, door: i === 0 ? 'close' : 'none' })
  for (let i = 0; i < 50 * 300; i++) sim.step({ ...IDLE, handle: 1000 })
  const { v } = sim.snapshot()
  assert.ok(v * 3.6 > 420 && v * 3.6 <= 430.01, String(v * 3.6))
})

test('没有轮子：下雨不打滑，没有滚动声、接缝声、啸叫和逆变器声', () => {
  const route = routes.route(EAST), fleet = fleetOf(EAST), plan = { stopsM: route.info.stops.map(({ m }) => m) }
  assert.equal(gripOf('rain', route, plan, fleet), undefined)
  const train = trainSoundOf(fleet), heard = soundOf({ ...SILENT_MOMENT, isOver: false, speedMs: 83, tractionRatio: 1, curvature: 1 / 100, viaduct: 1 }, train)
  for (const key of ['rollLevel', 'beatHz', 'squealLevel', 'inverterLevel', 'bridgeLevel', 'airPressure'] as const) assert.equal(heard[key], 0, key)
  assert.ok(heard.motorLevel > 0 && heard.airLevel > 0.1 && heard.airLevel < 1)
})

test('速度表量到 450，针不顶头；页面写明没有接触网、手动开是游戏约定', () => {
  const { topKmh } = fleetOf(EAST), most = dialMaxKmh(topKmh)
  assert.equal(most, 450)
  assert.ok(needleAngle(topKmh, most) < needleAngle(most, most))
  assert.match(powerSentence('maglev'), /没有接触网，也没有第三轨/)
  assert.equal(gateSentence('maglev'), '站台门：2 站没有查到，没有画')
  assert.match(lineNote('maglev') ?? '', /手动开是游戏约定/)
})

test('说给玩家的话照磁浮自己的资料：开门依据写二手，间隔写公开，限速分清公开和推定', () => {
  for (const id of [EAST, WEST]) for (const { station } of routes.route(id).info.stops) assert.match(doorLine(doorOf(id, station), true), /（二手）/, `${id} ${station}`)
  assert.equal(zonesOf(routes.route(EAST), 12 * 3600).basis, 'official')
  assert.equal(stationText.strip.headwayNote.official('20 分'), '约 20 分 一趟，公开')
  const kmh = limitsOf(EAST).rows.map((row) => row[1])
  assert.match(limitText.glideSource(Math.max(...kmh), Math.min(...kmh)), /限速 300 是公开的.*弯道 225 按半径推定/)
  assert.equal(fleetOf(EAST).facts.nowKmh?.value, 300)
  assert.match(wayLine('maglev', fleetOf(EAST)), /^现在最高 300 km\/h（公开）/)
  assert.match(weatherText.glideBasis, /没有轮子/)
})
