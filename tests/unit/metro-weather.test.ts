import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gripped, wetLimitMs2, wetShare, type Grip } from '../../src/core/metro-grip.ts'
import { createMetroSim, type MetroRules, type MetroSim } from '../../src/core/metro.ts'
import { METRO_RULES, planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { gripOf, openTrack, WEATHER_CONFIG } from '../../src/line/metro-weather.ts'
import { applySky } from '../../src/world/weather-sky.ts'
import { drivable, IDLE, pilotOf, routes, tripOf } from './metro-limits.shared.ts'

const { steel, tyre, sources } = WEATHER_CONFIG
const WET: Grip = { wet: [{ fromM: -1000, toM: 100_000 }], lengthM: 140, wetMu: steel.wetMu.value, driveShare: steel.driveShare.value, brakeShare: steel.brakeShare.value, keep: steel.keep.value }
/** 没有阻力、力道马上到，才好手算 */
const PLAIN: MetroRules = { ...METRO_RULES, rollingMs2: 0, dragAtTopMs2: 0, jerkMs3: 1e6, serviceBrakeMs2: 1, topSpeedMs: 30 }

/** 从 20 m/s 起一直用这么大的手柄，停下来走了多远 */
function stopFrom20(handle: number, grip?: Grip): number {
  const start = createMetroSim([0, 5000], PLAIN).save()
  const sim: MetroSim = createMetroSim([0, 5000], PLAIN, { ...start, x: 1000, v: 20, stop: 1, door: 'closed' }, undefined, grip && { grip })
  for (let i = 0; i < 5000 && sim.snapshot().v > 0; i++) sim.step({ ...IDLE, handle })
  assert.equal(sim.snapshot().v, 0)
  return sim.snapshot().x - 1000
}
const isNear = (got: number, hand: number): void => assert.ok(Math.abs(got - hand) / hand <= 0.01, `${got} 和手算 ${hand} 差多了`)

test('手算：20 m/s 全制动，干轨 200 米停下，湿轨打滑要 251.7 米', () => {
  isNear(stopFrom20(-1000), 20 * 20 / (2 * 1))
  // 湿轨最多 0.09×9.81 = 0.8829，打滑后留九成 = 0.7946
  isNear(stopFrom20(-1000, WET), 20 * 20 / (2 * 0.09 * 9.81 * 0.9))
})
test('手算：七成制动不打滑，湿轨和干轨都是 285.7 米；八成八差不多是湿轨上最好的', () => {
  isNear(stopFrom20(-700), 400 / 1.4)
  assert.equal(stopFrom20(-700, WET), stopFrom20(-700))
  assert.ok(stopFrom20(-880, WET) < stopFrom20(-1000, WET), '收一点反而停得短')
})
test('手算：湿轨起动最多 0.589 m/s²，推满会空转，只剩 0.530', () => {
  assert.ok(Math.abs(wetLimitMs2(WET, false) - 0.5887) < 0.001)
  const full = gripped(WET, 500, 1)
  assert.equal(full.slip, 'spin')
  isNear(full.driveMs2, 0.5298)
  assert.deepEqual(gripped(WET, 500, 0.55), { driveMs2: 0.55, slip: null })
})
test('一半车在湿轨上，只有这一半少给；全在洞里和不下雨一样', () => {
  const half: Grip = { ...WET, wet: [{ fromM: 1000, toM: 2000 }] }
  assert.equal(wetShare(half, 1070), 0.5)
  isNear(-gripped(half, 1070, -1).driveMs2, 0.5 * 1 + 0.5 * 0.7946)
  assert.deepEqual(gripped(half, 900, -1), { driveMs2: -1, slip: null })
  assert.deepEqual(gripped(half, 2200, -1), { driveMs2: -1, slip: null })
})

test('数据：每个数都有等级，公开的有来源，推定的写了理由；湿的是干的六成', () => {
  for (const group of [steel, tyre]) for (const [name, own] of Object.entries(group)) {
    assert.ok(own.note.length > 1, name)
    if (own.level === 'public') assert.ok('source' in own && typeof own.source === 'string' && own.source in sources, name)
    else assert.equal(own.level, 'inferred', name)
  }
  assert.ok(Math.abs(steel.dryMu.value * steel.wetToDry.value - steel.wetMu.value) < 1e-9)
})
test('防滑装置怎么动作有出处；打滑后留几成是推定，手算 0.09 × 9.81 × 0.9 = 0.7946', () => {
  const { slideControl } = WEATHER_CONFIG
  assert.equal(slideControl.level, 'public')
  for (const id of [slideControl.source, slideControl.also]) assert.ok(id in sources && /^https:/.test(sources[id as keyof typeof sources].url), id)
  assert.equal(steel.keep.level, 'inferred')
  isNear(-gripped(WET, 500, -1).driveMs2, 0.7946)
  assert.equal(gripped(WET, 500, -1).slip, 'slide')
})
test('时段和天气分开：夜里能和晴、阴、雨各自叠加，互不改对方的数', () => {
  const own = { night: { value: 0 }, cloud: { value: 0 }, wet: { value: 0 } }, read = (kind: 'clear' | 'cloudy' | 'rain', isNight: boolean) => { applySky(own, kind, isNight); return [own.night.value, own.cloud.value, own.wet.value] }
  assert.deepEqual(read('clear', false), [0, 0, 0])
  for (const kind of ['clear', 'cloudy', 'rain'] as const) assert.deepEqual(read(kind, true), [1, ...read(kind, false).slice(1)])
})
test('地下线雨天没有影响；高架和地面算淋雨；晴、阴都不影响', () => {
  const at = (id: string) => { const route = routes.route(id); return { route, plan: planTrip(route), fleet: fleetOf(id) } }
  const lines = new Map(drivable.map(({ id, line }) => { const { route, plan, fleet } = at(id); return [line, gripOf('rain', route, plan, fleet)] as const }))
  assert.equal(lines.get('13'), undefined)
  assert.ok((lines.get('3')?.wet.length ?? 0) > 0)
  assert.equal(lines.get('pujiang')?.wetMu, 0.4)
  const { route, plan, fleet } = at('3-north-jiangyang-road-to-shanghai-south-railway-station')
  for (const weather of ['clear', 'cloudy'] as const) assert.equal(gripOf(weather, route, plan, fleet), undefined)
  for (const { fromM, toM } of openTrack(route, plan)) for (const m of [fromM + 1, (fromM + toM) / 2, toM - 1]) if (m < route.lengthM) assert.ok(['elevated', 'surface'].includes(route.poseAt(m).structure))
})
test('雨天开得完：有露天段的每条交路，照提示开的司机都停得准，不触发紧急制动', () => {
  const seen = new Set<string>()
  for (const { id, line } of drivable) {
    if (seen.has(line)) continue
    const route = routes.route(id), all = planTrip(route), fleet = fleetOf(id), rules = rulesOf(fleet), grip = gripOf('rain', route, all, fleet)
    if (!grip) continue
    seen.add(line)
    const { plan, watch } = tripOf(id), sim = createMetroSim(plan.stopsM, rules, undefined, undefined, { grip }), drive = pilotOf(rules)
    let now = sim.snapshot(), sight = watch.sight(now)
    for (let i = 0; i < 100_000 && now.stop.index < 5 && !now.finished; i++) {
      if (now.tick % 10 === 0) sight = watch.sight(now)
      const command = { ...IDLE, ...drive(now, sight) }, before = now, events = sim.step(watch.before(command, now))
      now = sim.snapshot()
      watch.after(before, now, events, command.handle)
      assert.ok(!now.emergency, id)
      for (const event of events) if (event.type === 'arrived') assert.ok(Math.abs(event.errorM) <= rules.recoverM, `${id} 停偏 ${event.errorM}`)
    }
    assert.ok(now.finished || now.stop.index >= 5, `${id} 没开到`)
  }
  assert.ok(seen.size >= 10, [...seen].join())
})
