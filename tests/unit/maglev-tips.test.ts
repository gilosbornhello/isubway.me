import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAutoPilot } from '../../src/app/metro-auto-run.ts'
import { savingPace, softPace, steadyPace } from '../../src/app/metro-pace.ts'
import { mostShownKmh } from '../../src/app/metro-limits-run.ts'
import { createMeter } from '../../src/core/metro-meter.ts'
import { idealRunS, plannedRunS } from '../../src/core/metro-score.ts'
import { createMetroSim, startOf } from '../../src/core/metro.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { AUTO_PLAY, autoLevelOf } from '../../src/line/metro-cabs.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { energyRuleOf, practiceRules } from '../../src/line/metro-practice.ts'
import { keyWords } from '../../src/ui/key-words.ts'
import { guideOf } from '../../src/ui/metro-guide.ts'
import { practiceText } from '../../src/ui/text.practice.zh.ts'
import { text } from '../../src/ui/text.zh.ts'
import { EAST, WEST } from './maglev.shared.ts'
import { IDLE, tripOf } from './metro-limits.shared.ts'

// 磁浮照屏幕上的字开：一路推着保持 300，提前说从哪里刹，叫刹的地方和预告对得上，不在半路停下，用时和自动差不多。

const REACT_TICKS = 25
interface Told { readonly atS: number; readonly v: number; readonly distanceM: number; readonly line: string }
interface Ridden { readonly kwh: number; readonly rough: number; readonly told: readonly Told[]; readonly seconds: number; readonly errorM: number; readonly fastestKmh: number; readonly interventions: number; readonly score: number | null; readonly late: number; readonly hash: string; /** 离站还有 60 米以上就停下了 */ readonly isStranded: boolean }

/** 只照字做：说推到、松到、拉到多少就是多少，别的话都不动手柄。看到字过半秒才动手 */
function follow(route: string, { mode = 'limits', assist = false, ignoresBrake = false, drill = null }: { readonly mode?: 'easy' | 'limits'; readonly assist?: boolean; readonly ignoresBrake?: boolean; /** 做练习时会说开多快 */ readonly drill?: 'ontime' | 'eco' | 'smooth' | null } = {}): Ridden {
  const { sim, watch, rules, limits, step } = tripOf(route, { mode }), { lengthM } = fleetOf(route), told: Told[] = [], pacing = { rules, limits, lengthM }, plannedS = plannedOf(route), paceAt = drill === 'ontime' ? steadyPace(pacing, plannedS) : drill === 'eco' ? savingPace(pacing, plannedS, plannedS * practiceRules.timeShare) : drill === 'smooth' ? softPace(pacing, plannedS) : null, meter = createMeter(energyRuleOf({ lengthM }))
  let handle = 0, wanted = 0, doTick = 0, fastestKmh = 0, errorM = Infinity, isStranded = false, now = sim.snapshot(), departS = 0, stopS = 0
  for (let i = 0; i < 60_000 && !now.finished; i++) {
    const { v, door, stop, timeS } = now
    if (i % 10 === 0 && door.locked) {
      const [, line] = guideOf(now, handle, '站', null, rules, null, null, null, true, v > 0 ? paceAt?.(now, timeS - departS) ?? null : null, watch.mostKmh(now) ?? mostShownKmh(limits, now, lengthM, rules)), percent = /约 ([+−])(\d+)%/.exec(line)
      if (line !== told.at(-1)?.line) told.push({ atS: timeS, v, distanceM: stop.distanceM, line })
      const next = line === text.metro.say.ready ? (drill === 'smooth' ? 600 : 1000) : line === text.metro.say.glide.off || line === text.metro.say.glide.coast ? 0 : percent && !(ignoresBrake && percent[1] === '−') ? (percent[1] === '+' ? 10 : -10) * Number(percent[2]) : wanted
      if (next !== wanted) { wanted = next; if (doTick <= i) doTick = i + REACT_TICKS }
    }
    if (i >= doTick) handle = wanted
    if (v === 0 && stop.alignment === 'ok') handle = wanted = 0
    if (v === 0 && told.length > 3 && door.locked && stop.distanceM > 60) isStranded = true
    for (const event of step({ handle, assist, door: door.state === 'open' && door.boarded === 1 ? 'close' : v === 0 && stop.alignment === 'ok' && door.locked ? 'open' : 'none', creep: door.locked && v === 0 && stop.alignment === 'short' })) {
      if (event.type === 'arrived') { errorM = event.errorM; stopS = timeS }
      if (event.type === 'departed') departS = timeS
    }
    const before = now
    now = sim.snapshot()
    meter.add(before, now, sim.save().drive)
    fastestKmh = Math.max(fastestKmh, now.v * 3.6)
  }
  assert.ok(now.finished, `没开完：${JSON.stringify(told.slice(-4))}`)
  const card = watch.report().score, reasons = card?.reasons ?? []
  return { told, kwh: meter.read().kwh, rough: meter.read().rough, seconds: stopS - departS, errorM, fastestKmh, score: card?.total ?? null, isStranded, hash: sim.hash(), interventions: reasons.filter(({ code }) => /Brake|Emergency/.test(code)).length, late: Math.max(0, ...reasons.map((own) => (own.code === 'late' ? own.values.deltaS : 0))) }
}

/** 练习「按时到站」的参考时分 */
function plannedOf(route: string): number {
  const { rules, plan: { stopsM, eased }, limits } = tripOf(route)
  return plannedRunS(idealRunS(stopsM[0] ?? 0, stopsM[1] ?? 0, { limits, lengthM: fleetOf(route).lengthM }, rules), eased, rules)
}

/** 系统自己开一趟，从起步到停稳 */
function autoS(route: string): number {
  const { sim, rules, plan, limits, step } = tripOf(route), pilot = createAutoPilot({ level: autoLevelOf('maglev'), rules, play: AUTO_PLAY, stops: plan.stations.length, limits, lengthM: fleetOf(route).lengthM })
  let now = sim.snapshot(), departS = 0, stopS = 0
  for (let i = 0; i < 60_000 && !now.finished; i++) {
    if (pilot.ask(now)) pilot.confirm(i * 20)
    for (const { type } of step(pilot.step({ timeMs: i * 20, command: IDLE, wasHandle: 0, now, drive: sim.save().drive }))) { if (type === 'departed') departS = now.timeS; if (type === 'arrived') stopS = now.timeS }
    now = sim.snapshot()
  }
  assert.ok(now.finished)
  return stopS - departS
}

test('叫刹车和辅助进站的界线，和地铁占常用制动的同一个比例', () => {
  const own = rulesOf(fleetOf(EAST)), share = own.serviceBrakeMs2 / METRO_RULES.serviceBrakeMs2
  assert.equal(own.adviseMs2, METRO_RULES.adviseMs2 * share)
  assert.equal(own.assistMs2, METRO_RULES.assistMs2 * share)
  assert.ok(own.assistMs2 < own.serviceBrakeMs2)
  for (const line of ['1-xinzhuang-to-fujin-road', '16-longyang-road-to-dishui-lake']) { const { assistMs2, adviseMs2 } = rulesOf(fleetOf(line)); assert.deepEqual([assistMs2, adviseMs2], [METRO_RULES.assistMs2, METRO_RULES.adviseMs2]) }
})

for (const route of [EAST, WEST]) for (const mode of ['easy', 'limits'] as const) test(`${route === EAST ? '往机场' : '往龙阳路'}，${mode === 'easy' ? '轻松开' : '按限速开'}：只照字做，和自动那趟相差不到 30 秒，停准，不超速`, (t) => {
  const own = follow(route, { mode }), byAutoS = autoS(route), { told } = own
  if (process.env.SHOW) for (const { atS, v, distanceM, line } of told) console.log(atS.toFixed(1), Math.round(v * 3.6), Math.round(distanceM), line)
  t.diagnostic(`照字开 ${own.seconds.toFixed(1)} 秒，自动 ${byAutoS.toFixed(1)} 秒，最高 ${own.fastestKmh.toFixed(1)}，差 ${own.errorM.toFixed(2)} m，得分 ${own.score}，晚 ${own.late.toFixed(1)} 秒，一共 ${told.length} 句`)
  assert.ok(Math.abs(own.seconds - byAutoS) <= 30, `${own.seconds} 对 ${byAutoS}`)
  assert.ok(!own.isStranded, '停在半路了')
  assert.ok(Math.abs(own.errorM) <= METRO_RULES.alignM && own.fastestKmh > 293 && own.fastestKmh <= 300, `${own.errorM} ${own.fastestKmh}`)
  assert.equal(own.interventions, 0)
  // 练习「按时到站」的参考时分，照字开和系统开都差不多正好
  const plannedS = plannedOf(route)
  t.diagnostic(`参考时分 ${plannedS} 秒`)
  assert.ok(Math.abs(own.seconds - plannedS) <= 15 && Math.abs(byAutoS - plannedS) <= 15)
  // 叫刹：先有预告；预告的地方差不到 50 米；一开口不是拉到底
  const at = told.findIndex(({ line }) => line.startsWith('该刹车了')), call = told[at], soon = told.findIndex(({ line }) => line.startsWith('准备刹车')), plans = told.slice(0, at).flatMap(({ line }) => /离站约 (\d+) m 开始刹车/.exec(line)?.[1] ?? [])
  assert.ok(call && soon > 0 && soon < at && (told[soon]?.atS ?? 0) < call.atS - 8, '叫刹之前没有先说')
  assert.ok(Math.abs(Number(plans.at(-1)) - call.distanceM) <= 50, `预告 ${plans.at(-1)}，叫刹 ${call.distanceM}`)
  assert.ok(Number(/−(\d+)%/.exec(call.line)?.[1]) <= 65, call.line)
  // 离站还远时不叫人滑
  assert.ok(told.slice(0, at).every(({ line }) => !/收回牵引|自己滑/.test(line)))
  assert.deepEqual(follow(route, { mode }), own, '同样输入，结果不一样')
})

for (const route of [EAST, WEST]) test(`按时到站，${route === EAST ? '往机场' : '往龙阳路'}：照字开差不到 5 秒；说了松到多少、慢到多少，不来回催`, (t) => {
  const own = follow(route, { drill: 'ontime' }), plannedS = plannedOf(route), { told } = own
  if (process.env.SHOW) for (const { atS, v, distanceM, line } of told) console.log(atS.toFixed(1), Math.round(v * 3.6), Math.round(distanceM), line)
  t.diagnostic(`照字开 ${own.seconds.toFixed(1)} 秒，参考 ${plannedS} 秒，差 ${own.errorM.toFixed(2)} m，得分 ${own.score}，一共 ${told.length} 句`)
  assert.ok(Math.abs(own.seconds - plannedS) <= 4, `${own.seconds} 对 ${plannedS}`)
  assert.ok(Math.abs(own.errorM) <= METRO_RULES.alignM && !own.isStranded && own.interventions === 0)
  assert.ok(told.some(({ line }) => /推着保持 \d+，正好准点/.test(line)), '没有说开到多快正好')
  assert.ok(told.filter(({ line }) => /会早到|够快了|推到约/.test(line)).length <= 12, '催得太多')
  assert.deepEqual(follow(route, { drill: 'ontime' }), own)
})

for (const route of [EAST, WEST]) test(`最省电，${route === EAST ? '往机场' : '往龙阳路'}：不叫推到 300，先保持不快的车速，滑得到站了才叫松手；真的省，也赶得上`, (t) => {
  const own = follow(route, { drill: 'eco' }), usual = follow(route), mostS = plannedOf(route) * practiceRules.timeShare, lines = own.told.map(({ line }) => line), at = lines.indexOf(text.metro.say.glide.coast)
  if (process.env.SHOW) for (const { atS, v, distanceM, line } of own.told) console.log('省', atS.toFixed(1), Math.round(v * 3.6), Math.round(distanceM), line)
  t.diagnostic(`${own.kwh.toFixed(0)} 度，照平常开 ${usual.kwh.toFixed(0)} 度；${own.seconds.toFixed(1)} 秒，最多 ${mostS.toFixed(0)}；最高 ${own.fastestKmh.toFixed(0)}，离站 ${own.told[at]?.distanceM.toFixed(0)} m 松手，差 ${own.errorM.toFixed(2)} m`)
  assert.ok(own.kwh < usual.kwh * 0.75 && own.seconds < mostS, `${own.kwh} 度，${own.seconds} 秒`)
  assert.ok(Math.abs(own.errorM) <= METRO_RULES.alignM && !own.isStranded && own.interventions === 0)
  assert.ok(at > 0 && lines.lastIndexOf(text.metro.say.glide.coast) === at, '松手只叫一次')
  assert.ok(lines.every((line) => !/保持 (29|30)\d|准点/.test(line)), '又叫推到 300 了')
  assert.ok(lines.slice(at).every((line) => !/推到|推着/.test(line)), '叫了松手又叫推')
})

for (const route of [EAST, WEST]) test(`最平稳，${route === EAST ? '往机场' : '往龙阳路'}：开头说轻轻推，路上也只叫推到六成；比平常开得稳，赶得上`, (t) => {
  const own = follow(route, { drill: 'smooth' }), usual = follow(route), mostS = plannedOf(route) * practiceRules.timeShare, lines = own.told.map(({ line }) => line)
  if (process.env.SHOW) for (const { atS, v, distanceM, line } of own.told) console.log('稳', atS.toFixed(1), Math.round(v * 3.6), Math.round(distanceM), line)
  t.diagnostic(`颠簸 ${own.rough.toFixed(2)}，照平常开 ${usual.rough.toFixed(2)}；${own.seconds.toFixed(1)} 秒，最多 ${mostS.toFixed(0)}；最高 ${own.fastestKmh.toFixed(0)}，差 ${own.errorM.toFixed(2)} m`)
  assert.ok(own.rough < usual.rough && own.seconds < mostS, `${own.rough}，${own.seconds} 秒`)
  assert.ok(Math.abs(own.errorM) <= METRO_RULES.alignM && !own.isStranded && own.interventions === 0)
  assert.ok(lines.every((line) => !/准点|省电/.test(line) && Number(/约 \+(\d+)%/.exec(line)?.[1] ?? 0) <= 60), '又叫推满了')
  assert.match(practiceText.say.beginGlide.smooth, /\+60%/)
})

test('按时到站：开快了，说松到多少、慢到多少；怎么开都晚就照原来的说', () => {
  const rules = rulesOf(fleetOf(EAST)), stops = [0, 29_000]
  const say = (v: number, handle: number, kmh: number | null): string => guideOf(createMetroSim(stops, rules, { ...startOf(stops), stop: 1, door: 'closed', lift: 1, x: 5000, v }).snapshot(), handle, '站', null, rules, null, null, null, true, { closeS: 0, departS: 0, kmh }, 300)[1]
  assert.match(say(290 / 3.6, 250, 270), /^会早到。按住 S，松到约 \+\d+%，慢到 270 就准点。$/)
  assert.match(say(270 / 3.6, 200, 270), /^推着保持 270，正好准点。照现在的车速/)
  assert.equal(say(290 / 3.6, 200, null), say(290 / 3.6, 200, 310))
  assert.match(say(290 / 3.6, 200, null), /^推着保持 300。/)
  const touch = (line: string): string => keyWords('touch', {} as never).say(line), { glide: words } = text.metro.say // 触屏不看键位
  assert.equal(touch(words.slower(15, 270)), '会早到。下拉拉杆，松到约 +15%，慢到 270 就准点。')
  assert.equal(touch(words.coast), '滑得到站了。把拉杆放回中间，让车滑。')
})

test('开着辅助进站，推着 300 不管提示：它自己接手，停准', (t) => {
  for (const route of [EAST, WEST]) {
    const { told, errorM, seconds } = follow(route, { assist: true, ignoresBrake: true }), taken = told.find(({ line }) => line === text.metro.say.assisting)
    assert.ok(taken && taken.v * 3.6 > 290, '没有接手')
    t.diagnostic(`离站 ${Math.round(taken.distanceM)} m 接手，${seconds.toFixed(1)} 秒，差 ${errorM.toFixed(2)} m`)
    assert.ok(Math.abs(errorM) <= 0.5, String(errorM))
  }
})

test('刹得太多就叫松到多少；滑不到站就叫推，不等快停下才说', () => {
  const rules = rulesOf(fleetOf(EAST)), stops = [0, 29_000]
  const say = (v: number, distanceM: number, handle: number): string => guideOf(createMetroSim(stops, rules, { ...startOf(stops), stop: 1, door: 'closed', lift: 1, x: 29_000 - distanceM, v }).snapshot(), handle, '站', null, rules, null, null, null, true, null, 300)[1]
  assert.match(say(30, 1500, -500), /松到约 −\d+%/)
  assert.match(say(15, 860, -120), /按住 W，推到约 \+\d+%/, 'G4 在离站 865 米、56 km\/h、拉着 20% 时听到的是“稳住”，结果停在半路')
  assert.match(say(60, 20_000, 0), /按住 W，推到约 \+100%/)
  assert.match(say(82, 20_000, 1000), /松到约 \+\d+%，保持 300/)
})

test('触屏上换成拉杆的说法', () => {
  const { say } = keyWords('touch', {} as Parameters<typeof keyWords>[1]), { glide } = text.metro.say
  assert.equal(say(glide.push(100)), '上推拉杆，推到约 +100%。')
  assert.equal(say(glide.enough(25, 300)), '够快了。下拉拉杆，松到约 +25%，保持 300。')
  assert.equal(say(glide.ease(45)), '刹得有点多。上推拉杆，松到约 −45%。')
})
