import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createRide, DWELL_S, ROAM_KMH } from '../../src/app/atlas-ride.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 数据包已由 data:check 校验
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network)
const NORTH = '1-xinzhuang-to-fujin-road', SOUTH = '1-fujin-road-to-xinzhuang'
const rideAt = (route: string, station?: string) => { const ride = createRide(routes, route); if (station) ride.goTo(station); return ride }
/** 按 60 帧走，直到条件成立 */
function until(ride: ReturnType<typeof createRide>, done: () => boolean, mostS = 4000): number {
  for (let s = 0; s < mostS; s += 1 / 60) { if (done()) return s; ride.advance(1 / 60) }
  return assert.fail('一直没到')
}

test('停在选的站上，里程就是数据里的停靠点；播放前不动', () => {
  const ride = rideAt(NORTH, '1/xujiahui')
  assert.equal(ride.m, routes.route(NORTH).stop('1/xujiahui').m)
  assert.equal(ride.at?.station, '1/xujiahui')
  assert.equal(ride.next?.station, '1/hengshan-road')
  ride.advance(5)
  assert.equal(ride.m, routes.route(NORTH).stop('1/xujiahui').m)
  assert.equal(ride.speedMs, 0)
})

test('走起来平稳加减速，不超过漫游速度，正好停在下一站，停一会儿再走', () => {
  const ride = rideAt(NORTH, '1/xujiahui'), stop = routes.route(NORTH).stop('1/hengshan-road')
  ride.play(true)
  let last = 0, most = 0
  until(ride, () => {
    assert.ok(Math.abs(ride.speedMs - last) < 0.06 || ride.speedMs === 0, `车速突变 ${last} → ${ride.speedMs}`)
    last = ride.speedMs; most = Math.max(most, last)
    return ride.at?.station === '1/hengshan-road'
  })
  assert.equal(ride.m, stop.m)
  assert.ok(most * 3.6 <= ROAM_KMH + 1e-6 && most * 3.6 > ROAM_KMH * 0.9, `最快 ${most * 3.6}`)
  const waited = until(ride, () => ride.at === null)
  assert.ok(Math.abs(waited - DWELL_S) < 0.1, `停了 ${waited} 秒`)
  assert.equal(ride.next?.station, '1/changshu-road')
})

test('倍速只快慢不同，停的站一个不少；大步长也不会冲过站', () => {
  for (const rate of [1, 4, 16] as const) {
    const ride = rideAt('3-shanghai-south-railway-station-to-north-jiangyang-road'), seen: string[] = []
    ride.play(true); ride.setRate(rate)
    for (let i = 0; i < 400_000 && seen.length < 6; i++) { ride.advance(rate === 16 ? 0.25 : 1 / 30); const id = ride.at?.station; if (id && seen.at(-1) !== id) seen.push(id) }
    assert.deepEqual(seen, routes.route(ride.route.id).info.stops.slice(0, 6).map(({ station }) => station), `${rate} 倍`)
  }
})

test('开到终点折返：换成相反方向，从同一站出发，一直走得下去', () => {
  const ride = rideAt(NORTH, '1/fujin-road')
  assert.equal(ride.hop(1), false)
  ride.play(true)
  until(ride, () => ride.route.id === SOUTH)
  assert.equal(ride.at?.station, '1/fujin-road')
  assert.equal(ride.next?.station, routes.route(SOUTH).info.stops[1]?.station)
  until(ride, () => ride.at?.station === routes.route(SOUTH).info.stops[1]?.station)
  assert.ok(ride.m > routes.route(SOUTH).stop('1/fujin-road').m)
})

test('4 号线内外圈一直绕，里程接着涨，过了起点朝向不跳', () => {
  for (const id of ['4-inner', '4-outer']) {
    const ride = rideAt(id), { info } = routes.route(id), last = info.stops.at(-1) ?? assert.fail()
    ride.goTo(last.station)
    assert.equal(ride.next?.station, info.stops[0]?.station)
    ride.play(true)
    let heading = ride.route.poseAt(ride.m).headingRad, m = ride.m
    until(ride, () => {
      const now = ride.route.poseAt(ride.m).headingRad
      assert.ok(ride.m >= m && ride.m - m < 1, `${id} 里程从 ${m} 跳到 ${ride.m}`)
      m = ride.m
      assert.ok(Math.abs(now - heading) < 0.05, `${id} 朝向跳了 ${now - heading}`)
      heading = now
      return ride.at?.station === info.stops[1]?.station
    })
    assert.equal(ride.route.id, id)
    assert.ok(ride.progress >= 0 && ride.progress < 0.2)
  }
})

test('前后跳站：行车途中往后是刚过的站，到头不再动；环线首尾相接', () => {
  const ride = rideAt(NORTH, '1/xujiahui')
  assert.equal(ride.hop(1), true)
  assert.equal(ride.at?.station, '1/hengshan-road')
  ride.play(true)
  until(ride, () => ride.at === null && ride.m > routes.route(NORTH).stop('1/hengshan-road').m + 200)
  ride.hop(-1)
  assert.equal(ride.at?.station, '1/hengshan-road')
  ride.goTo(ride.route.info.stops[0]?.station ?? '')
  assert.equal(ride.hop(-1), false)
  const loop = rideAt('4-inner'), names = loop.route.info.stops.map(({ station }) => station)
  loop.hop(-1)
  assert.equal(loop.at?.station, names.at(-1))
  loop.hop(1)
  assert.equal(loop.at?.station, names[0])
})

test('换线、换分支：同一站都停就留在原处，否则到最近的一站；反向也留在同一站', () => {
  const ride = rideAt('11-disney-resort-to-north-jiading', '11/xujiahui')
  ride.choose('11-disney-resort-to-huaqiao')
  assert.equal(ride.at?.station, '11/xujiahui')
  ride.reverse()
  assert.equal(ride.route.id, '11-huaqiao-to-disney-resort')
  assert.equal(ride.at?.station, '11/xujiahui')
  ride.choose(NORTH, '1/xujiahui')
  assert.equal(ride.at?.station, '1/xujiahui')
  // 花桥支线的站不在嘉定北方向上，落到分岔口附近停的站
  const branch = rideAt('11-disney-resort-to-huaqiao', '11/huaqiao')
  branch.choose('11-disney-resort-to-north-jiading')
  assert.ok(branch.route.info.stops.some(({ station }) => station === branch.at?.station))
})

test('数据里 46 条交路（19 条线 44 条、磁浮 2 条）都能从头站走到末站，站序与数据一致', () => {
  const metro = new Set(network.lines.map(({ id }) => id)), own = network.routes.filter(({ line }) => metro.has(line))
  assert.deepEqual([network.lines.length, network.routes.length, own.length, network.routes.length - own.length], [19, 46, 44, 2])
  assert.equal(network.lines.reduce((sum, { stations }) => sum + stations.length, 0), 523)
  for (const { id, stops, loop } of network.routes) {
    const ride = rideAt(id), seen = [ride.at?.station]
    while (seen.length < stops.length) { assert.ok(ride.hop(1), id); seen.push(ride.at?.station) }
    assert.deepEqual(seen, stops.map(({ station }) => station), id)
    assert.equal(ride.next === null, loop === null, id)
  }
})
