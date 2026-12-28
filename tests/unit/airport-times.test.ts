import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { planDuty } from '../../src/core/metro-duty.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { dwellsOf, easesHere } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import type { Research } from '../../tools/airport.ts'
import { EAST, routes, WEST } from './airport.shared.ts'

// 机场线各站几点发车照公开的首班时刻，不照全市推定的停站秒数。

const { model } = (JSON.parse(readFileSync(new URL('../../data/shanghai/research/airport-line.json', import.meta.url), 'utf8')) as Research).lines.airport
const { value } = (model['service'] as unknown as { firstLastByStation: { value: { toPudong: [string, string][]; toHongqiao: [string, string][] } } }).firstLastByStation // tools/airport.ts 照同样的样子读，样子不对那边先报错
const secondsOf = (clock: string | undefined): number => { const [hour = NaN, minute = NaN] = (clock ?? '').split(':').map(Number); return hour * 3600 + minute * 60 }
const dutyOf = (id: string, from: string | undefined, departS: number) => {
  const route = routes.route(id), fleet = fleetOf(id), plan = planTrip(route, from), limits = tripLimits(limitsOf(id), plan, false)
  return planDuty({ ...plan, limits, lengthM: fleet.lengthM, ...easesHere() }, rulesOf(fleet), departS, departS, dwellsOf(routes, plan.stations))
}

for (const [id, times] of [[EAST, value.toPudong.map(([first]) => first)], [WEST, value.toHongqiao.map(([first]) => first).reverse()]] as const) test(`${id === EAST ? '去浦东' : '去虹桥'}：各站发车和公开的首班时刻一样`, (t) => {
  const { stops } = dutyOf(id, undefined, secondsOf(times[0])), arriveS = stops.at(-1)?.arriveS ?? NaN
  assert.deepEqual(stops.slice(0, -1).map(({ departS }) => departS), times.slice(0, -1).map(secondsOf))
  // 最后一段没有停站可以匀，只能照限速推算。公开时刻只到分，差不到两分钟
  assert.ok(Math.abs(arriveS - secondsOf(times.at(-1))) < 120, `${arriveS - secondsOf(times.at(-1))}`)
  t.diagnostic(`全程 ${Math.round((arriveS - secondsOf(times[0])) / 6) / 10} 分，公开 ${(secondsOf(times.at(-1)) - secondsOf(times[0])) / 60} 分`)
  // 从半路开，后面几站照样对得上
  const from = routes.route(id).info.stops[2]?.station
  assert.deepEqual(dutyOf(id, from, secondsOf(times[2])).stops.slice(0, -1).map(({ departS }) => departS), times.slice(2, -1).map(secondsOf))
})
test('别的线不受影响，只问一站时照全市的算', () => {
  assert.deepEqual(dwellsOf(routes, ['1/lianhua-road', '1/xujiahui']), [30, 50])
  assert.deepEqual(dwellsOf(routes, ['airport/south-sanlin']), [30])
})
