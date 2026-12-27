import assert from 'node:assert/strict'
import { AUTO_OFF, autoAsk, stepAuto, switchOn, type AutoPlan, type AutoState } from '../../src/core/metro-auto.ts'
import { createMetroSim, startOf } from '../../src/core/metro.ts'
import { cityFleetOf, cityRulesOf, readSides, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { AUTO_PLAY } from '../../src/line/metro-cabs.ts'
import { callsOf } from '../../src/line/metro-doors.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { tripLimits, type LimitPack } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'

// 每座新城市都要过的几样：站名、开门侧、停车距离手算、照平时的方式开完。

/** 手算用的数，由用例单独抄一遍，配车改了会报 */
export interface HandBrake { readonly topKmh: number; readonly serviceMs2: number; readonly emergencyMs2: number }

export function cityOf(files: CityFiles) {
  const pack = files.pack as CityPack, network = files.network as CityNetwork, limits = files.limits as LimitPack // 用例先用 cityProblems 核对过
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), sideOf = readSides(files.doors), routes = createShanghaiRoutes(network)
  const stopsOf = (route: string) => network.routes.find(({ id }) => id === route)?.stops.map(({ station }) => station) ?? assert.fail(route)
  const nameOf = (station: string): string => names.get(station) ?? assert.fail(station)

  const sidesAlong = (stations: readonly string[], route: string) => { const calls = callsOf(stations); return stations.map((station, i) => sideOf(route, station, calls[i])) }

  /** 内核开出来的停车距离和手算逐一对照，返回最大差多少 */
  function brakeGap(route: string, { topKmh, serviceMs2, emergencyMs2 }: HandBrake, speeds: readonly number[], say: (words: string) => void): number {
    // 滚动阻力 0.015；空气阻力在 80 km/h 是 0.035，按车速平方变
    const roll = 0.015, air = 0.035 / (80 / 3.6) ** 2, rules = cityRulesOf(files.fleets, route)
    assert.ok(Math.abs(rules.topSpeedMs * 3.6 - topKmh) < 1e-9)
    const byHand = (kmh: number, brake: number, rampS: number): number => {
      const v0 = kmh / 3.6, r0 = roll + air * v0 * v0, v1 = v0 - r0 * rampS - brake * rampS / 2, a = brake + roll
      // 前 rampS 秒制动匀速加上来，之后不变：∫ v dv / (A + B v²)
      return v0 * rampS - r0 * rampS ** 2 / 2 - brake * rampS ** 2 / 6 + Math.log((a + air * v1 * v1) / a) / (2 * air)
    }
    return Math.max(...speeds.flatMap((kmh) => [false, true].map((emergency) => {
      const sim = createMetroSim([0, 5000], rules, { ...startOf([0, 5000]), v: kmh / 3.6, door: 'closed', stop: 1 })
      while (sim.snapshot().v > 0) sim.step({ handle: -1000, emergency, creep: false, door: 'none', assist: false })
      // 冲动 1.0 m/s³，常用制动要这么多秒才加满
      const got = sim.snapshot().x, want = emergency ? byHand(kmh, emergencyMs2, 0) : byHand(kmh, serviceMs2, serviceMs2)
      say(`${kmh} km/h ${emergency ? '紧急' : '常用'}制动：内核 ${got.toFixed(1)} m，手算 ${want.toFixed(1)} m`)
      return Math.abs(got / want - 1)
    })))
  }

  /** 照平时的方式从头开到尾：配车写了无人驾驶的按无人驾驶，其余有司机值守。一路查不超推定限速、不拒绝开门、不过站 */
  function ride(id: string): { hash: string; opened: number; worstM: number; seconds: number; topKmh: number } {
    const { loop } = routes.route(id), plan = planTrip(routes.route(id)), rules = cityRulesOf(files.fleets, id), lengthM = Number(cityFleetOf(files.fleets, id).lengthM?.value), slow = tripLimits(limits.routes[id] ?? assert.fail(id), plan, loop)
    const sim = createMetroSim(plan.stopsM, rules, undefined, sidesAlong(plan.stations, id)), auto: AutoPlan = { level: cityFleetOf(files.fleets, id).automation?.value === 'GoA4' ? 'GoA4' : 'GoA2', rules, play: AUTO_PLAY, stops: plan.stopsM.length, limits: slow, lengthM }
    let state: AutoState = switchOn(AUTO_OFF, sim.snapshot(), 0), waited = 0, opened = 0, worstM = 0, topKmh = 0
    for (let i = 0; i < 1_500_000; i++) {
      const now = sim.snapshot()
      if (now.finished) return { hash: sim.hash(), opened, worstM, seconds: now.timeS, topKmh }
      waited = autoAsk(state, now, auto) ? waited + 1 : 0
      const isPressed = waited >= 40, next = stepAuto(state, now, sim.save().drive, isPressed, auto)
      if (isPressed) waited = 0
      state = next.state
      for (const event of sim.step(next.command)) {
        assert.ok(!['doorRefused', 'skipped', 'endBrake'].includes(event.type), `${id} ${event.type} 在第 ${event.stop} 站`)
        if (event.type === 'arrived') worstM = Math.max(worstM, Math.abs(event.errorM))
        if (event.type === 'doorOpened') opened++
      }
      const { x, v } = sim.snapshot(), most = Math.min(...slow.filter(({ fromM, toM }) => x > fromM && x - lengthM < toM).map(({ kmh }) => kmh))
      assert.ok(v * 3.6 <= most, `${id} 在 ${x.toFixed(0)} m 开到 ${(v * 3.6).toFixed(1)}，限速 ${most}`)
      topKmh = Math.max(topKmh, v * 3.6)
    }
    return assert.fail(`${id} 一直没开完`)
  }
  return { pack, network, limits, sideOf, stopsOf, nameOf, brakeGap, ride, /** 这条交路开这一侧的站 */ at: (route: string, side: 'left' | 'right' | null) => { const sides = sidesAlong(stopsOf(route), route); return stopsOf(route).filter((_, i) => sides[i] === side).map(nameOf) } }
}

/** 往返两条都开完，两遍逐位相同，每站停准 */
export function rideBoth({ network, ride, stopsOf }: ReturnType<typeof cityOf>, say: (words: string) => void): void {
  for (const { id, loop } of network.routes) {
    const first = ride(id)
    assert.deepEqual(ride(id), first)
    // 环线绕回头一站还要开一次
    assert.equal(first.opened, loop ? stopsOf(id).length : stopsOf(id).length - 1, id)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    say(`${id}：${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
}

type LineRecord = Record<string, unknown>
const pick = (own: unknown, keep: (key: string) => boolean): LineRecord => Object.fromEntries(Object.entries(own as LineRecord).filter(([key]) => keep(key)))
/** 全网的资料里只留一条线，其余一字不动。给一座城只有一条线时写的用例用，它们的断言说的就是那条线 */
export function lineFiles(files: CityFiles, line: string): CityFiles {
  const pack = files.pack as CityPack, network = files.network as CityNetwork, [doors, forms, fleets, power, limits] = [files.doors, files.forms, files.fleets, files.power, files.limits] as [LineRecord, LineRecord, LineRecord, LineRecord, LineRecord] // 用例先用 cityProblems 核对过
  const { transfers: _transfers, interchanges: _interchanges, splits: _splits, corrections: _corrections, ...city } = pack, isOwn = (key: string): boolean => key === line, runs = new Set(network.routes.filter((route) => route.line === line).map(({ id }) => id)), isRun = (key: string): boolean => runs.has(key)
  const routes = pick(fleets.routes, isRun), cars = new Set(Object.values(routes))
  return {
    pack: { ...city, lines: pick(pack.lines, isOwn) },
    network: { ...network, lines: network.lines.filter(({ id }) => id === line), stations: network.stations.filter((station) => station.line === line), routes: network.routes.filter(({ id }) => isRun(id)), nameGroups: [] },
    doors: { ...doors, lines: pick(doors.lines, isOwn) },
    forms: { ...forms, lines: pick(forms.lines, isOwn), notes: pick(forms.notes, (key) => key.startsWith(`${line}/`)), rightIsland: (forms.rightIsland as { route: string }[]).filter(({ route }) => isRun(route)) },
    fleets: { ...fleets, fleets: pick(fleets.fleets, (key) => cars.has(key)), routes },
    power: { ...power, lines: pick(power.lines, isOwn), rails: pick(power.rails ?? {}, isOwn) },
    limits: { ...limits, routes: pick(limits.routes, isRun) },
  }
}
