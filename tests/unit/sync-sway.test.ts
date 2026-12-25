import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PerspectiveCamera } from 'three'
import { createRideSound } from '../../src/app/metro-sound.ts'
import { loadLine } from '../../src/line/load.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { eyeOf, FRONT_GAZE, leanOf, placeCamera, swayOf, type SwayMoment } from '../../src/world/camera.ts'
import { createTrackFrame, originMAt } from '../../src/world/frame.ts'

// 车身的晃动和弯道侧倾，见 docs/02 第 11.4 节。只动镜头，由里程、车速和曲率算出，不计时。

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const frame = createTrackFrame(await loadLine(read('lines/cn-shanghai-1/line.json'))), network = read('shanghai/network.json') as ShanghaiNetwork, routes = createShanghaiRoutes(network)
const DEG = Math.PI / 180, fast: SwayMoment = { frontM: 11_500, speedMs: 20, curvature: 1 / 350 }
const along = (change: Partial<SwayMoment>, amount = 1) => Array.from({ length: 4000 }, (_, i) => swayOf({ ...fast, ...change, frontM: 11_000 + i * 0.4 }, amount))
const most = (list: ReturnType<typeof along>): number => Math.max(...list.map(({ lateralM, heightM }) => Math.hypot(lateralM, heightM)))

test('晃动最大 6 毫米；跟着车速和弯变大；停着、设成 0 都一点不动', () => {
  const full = most(along({ speedMs: 40 })), usual = most(along({})), straight = most(along({ curvature: 0 })), slow = most(along({ speedMs: 5 }))
  assert.ok(full <= 0.006 && full > 0.004, `${full}`)
  assert.ok(usual > straight && straight > slow && slow > 0, `${usual} ${straight} ${slow}`)
  assert.ok(Math.abs(most(along({}, 0.5)) / usual - 0.5) < 1e-9, '按设置缩放')
  for (const { lateralM, heightM, rollRad } of [...along({ speedMs: 0 }), ...along({}, 0)]) assert.ok(lateralM === 0 && heightM === 0 && rollRad === 0)
})

test('晃得慢：80 km/h 时一秒不到 3 个来回，每帧不到 1 毫米；同一处同样车速永远一样', () => {
  const speedMs = 80 / 3.6, seconds = 60, list = Array.from({ length: seconds * 60 }, (_, i) => swayOf({ ...fast, speedMs, frontM: 11_000 + speedMs * i / 60 }, 1))
  let turns = 0
  list.slice(1).forEach(({ lateralM, rollRad }, i) => {
    const before = list[i] ?? assert.fail()
    assert.ok(Math.abs(lateralM - before.lateralM) < 0.001 && Math.abs(rollRad - before.rollRad) < 0.05 * DEG)
    if (lateralM * before.lateralM < 0) turns++
  })
  assert.ok(turns / 2 / seconds < 3 && turns / 2 / seconds > 0.4, `${turns / 2 / seconds}`)
  assert.deepEqual(swayOf(fast, 1), swayOf({ ...fast }, 1))
})

test('眼睛和镜头用同一份晃动；不给就和原来一样', () => {
  const origin = frame.at(originMAt(frame, fast.frontM)), sway = swayOf(fast, 1), camera = new PerspectiveCamera(), plain = eyeOf(frame, fast.frontM), moved = eyeOf(frame, fast.frontM, { yaw: 0, pitch: 0, sway })
  assert.deepEqual(eyeOf(frame, fast.frontM, { yaw: 0, pitch: 0 }), plain)
  assert.ok(Math.abs(Math.hypot(moved.x - plain.x, moved.y - plain.y, moved.z - plain.z) - Math.hypot(sway.lateralM, sway.heightM)) < 1e-9 && Math.abs(moved.roll - plain.roll - sway.rollRad) < 1e-12)
  placeCamera(camera, frame, fast.frontM, origin, { ...FRONT_GAZE, sway })
  assert.ok(Math.hypot(camera.position.x + origin.x - moved.x, camera.position.y + origin.y - moved.y, camera.position.z + origin.z - moved.z) < 1e-9 && Math.abs(camera.rotation.z + moved.roll) < 1e-12)
})

test('全网过弯：往弯里侧倾，越急越快越多，最多 2.5°；直线、停着是 0', () => {
  assert.ok(leanOf(20, 1 / 400) > 1 * DEG && leanOf(20, 1 / 400) < 2.5 * DEG)
  assert.ok(leanOf(20, 1 / 300) > leanOf(20, 1 / 600) && leanOf(20, 1 / 400) > leanOf(10, 1 / 400))
  assert.equal(leanOf(20, -1 / 400), -leanOf(20, 1 / 400), '左右对称')
  assert.ok(leanOf(33, 1 / 50) <= 2.5 * DEG)
  assert.deepEqual([leanOf(0, 1 / 300), leanOf(20, 0)], [0, 0])
})

test('44 个方向按上限车速跑：侧倾一秒最多变 5°，不会一下子歪过去', (t) => {
  const own = new Set(network.lines.map(({ id }) => id))
  let worst = { id: '', rate: 0 }, count = 0
  for (const { id } of network.routes.filter(({ line }) => own.has(line))) {
    const route = routes.route(id), fleet = fleetOf(id), rules = rulesOf(fleet), sound = createRideSound({ route, fleet, rules }), stepM = 5, v = rules.topSpeedMs
    let last: number | null = null
    count++
    for (let m = 40; m < route.lengthM - 40; m += stepM) {
      const lean = leanOf(v, sound.bendAt(m)), rate = last === null ? 0 : Math.abs(lean - last) / DEG / (stepM / v)
      if (rate > worst.rate) worst = { id, rate }
      last = lean
    }
  }
  t.diagnostic(`${count} 个方向，最快 ${worst.rate.toFixed(1)}°/秒，在 ${worst.id}`)
  assert.equal(count, 44)
  assert.ok(worst.rate < 5)
})
