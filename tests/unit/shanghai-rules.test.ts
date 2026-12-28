import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroTape } from '../../src/core/metro-tape.ts'
import { idealRunS } from '../../src/core/metro-score.ts'
import { limitAt } from '../../src/core/metro-atc.ts'
import { watchEvents } from '../../src/app/metro-events-world.ts'
import { createLimitWatch, createWhy, ruledBy } from '../../src/app/metro-limits-run.ts'
import { filmTrip } from '../../src/app/metro-replay.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { ageOf, tapeKeyOf } from '../../src/app/tape-key.ts'
import { isFormer, underRules } from '../../src/line/former-rules.ts'
import { lineCabOf } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { isCitedAt, limitSourceAt, limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 5 号线过闵浦二桥限 20，3、4 号线换成 TACS。换以前录下的，照当时的规则回看。

const routes = createShanghaiRoutes(JSON.parse(readFileSync('data/shanghai/network.json', 'utf8')) as ShanghaiNetwork)
const DOWN = '5-xinzhuang-to-fengxian-xincheng', UP = '5-fengxian-xincheng-to-xinzhuang', BRANCH = '5-xinzhuang-to-minhang-development-zone', NORTH = '3-shanghai-south-railway-station-to-north-jiangyang-road'
const BRIDGE = [[DOWN, '5/dongchuan-road', '5/jiangchuan-road', '5/xidu'], [UP, '5/xidu', '5/jiangchuan-road', '5/dongchuan-road']] as const
const limitsNow = (id: string, plan = planTrip(routes.route(id))) => tripLimits(limitsOf(id), plan, false)

test('限速牌上的等级跟着那个数走：车头出了限 20 的桥、车尾还在桥上，照旧写二手资料', () => {
  for (const [id] of BRIDGE) {
    const { lengthM } = fleetOf(id), limits = limitsNow(id), endM = limits.find(({ kmh }) => kmh === 20)?.toM ?? NaN, levelAt = (x: number) => ruledBy(limitsOf(id), limits, x, lengthM)?.level
    assert.equal(isCitedAt(limitsOf(id), endM + 1), false)
    for (const x of [endM - 1, endM + 1, endM + lengthM - 10]) { assert.equal(limitAt(limits, x, lengthM), 20); assert.equal(levelAt(x), 'secondary', `${id} ${x}`) }
    assert.equal(levelAt(endM + lengthM + 10), undefined)
  }
})

test('5 号线东川路—西渡两个方向整段限 20，标二手资料；两头外面、另一支和以前的限速不变', () => {
  for (const [id, from, , to] of BRIDGE) {
    const route = routes.route(id), { lengthM } = fleetOf(id), fromM = route.stop(from).m, toM = route.stop(to).m, limits = limitsNow(id)
    for (let m = fromM + 1; m < toM - lengthM; m += 10) assert.equal(limitAt(limits, m, 0), 20, `${id} ${m}`)
    assert.equal(limitSourceAt(limitsOf(id), fromM + 100)?.level, 'secondary')
    for (const m of [fromM - 5, toM + 5]) assert.ok((limitAt(limits, m, 0) ?? 0) >= 60 && !isCitedAt(limitsOf(id), m), `${id} ${m}`)
    // 停在站里再开出去，车尾已经不在这一段
    assert.ok((limitAt(limits, toM + 1, lengthM) ?? 0) >= 60)
    assert.ok(underRules(true, () => limitsOf(id)).rows.every(([, kmh, , source]) => kmh >= 60 && source === undefined))
  }
  assert.ok(limitsOf(BRANCH).rows.every(([, kmh, , source]) => kmh >= 60 && source === undefined))
  assert.equal(isFormer(), false)
})

test('参考时分照 20 算：一直压着限速开也不会晚；照以前的限速算就会晚', () => {
  for (const [id, ...names] of BRIDGE) for (const [i, name] of names.slice(1).entries()) {
    const route = routes.route(id), { lengthM } = fleetOf(id), rules = rulesOf(fleetOf(id)), fromM = route.stop(names[i] ?? '').m, toM = route.stop(name).m, leastS = (toM - fromM) / (20 / 3.6)
    const of = (): number => idealRunS(fromM, toM, { limits: limitsNow(id), lengthM }, rules)
    assert.ok(of() > leastS + 20 && of() < leastS * 1.3, `${id} ${name} ${of()} ${leastS}`)
    assert.ok(underRules(true, of) < leastS / 2)
  }
})

test('开进去说一句为什么慢，写明二手和推定；停站压过一点不说，说完不再说，重开再说', () => {
  const why = createWhy(limitsOf(DOWN)), m = routes.route(DOWN).stop('5/dongchuan-road').m, words = '这一段限速 20：桥梁噪声，运营方限速。速度是二手资料，两头位置是推定。'
  assert.equal(why({ tick: 100, x: m + 0.4, v: 0.2 }), null)
  assert.equal(why({ tick: 5000, x: m + 11, v: 4 }), words)
  assert.equal(why({ tick: 5700, x: m + 80, v: 5 }), words)
  assert.equal(why({ tick: 5800, x: m + 90, v: 5 }), null)
  assert.equal(why({ tick: 90, x: m + 40, v: 1 }), words, '重开区间，步数倒回去')
  assert.equal(createWhy(limitsOf(DOWN))({ tick: 1, x: m + 1490, v: 0 }), null, '停着不说')
  assert.equal(createWhy(underRules(true, () => limitsOf(DOWN)))({ tick: 1, x: m + 500, v: 5 }), null)
})

test('3、4 号线的信号是 TACS，仍是司机值守；旧规则下是准移动', () => {
  for (const line of ['3', '4']) {
    const { signal, way } = lineCabOf(line)
    assert.match(signal.value, /TACS 移动闭塞/)
    assert.match(signal.note ?? '', /2025-12-26/)
    assert.equal(way.value, 'GoA2')
    assert.equal(underRules(true, () => lineCabOf(line)).signal.value, '准移动闭塞')
  }
})

test('录带认得出是哪一套规则：改过的才分新旧，没改的照旧', () => {
  const of = (route: string, busy?: 'calm' | 'some') => { const rules = rulesOf(fleetOf(route)), setup = { route, train: 'x', ...(busy && { busy }) }, key = () => tapeKeyOf('h'.repeat(64), setup, rules); return { now: key(), former: underRules(true, key), age: (text: string) => ageOf(text, 'h'.repeat(64), setup, rules) } }
  for (const { now, former, age } of [of(DOWN), of(UP, 'some'), of(NORTH, 'some'), of('4-inner', 'some')]) {
    assert.notEqual(now, former)
    assert.deepEqual([age(now), age(former), age('别的')], ['now', 'former', null])
  }
  // 平常的一趟没有前车，换信号不影响，旧录像照样能接着用
  for (const { now, former, age } of [of(NORTH), of(NORTH, 'calm'), of(BRANCH, 'some'), of('1-xinzhuang-to-fujin-road', 'some')]) {
    assert.equal(now, former)
    assert.equal(age(former), 'now')
  }
  assert.equal(isFormer(), false)
})

/** 关门，全牵引，由超速防护管着，录下来 */
function drive(id: string, from: string, to: string, seed: number | null) {
  const route = routes.route(id), plan = planTrip(route, from, to), fleet = fleetOf(id), rules = rulesOf(fleet), sides = plan.stations.map(() => 'left' as const), { lengthM } = fleet
  const watch = () => (seed === null ? undefined : watchEvents(route, plan, { rules, lengthM, seed }, 'some')) ?? createLimitWatch({ mode: 'limits', plan, limits: tripLimits(limitsOf(id), plan, false), lengthM, rules })
  const tape = createMetroTape(), run = createMetroRun({ plan, rules, sides, watch: watch(), tape, assist: true, onEvent: () => undefined, onPause: () => undefined, onView: () => undefined, onAssist: () => undefined })
  for (let ms = 0; ms < 240_000; ms += 20) {
    if (ms === 0) run.press('close', 'k', ms)
    if (ms === 100) run.release('close', 'k', ms)
    if (ms % 20_000 === 6000) run.press('traction', 'k', ms)
    if (ms % 20_000 === 16_000) run.release('traction', 'k', ms)
    run.frame(ms)
  }
  const kept = { text: tape.write(), hash: run.hash() }
  return { x: run.now.x, film: () => filmTrip({ plan, rules, sides, watch: watch(), tape: kept }) }
}

test('5 号线限 20 以前的录像，照以前的限速走回原处；照现在的走不到', () => {
  const { x, film } = underRules(true, () => drive(DOWN, '5/dongchuan-road', '5/xidu', null))
  assert.equal(underRules(true, film)?.run.now.x, x)
  assert.equal(film(), null)
})

test('3 号线换信号以前遇到前车的录像，照准移动走回原处；照移动闭塞走不到', () => {
  const route = routes.route(NORTH), stations = route.info.stops.map(({ station }) => station), to = stations.at(-1) ?? '', fleet = fleetOf(NORTH), given = { rules: rulesOf(fleet), lengthM: fleet.lengthM }
  // 从哪站开、哪颗种子，一出站就会遇到前车
  const met = stations.slice(0, -4).flatMap((from) => Array.from({ length: 60 }, (_, seed) => ({ from, seed }))).find(({ from, seed }) => watchEvents(route, planTrip(route, from, to), { ...given, seed }, 'some')?.events.some(({ kind, stop }) => kind === 'ahead' && stop === 0)) ?? assert.fail('没有一出站就遇前车的')
  const { x, film } = underRules(true, () => drive(NORTH, met.from, to, met.seed))
  assert.equal(underRules(true, film)?.run.now.x, x)
  assert.equal(film(), null)
})
