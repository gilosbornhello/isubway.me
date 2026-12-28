import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planDuty } from '../../src/core/metro-duty.ts'
import { aheadAt, flowAt, lapOf, picks, placeAt, reachOf, shareSlots, yardAt, type Flowing } from '../../src/core/metro-traffic.ts'
import { dwellsOf } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { periodAt, planTraffic, TRAFFIC_CONFIG, zonesOf, type Flow, type Traffic } from '../../src/line/metro-traffic.ts'
import { drivable, network, routes } from './metro-limits.shared.ts'

// G3：别的车按间隔走、有起停、不重叠；同样的钟和种子完全相同；自己开快了前车让开，不会撞上。

const CLOCKS = [7.5, 8.6, 10, 18, 21].map((hour) => hour * 3600)
const trafficOf = (id: string, clockS: number, seed = 7, from?: string): Traffic => { const route = routes.route(id); return planTraffic({ routes, route, plan: planTrip(route, from), clockS, departS: clockS + 30, seed }) }
const at = (flow: Flow | undefined, clockS: number): Flowing[] => { assert.ok(flow); return flowAt(flow.options, clockS) }

test('间隔资料：每条线都有，站名对得上线网，各段首尾相接，数在说得通的范围里，写明来源', () => {
  const { lines, sources } = TRAFFIC_CONFIG as { lines: Record<string, { hours: number[]; zones: { between: string[] }[] }>; sources: Record<string, { url: string; accessed: string }> }
  assert.deepEqual(Object.keys(lines).sort(), network.lines.map(({ id }) => id).sort())
  assert.ok(sources.shmetro?.url.startsWith('https://') && sources.shmetro.accessed)
  const known = new Set(network.stations.map(({ id }) => id))
  for (const [line, { hours, zones }] of Object.entries(lines)) {
    assert.ok(hours.length === 4 && hours.every((hour, i) => i === 0 || hour > (hours[i - 1] ?? 0)), line)
    if (line !== '4') for (const { between } of zones) for (const name of between) assert.ok(known.has(`${line}/${name}`), `${line}/${name}`)
  }
  for (const { id, stops, loop } of drivable) for (const clockS of CLOCKS) {
    const { zones } = zonesOf(routes.route(id), clockS)
    assert.equal(zones[0]?.from, 0, id)
    assert.equal(zones.at(-1)?.to, loop ? stops.length : stops.length - 1, id)
    zones.forEach(({ from, headwayS }, i) => { assert.ok(headwayS >= 110 && headwayS <= 900, `${id} ${headwayS}`); if (i > 0) assert.equal(from, zones[i - 1]?.to, id) })
  }
  assert.deepEqual([6.9, 7, 8.99, 9, 17, 19, 31].map((hour) => periodAt([7, 9, 17, 19], hour * 3600)), ['other', 'am', 'am', 'flat', 'pm', 'other', 'am'])
})

test('排匀：每 1.5 趟、2 趟、3 趟里挑一趟，负号也一样；外面几段的车都到过中间', () => {
  for (const [ratio, want] of [[1, 60], [1.5, 40], [2, 30], [3, 20]] as const) assert.equal(Array.from({ length: 60 }, (_, i) => picks(i - 30, ratio)).filter(Boolean).length, want)
  const zones = [{ from: 0, to: 3, headwayS: 360 }, { from: 3, to: 8, headwayS: 180 }, { from: 8, to: 9, headwayS: 270 }, { from: 9, to: 12, headwayS: 540 }]
  const reaches = Array.from({ length: 60 }, (_, i) => reachOf(zones, i - 17))
  assert.deepEqual([0, 3].map((from) => reaches.filter((own) => own.from === from).length), [30, 30])
  assert.deepEqual([8, 9, 12].map((to) => reaches.filter((own) => own.to === to).length), [20, 20, 20])
  assert.deepEqual(shareSlots(400, 240), { slotS: 150, ratio: 400 / 150, cycleS: 1200 })
})

test('时分和自己的时刻表相同：站间时分、停站都一样', () => {
  const id = '1-xinzhuang-to-fujin-road', route = routes.route(id), plan = planTrip(route), fleet = fleetOf(id), rules = rulesOf(fleet)
  const own = planDuty({ stopsM: plan.stopsM, limits: tripLimits(limitsOf(id), plan, false), lengthM: fleet.lengthM }, rules, 0, 0, dwellsOf(routes, plan.stations)), { run } = trafficOf(id, 36000).ahead
  assert.deepEqual(run.arriveS.slice(1), own.stops.slice(1).map(({ arriveS }) => arriveS))
  assert.deepEqual(run.departS.slice(0, -1), own.stops.slice(0, -1).map(({ departS }) => departS))
})

test('一趟车有起有停：不倒退、不超速、站上停准并开关门，两头的速度是 0', () => {
  const { run } = trafficOf('3-north-jiangyang-road-to-shanghai-south-railway-station', 36000).ahead, topMs = rulesOf(fleetOf('3-north-jiangyang-road-to-shanghai-south-railway-station')).topSpeedMs
  let last = placeAt(run, -20), opened = 0
  for (let s = -20; s < 900; s += 0.1) {
    const now = placeAt(run, s)
    assert.ok(now && last)
    assert.ok(now.x >= last.x - 1e-9 && now.x - last.x <= topMs * 0.1 + 0.01, `${s} ${last.x} ${now.x}`)
    if (!now.isStopped && !last.isStopped) assert.ok(Math.abs(now.v - (now.x - last.x) / 0.1) < 1.2, `${s} 秒的速度 ${now.v}，走了 ${(now.x - last.x) / 0.1}`)
    if (now.isStopped) assert.ok(now.v === 0 && now.x === run.stopsM[now.stop])
    else assert.equal(now.door, 0)
    if (now.door === 1 && last.door < 1) opened++
    last = now
  }
  assert.equal(opened, run.arriveS.slice(1).filter((s) => s < 890).length)
})

for (const [i, clockS] of CLOCKS.entries()) test(`${clockS / 3600} 点，每条交路：线上的车不重叠，各段平均间隔就是写的数`, () => {
  for (const { id } of drivable) {
    const { flows } = trafficOf(id, clockS, i + 1), flow = flows[0], { options } = flow ?? assert.fail(id), { run, zones, isLoop } = options, lengthM = fleetOf(flow?.route.id ?? id).lengthM
    for (let s = 0; s < 1200; s += 37) {
      const now = at(flow, clockS + s)
      now.forEach(({ x }, n) => { const ahead = now[n + 1]; if (ahead) assert.ok(ahead.x - x > lengthM + 100, `${id} ${clockS + s} 秒 ${x} 和 ${ahead.x}`) })
      const first = now[0], last = now.at(-1)
      if (isLoop && first && last) assert.ok(first.x + (run.stopsM.at(-1) ?? 0) - (run.stopsM[0] ?? 0) - last.x > lengthM + 100, `${id} 接头`)
    }
    // 每一段中间数三小时里开过去几趟
    for (const { from, to, headwayS } of zones) {
      const m = ((run.stopsM[from] ?? 0) + (run.stopsM[from + 1] ?? 0)) / 2, spanS = 10800, seen = new Set<number>()
      for (let s = 0; s < spanS; s += 20) for (const own of at(flow, clockS + s)) if (own.x > m && own.x < m + 1200 && own.stop > from) seen.add(own.id)
      const want = spanS / headwayS
      assert.ok(Math.abs(seen.size - want) <= Math.max(2.5, want * 0.06), `${id} ${from}-${to}：${seen.size} 趟，应为 ${want.toFixed(1)}`)
    }
  }
})

/**
 * 凑整圈只许往每站摊这几秒：平均停站和这条线自己的停站表比。
 * 早高峰 3、4 号线 20 分钟穿插一遍，一圈只能凑成 60 分钟，每站要比表里少停约 7 秒；往上凑是 80 分钟，每站多停近 40 秒，更不像。
 */
const isSpread = (meanS: number, table: readonly number[]): boolean => { const extraS = meanS - table.reduce((sum, own) => sum + own, 0) / table.length; return extraS >= -8 && extraS <= 5 }
test('凑整圈摊进 10 秒，或每站少停 10 秒，都不算接得上', () => assert.deepEqual([45, 40, 50, 30].map((meanS) => isSpread(meanS, [30, 40, 50])), [true, true, false, false]))

test('环线一圈接得上：钟走过一圈，车还在原处，圈上的车数不变', () => {
  for (const id of ['4-inner', '4-outer']) for (const clockS of CLOCKS) {
    const flow = trafficOf(id, clockS).flows[0], lapS = lapOf(flow?.options.run ?? assert.fail()), xs = (list: Flowing[]) => list.map(({ x }) => x.toFixed(3))
    assert.deepEqual(xs(at(flow, clockS + 1234)), xs(at(flow, clockS + 1234 + lapS)))
    const { dwellS, arriveS, departS } = flow?.options.run ?? assert.fail(), table = dwellsOf(routes, flow?.route.info.stops.map(({ station }) => station) ?? [])
    assert.ok(isSpread(dwellS, table), `${id} ${dwellS}`)
    assert.ok(departS.slice(1).every((s, i) => s - (arriveS[i + 1] ?? 0) >= 11.5), `${id} 有一站停得太短`)
  }
})

test('3、4 号线共用的一段：两条线的车穿插着来，谁也不压谁', () => {
  for (const id of ['3-north-jiangyang-road-to-shanghai-south-railway-station', '3-shanghai-south-railway-station-to-north-jiangyang-road', '4-inner', '4-outer']) for (const clockS of CLOCKS) {
    const { flows } = trafficOf(id, clockS)
    assert.deepEqual(flows.map(({ route }) => route.info.line).sort(), ['3', '4'])
    /** 停在这一站的时候：每条线的到站时刻 */
    const called = (flow: Flow | undefined, name: string): number[] => {
      assert.ok(flow)
      const stop = flow.route.info.stops.findIndex(({ station }) => station.endsWith(`/${name}`)), seen = new Map<number, number>()
      for (let s = 0; s < 3600; s += 5) for (const own of at(flow, clockS + s)) if (own.isStopped && own.stop === stop && !seen.has(own.id)) seen.set(own.id, s)
      return [...seen.values()]
    }
    for (const name of ['yishan-road', 'zhongshan-park', 'baoshan-road']) {
      const all = flows.flatMap((flow) => called(flow, name)).sort((a, b) => a - b)
      assert.ok(all.length >= 10, `${id} ${name} ${all.length}`)
      all.forEach((s, i) => { if (i > 0) assert.ok(s - (all[i - 1] ?? 0) >= 60, `${id} ${name} ${clockS / 3600} 点：隔 ${s - (all[i - 1] ?? 0)} 秒`) })
    }
  }
})

test('同一颗种子逐位相同，先问后问都一样；换一颗种子就不同；自己到了哪里不影响对向', () => {
  const id = '1-xinzhuang-to-fujin-road', once = trafficOf(id, 36000, 42), again = trafficOf(id, 36000, 42), other = trafficOf(id, 36000, 43)
  const times = [36900.02, 36000, 38000.46, 36010.5]
  assert.deepEqual(times.map((s) => at(once.flows[0], s)), [...times].reverse().map((s) => at(again.flows[0], s)).reverse())
  assert.notDeepEqual(at(once.flows[0], 36000), at(other.flows[0], 36000))
})

// ---- 前车 ----

test('前车早一个间隔；照计划开，它始终早这么多', () => {
  const { ahead } = trafficOf('1-xinzhuang-to-fujin-road', 36000), { run, departS, headwayS } = ahead, left = run.departS.map((s) => departS + s)
  assert.equal(headwayS, 300)
  for (let s = 0; s < 1500; s += 13) assert.deepEqual(aheadAt(ahead, departS + s, left.filter((own) => own <= departS + s)), aheadAt(ahead, departS + s, []))
  assert.equal(aheadAt(ahead, departS + 400 - headwayS, []).x, placeAt(run, 400)?.x)
})

/** 终点站外的尾轨短，前车停在里面时车尾离停车点不到 150 米的交路：美兰湖 85、顾村公园 66、1 号线莘庄 129、5 号线莘庄 86 和 125、浦江线汇臻路 131 米。尾轨外面图上没有轨道，不能停得更远 */
const SHORT_TAILS: ReadonlySet<string> = new Set(['7-huamu-road-to-meilan-lake', 'pujiang-shendu-highway-to-huizhen-road', '15-zizhu-hi-tech-park-to-gucun-park', '1-fujin-road-to-xinzhuang', '5-fengxian-xincheng-to-xinzhuang', '5-minhang-development-zone-to-xinzhuang'])

test('自己开得再快，前面也总空着一段：高峰里每条交路都追不上', () => {
  for (const { id } of drivable) {
    const { ahead } = trafficOf(id, 7.5 * 3600), { run, departS, lengthM } = ahead, left: number[] = []
    // 每一站停最短，站间照理想驾驶再快百分之三
    let clockS = departS - 20, nearestM = Infinity, parkedM = Infinity
    for (const { ideal } of run.legs) {
      left.push(clockS - 3)
      const tookS = (ideal.atS.at(-1) ?? 0) * 0.97, whole = ideal.atS.length - 1
      // 每 8 格（约 40 米）看一次，停车点本身一定要看：前车停着时那里离得最近
      for (const n of [...Array.from({ length: Math.ceil(whole / 8) }, (_, i) => i * 8), whole]) {
        const nowS = clockS + (ideal.atS[n] ?? 0) * 0.97, front = aheadAt(ahead, nowS, left), x = ideal.fromM + n * ideal.stepM
        // 前车到了终点就停在站外，自己进站时离它近一些
        if (front.x <= (run.stopsM.at(-1) ?? 0)) nearestM = Math.min(nearestM, front.x - lengthM - x)
        else parkedM = Math.min(parkedM, front.x - lengthM - x)
      }
      clockS += tookS + 12
    }
    assert.ok(nearestM > 300, `${id}：前车尾巴只差 ${nearestM.toFixed(0)} 米`)
    // 停在终点站外尾轨里的，尾轨短的几座按 64 米；名单以外仍是 150 米
    assert.ok(parkedM > (SHORT_TAILS.has(id) ? 64 : 150), `${id}：停在站外的前车只差 ${parkedM.toFixed(0)} 米`)
  }
})

test('前车未走：尾巴正好停在信号说的地方，放行以后照信号的算法开走，不往回跳', () => {
  const { ahead } = trafficOf('1-xinzhuang-to-fujin-road', 7.5 * 3600), { run, departS, lengthM } = ahead, tailM = (run.stopsM[3] ?? 0) - lengthM - 20
  const event = { kind: 'ahead', stop: 2, tailM, clearTicks: 3000 } as const, left = [0, 1, 2].map((i) => departS + (run.departS[i] ?? 0)), startS = left[2] ?? 0
  assert.equal(aheadAt(ahead, startS - 5, left.slice(0, 2), { event, startS: null }).x, tailM + lengthM)
  let last = 0
  for (let s = 0; s < 300; s += 0.5) {
    const front = aheadAt(ahead, startS + s, left, { event, startS })
    assert.ok(front.x >= last)
    if (s <= 60) assert.equal(front.x - lengthM, tailM)
    last = front.x
  }
  assert.ok(last - lengthM > tailM + 1500)
})

// ---- 站外 ----

test('折返不画：车从站外开进来，收车以后开出去停下，出现和撤掉都在站外，不倒退、不跳', () => {
  assert.deepEqual([yardAt(0), yardAt(999)], [{ awayM: 0, v: 0 }, { awayM: 380, v: 0 }])
  for (const id of ['1-xinzhuang-to-fujin-road', '5-xinzhuang-to-fengxian-xincheng']) {
    const flow = trafficOf(id, 36000).flows[0] ?? assert.fail(), seen = new Map<number, Flowing[]>()
    for (let s = 0; s < 6000; s += 0.5) for (const own of at(flow, 36000 + s)) seen.set(own.id, [...(seen.get(own.id) ?? []), own])
    let whole = 0
    for (const [n, all] of seen) {
      for (const [i, own] of all.entries()) { const last = all[i - 1]; if (last) assert.ok(own.x >= last.x - 1e-6 && own.x - last.x < 15, `${id} ${n}：${last.x} 到 ${own.x}`) }
      const first = all[0], last = all.at(-1)
      if (!first || !last || (first.shown ?? 1) === 1 || (last.shown ?? 1) === 1) continue
      whole++
      const { run } = flow.options
      assert.ok(first.x < (run.stopsM[first.stop] ?? 0) - 370 && last.x > (run.stopsM[last.stop] ?? 0) + 370, `${id} ${n}`)
      assert.ok(all.slice(10, -10).every(({ shown = 1 }) => shown === 1), '路上一直看得见')
    }
    assert.ok(whole >= 3, `${id} 从头看到尾 ${whole} 趟`)
  }
})
