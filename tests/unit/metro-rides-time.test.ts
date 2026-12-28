import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serviceOf } from '../../src/line/metro-fleet.ts'
import { optionalRides, rides, type Ride } from '../../src/line/metro-rides.ts'
import { routes } from './airport.shared.ts'
import { driveTrip, tripOf } from './metro-limits.shared.ts'

// 首页短程要短得正好：照限速牌和刹车提示开完，2 到 6 分钟。限速改了、换了区间，这里会报。
const MIN_S = 2 * 60, MAX_S = 6 * 60

function secondsOf({ route, from, to, service }: Ride, assist: boolean): number {
  const only = service ? serviceOf(route, service)?.stops : undefined
  return driveTrip(tripOf(route, { from, to, ...(only && { only }) }, routes), assist).seconds
}

/** 登记的例外。大站车连过三站不停是 16 号线的特色，短的区间里没有；首页写明约几分钟 */
const LONG = ['16']

test('首页短程照提示开完都在 2 到 6 分钟之间，开不开辅助进站都一样；只有 16 号线大站车例外', (t) => {
  assert.deepEqual(rides().filter(({ minutes }) => minutes !== null).map(({ id }) => id), LONG)
  for (const ride of rides().filter(({ id }) => !LONG.includes(id))) {
    for (const assist of [false, true]) {
      const seconds = secondsOf(ride, assist)
      t.diagnostic(`${ride.id}：${Math.round(seconds)} 秒`)
      assert.ok(seconds >= MIN_S && seconds <= MAX_S, `${ride.id} ${ride.stations.join('→')} 要 ${Math.round(seconds)} 秒`)
    }
  }
})

test('开得久的几段，首页写的分钟数和照限速开一遍相差不到半分钟', () => {
  assert.deepEqual(optionalRides().map(({ id, stations }) => [id, stations.join('→')]), [['5-bridge', '江川路→西渡'], ['maglev', '龙阳路→浦东1号2号航站楼'], ['airport', '中春路→景洪路']])
  for (const ride of [...rides(), ...optionalRides()].filter(({ minutes }) => minutes !== null)) assert.ok(Math.abs(secondsOf(ride, true) / 60 - (ride.minutes ?? 0)) <= 0.5, ride.id)
})
