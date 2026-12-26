import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drivable, driveTrip, tripOf } from '../unit/metro-limits.shared.ts'
import type { Drawn, NetClip, NetSeen } from './net-ride.ts'
import { drawsFor, NET, netFaultsOf } from './net-scene.ts'

// 采到的真是那一段吗：先拿对的过一遍，再一样样换掉，看认不认得。

const S = 20, frames = Array.from({ length: 1200 }, (_, i) => ({ atMs: 1000 + i * 16.67 })) as unknown as NetClip['frames'] // 只用到时刻
const people: Drawn = { takes: 'position,stance|sun', times: 60, triangles: 600 }, props: Drawn = { takes: 'at,dye,size|sun', times: 300, triangles: 3000 }
const clip = (name: string, seen: readonly NetSeen[], drawn: readonly Drawn[] = []) => ({ name, seen, drawn: [drawn, drawn] as const, frames })
const run = (station: string, structure: string, distances: readonly number[], kmh = 75): NetSeen[] => distances.map((distanceM) => ({ station: `下一站 ${station}`, kmh, distanceM, structure, areDoorsOpen: false, zoom: 0 }))
const still = (zoom: number): NetSeen[] => [0, 1, 2].map(() => ({ station: '停在 人民广场', kmh: 0, distanceM: null, structure: '地下', areDoorsOpen: true, zoom }))
const tunnel = clip(NET.tunnel, run('一大会址·黄陂南路', '地下', [2570, 2430, 2290, 2150])), elevated = clip(NET.elevated, run('金沙江路', '高架 · 沿途街景示意', [1180, 1030, 892, 750]), [props])
const bridge = clip(NET.bridge, run('西渡', '高架 · 沿途街景示意', [1240, 1100, 970, 832], 72)), stop = clip(NET.stop, still(0), [people]), outside = clip(NET.stopOutside, still(12), [people])
const chase = clip(NET.chase, ['徐家汇', '衡山路', '衡山路'].map((station, i) => ({ station, kmh: i * 35, distanceM: null, structure: '地下 70 km/h', areDoorsOpen: false, zoom: 12 })))
const whole = clip(NET.whole, [0, 40, 60].map((kmh) => ({ station: '徐家汇', kmh, distanceM: null, structure: '地下', areDoorsOpen: false, zoom: 100 })))

test('六个片段都是对的：没有可挑的', () => { for (const one of [tunnel, elevated, bridge, stop, outside, chase, whole]) assert.deepEqual(netFaultsOf(one, S), []) })
test('换掉任何一样都认得出来', () => {
  const change = (one: typeof tunnel, by: Partial<NetSeen>) => ({ ...one, seen: one.seen.map((seen, i) => (i === one.seen.length - 1 ? { ...seen, ...by } : seen)) })
  const cases: readonly (readonly [typeof tunnel, RegExp])[] = [
    [change(tunnel, { kmh: 50 }), /车速 50/], [change(tunnel, { structure: '高架' }), /不全在地下/], [change(tunnel, { distanceM: 2570 }), /走了 0 m/], [change(tunnel, { station: '下一站 静安寺' }), /站名是/], [change(tunnel, { zoom: 12 }), /不在驾驶室/],
    [{ ...elevated, drawn: [[], []] }, /没有画街上的东西/], [change(elevated, { areDoorsOpen: true }), /车门开着/],
    [clip(NET.bridge, run('西渡', '高架', [1100, 960, 830, 690], 72)), /主桥在/], [clip(NET.bridge, run('西渡', '高架', [1390, 1250, 1110, 980], 72)), /主桥在/],
    [change(stop, { areDoorsOpen: false }), /没有一直开着/], [change(stop, { kmh: 3 }), /车在动/], [{ ...stop, drawn: [[{ ...people, times: 19 }], [people]] }, /19、60 个乘客/], [change(stop, { station: '停在 南京东路' }), /站名是/], [change(outside, { zoom: 0 }), /不是跟车/],
    [change(chase, { zoom: 0 }), /不是跟车/], [{ ...chase, seen: chase.seen.map((seen) => ({ ...seen, kmh: 0 })) }, /没有走起来/], [change(whole, { zoom: 80 }), /镜头在/], [{ ...whole, seen: whole.seen.map((seen) => ({ ...seen, kmh: 0 })) }, /车没有走/],
    [{ ...tunnel, frames: tunnel.frames.slice(0, 600) }, /采了 9\.\d+ 秒/], [{ ...tunnel, name: '别的' }, /不认识/],
  ]
  for (const [one, what] of cases) assert.match(netFaultsOf(one, S).join('\n'), what)
})
test('跟车的绘制上限是漫游用例里原有的 70，其余 120', () => { assert.deepEqual([drawsFor(NET.chase), drawsFor(NET.whole), drawsFor(NET.tunnel)], [70, 120, 120]) })

test('内核每步平均不超过 0.2 ms：全网最长的一趟，从头开到尾', (t) => {
  const longest = drivable.map((route) => ({ route, lengthM: (route.stops.at(-1)?.m ?? 0) - (route.stops[0]?.m ?? 0) })).sort((a, b) => b.lengthM - a.lengthM)[0] ?? assert.fail('没有线路')
  const trip = tripOf(longest.route.id), { sim } = trip, step = sim.step.bind(sim), sum = { steps: 0, ms: 0, most: 0 }
  // 只量内核自己，不算司机和限速表
  sim.step = (command) => { const fromMs = performance.now(), events = step(command), ms = performance.now() - fromMs; sum.steps++; sum.ms += ms; sum.most = Math.max(sum.most, ms); return events }
  const { seconds } = driveTrip(trip)
  t.diagnostic(`${longest.route.id}，${(longest.lengthM / 1000).toFixed(1)} km、${longest.route.stops.length} 站，开了 ${(seconds / 60).toFixed(0)} 分钟游戏时间：${sum.steps} 步，平均 ${(sum.ms / sum.steps).toFixed(5)} ms，最慢一步 ${sum.most.toFixed(2)} ms`)
  assert.ok(sum.steps > 100_000)
  assert.ok(sum.ms / sum.steps <= 0.2)
})
