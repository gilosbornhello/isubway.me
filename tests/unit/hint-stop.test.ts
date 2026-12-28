import assert from 'node:assert/strict'
import { test } from 'node:test'
import { judgeDrill } from '../../src/core/metro-drill.ts'
import { createMeter } from '../../src/core/metro-meter.ts'
import { createMetroSim, type MetroSnapshot } from '../../src/core/metro.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { guideOf } from '../../src/ui/metro-guide.ts'
import { drivable } from './metro-limits.shared.ts'

// 完全照提示拉和松的人，停下来就该在能开门的范围里，不用站站再慢慢挪。磁浮的刹车另算，不在这里。

/** 滑进站，离站一千五百米的一段。每次松 tap%，react 是几步才动手。返回停偏多少米，正为停过了；停下那一刻的减速度；说了快停又叫刹没有 */
function follow(route: string, kmh: number, tap: number, react = 30): { readonly offM: number; readonly stopMs2: number; readonly isTorn: boolean } {
  const rules = rulesOf(fleetOf(route)), sim = createMetroSim([0, 1500], rules), meter = createMeter({ massT: 1, rotaryFactor: 0, efficiency: 1 })
  let handle = 0, wants = 0, dueTick = Infinity, hasMoved = false, isSoft = false, isTorn = false
  for (let i = 0; i < 40_000; i++) {
    const now = sim.snapshot()
    if (now.v > 0) hasMoved = true
    else if (hasMoved) return { offM: -now.stop.distanceM, stopMs2: meter.read().stopMs2, isTorn }
    if (now.x < 800) handle = now.v * 3.6 < kmh ? 1000 : 0
    else if (i >= dueTick) { handle = wants; dueTick = Infinity }
    else if (dueTick === Infinity) {
      const [, said] = guideOf(now, handle, '', null, rules), pull = Number(/约 −(\d+)%/.exec(said)?.[1] ?? 0) * -10
      if (said.includes('快停了')) isSoft = true
      if (isSoft && /该刹车|再拉一点/.test(said)) isTorn = true
      if (handle > 0) handle = 0
      if (said.includes('松到') ? pull > handle : pull < handle) { wants = pull; dueTick = i + react } else if (said.includes('刹得有点多')) { wants = Math.min(0, handle + tap * 10); dueTick = i + react } else if (said.includes('加速')) { wants = 200; dueTick = i + react }
    }
    sim.step({ handle: now.door.state === 'closed' ? handle : 0, emergency: false, creep: false, assist: false, door: !hasMoved && now.door.state === 'open' && now.door.boarded === 1 ? 'close' : 'none' })
    meter.add(now, sim.snapshot(), 0)
  }
  return { offM: NaN, stopMs2: NaN, isTorn }
}

test('照着提示刹和松，每条线都停在半米以内；停得不冲，不会又得到“松到两成”的建议，也不会刚说快停又叫刹', () => {
  const lines = new Map(drivable.flatMap(({ id, line }) => (line === 'maglev' ? [] : [[line, id] as const])))
  assert.ok(lines.size > 15)
  for (const [line, id] of lines) for (const kmh of [45, 75]) for (const tap of [5, 15]) {
    const { offM, stopMs2, isTorn } = follow(id, kmh, tap), where = `${line} 号线 ${kmh} km/h 每次松 ${tap}%`
    assert.ok(Math.abs(offM) <= 0.5, `${where}：停偏 ${offM.toFixed(2)} m`)
    const { advice } = judgeDrill('smooth', { tries: [{ errorM: offM }], reading: { kwh: 0, rough: 9, runS: 1, topMs: 1, coastShare: 0, stopMs2 }, plannedS: 9, mostS: 9 })
    assert.ok(advice !== 'stop' && !isTorn, `${where}：停下那一刻 ${stopMs2.toFixed(2)}，${advice}，${isTorn}`)
  }
})

test('限速低的一段叫刹留出动手的时间：18 到 38 km/h 滑进站，慢一秒才动手也不会冲过半米', () => {
  const lines = new Map(drivable.flatMap(({ id, line }) => (line === 'maglev' ? [] : [[line, id] as const])))
  for (const [line, id] of lines) for (const kmh of [18, 25, 33, 38]) for (const react of [15, 35, 50]) {
    const { offM } = follow(id, kmh, 10, react)
    assert.ok(offM <= 0.5 && offM > -3, `${line} 号线 ${kmh} km/h 反应 ${react / 50} 秒：停偏 ${offM.toFixed(2)} m`)
  }
})

test('过弯前减够了、离站还远，手柄留着一点也叫松到底，不会照着字一直慢到快停下', () => {
  const rules = rulesOf(fleetOf(drivable[0]?.id ?? '')), sim = createMetroSim([0, 3000], rules)
  let handle = 0, leastKmh = Infinity, isSlowed = false
  for (let i = 0; i < 40_000; i++) {
    const now = sim.snapshot(), { distanceM } = now.stop
    if (isSlowed && distanceM < 700) break
    if (now.door.state === 'closed' && !isSlowed) handle = 1000
    if (now.v * 3.6 > 76) { isSlowed = true; handle = -300 }
    if (isSlowed) leastKmh = Math.min(leastKmh, now.v * 3.6)
    if (isSlowed && i % 30 === 0 && guideOf(now, handle, '', null, rules)[1].includes('刹得有点多')) handle = Math.min(0, handle + 100)
    sim.step({ handle, emergency: false, creep: false, assist: false, door: now.door.state === 'open' && now.door.boarded === 1 ? 'close' : 'none' })
  }
  assert.ok(isSlowed && handle === 0 && leastKmh > 50, `手柄 ${handle}，最慢 ${leastKmh.toFixed(0)} km/h`)
})

test('别的城市什么时候叫松照旧：拉多五成才说，慢到每秒两米就不说，也没有“快停了”这一句', () => {
  const now = { v: 5, x: 0, tick: 1, finished: false, emergency: false, creeping: false, assisting: false, needNeutral: false, shouldBrake: false, needMs2: 0.3, door: { state: 'closed', locked: true, boarded: 1 }, stop: { index: 1, isLast: false, distanceM: 40, alignment: 'away' } } as unknown as MetroSnapshot // 只用到这几样
  const sayOf = (own: Partial<MetroSnapshot>, handle: number) => guideOf({ ...now, ...own }, handle, '', null)[1], said = (own: Partial<MetroSnapshot>, handle: number) => sayOf(own, handle).includes('刹得有点多')
  const rolling = () => sayOf({ v: 0.6, needMs2: 0.36, stop: { ...now.stop, distanceM: 0.55 } }, 0)
  const ending = () => sayOf({ v: 1.5, needMs2: 0.28, stop: { ...now.stop, distanceM: 4 } }, -500)
  const seen = () => [said({}, -400), said({}, -500), said({ v: 1.5 }, -500), said({ needMs2: 0.05, stop: { ...now.stop, distanceM: 900 } }, -100)]
  assert.deepEqual(seen(), [true, true, true, true])
  assert.match(rolling(), /^该刹车了。按住 S，拉到约 −\d+%。$/)
  assert.match(ending(), /^快停了。按住 W，松到约 −\d+%。$/)
  assert.match(sayOf({}, -200), /^再拉一点，拉到约 −\d+%，停前再松。$/)
  try { resetCity({ id: 'newyork', files: {} }); assert.doesNotMatch(sayOf({}, -200), /再拉一点/); assert.deepEqual(seen(), [false, true, false, false]); assert.equal(ending(), '刹得正好，稳住。'); assert.equal(rolling(), '按住 W 加速。') } finally { resetCity() }
})
