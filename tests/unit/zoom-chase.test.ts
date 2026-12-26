import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PerspectiveCamera, Raycaster, Vector3 } from 'three'
import { loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { createBlocks } from '../../src/world/city-blocks.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { zoomSceneOf } from '../../src/world/city-view.ts'
import { createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { CHASE_AT, createZoomRig, distanceAt, type CameraPose, type ZoomScene } from '../../src/world/zoom.ts'
import { readRise } from '../../tools/city-rise.ts'

// 「回到车头」：露天时从侧后方低处跟车，看得见车身、轨道和前方，不被站棚和楼挡住。
const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('shanghai/network.json'), vehicle = toVehicleData(await loadVehicle(read('vehicles/sh-01a06.json')))
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), DEG = Math.PI / 180
const pathOf = (id: string) => createRoutePath(routes.route(id), heights.along(id))
const ELEVATED = '3-shanghai-south-railway-station-to-north-jiangyang-road', stopM = routes.route(ELEVATED).stop('3/hongkou-football-stadium').m
const sceneAt = (id: string, m: number): ZoomScene => { const path = pathOf(id); return zoomSceneOf(path, m, eyeOf(path.frame, m)) }
function poseAt(where: ZoomScene, value: number = CHASE_AT): CameraPose {
  const rig = createZoomRig()
  rig.jump(value)
  for (let i = 0; i < 400; i++) rig.advance(1 / 60, where)
  return rig.pose(where)
}
const wrap = (rad: number) => Math.atan2(Math.sin(rad), Math.cos(rad))

test('高架上跟车：在侧后方，角度低，车头、车身和前方轨道都在画面里', () => {
  const where = sceneAt(ELEVATED, stopM), pose = poseAt(where), { frame } = pathOf(ELEVATED)
  const side = Math.abs(wrap(pose.yaw - where.heading)) / DEG, down = -pose.pitch / DEG
  assert.ok(side > 24 && side < 50, `偏 ${side.toFixed(0)}°`)
  assert.ok(down > 7 && down < 20, `俯 ${down.toFixed(0)}°，太陡就只看得见站棚`)
  const camera = new PerspectiveCamera(pose.fovDeg, 788 / 528, pose.near, pose.far)
  camera.position.set(pose.x, pose.y, pose.z)
  camera.rotation.set(pose.pitch, -pose.yaw, 0, 'YXZ')
  camera.updateMatrixWorld()
  const on = (m: number, height: number) => { const at = frame.at(m), p = new Vector3(at.x, at.y + height, at.z).project(camera); return { x: (p.x + 1) / 2, y: (1 - p.y) / 2, isAhead: p.z < 1 } }
  const head = on(stopM, 2), second = on(stopM - 24, 2), ahead = on(stopM + 60, 0)
  // 顶上一条是按钮，车头要在它下面
  for (const [name, p] of Object.entries({ head, second, ahead })) assert.ok(p.isAhead && p.x > 0.05 && p.x < 0.95 && p.y > 0.13 && p.y < 0.93, `${name} 不在画面里 ${p.x.toFixed(2)},${p.y.toFixed(2)}`)
  assert.ok(Math.hypot((head.x - second.x) * 788, (head.y - second.y) * 528) > 120, '一节车太小，认不出')
})

test('站棚、栏板和桥面不挡车身：车头两节的侧面和车顶都看得到', () => {
  const path = pathOf(ELEVATED), where = sceneAt(ELEVATED, stopM), pose = poseAt(where), origin = path.frame.at(stopM)
  const exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() })
  exterior.update({ frontM: stopM, doorProgress: 0, origin, grown: 1, lidM: 1, isAlone: true })
  const eye = new Vector3(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z), ray = new Raycaster()
  let seen = 0, tried = 0
  for (let back = 3; back < 46; back += 3) for (const [lateral, height] of [[1.55, 1.3], [1.55, 2.4], [1.2, 3.75], [0, 3.85]] as const) {
    const at = path.frame.at(stopM - back), [x, y, z] = at.place(lateral, height), target = new Vector3(x - origin.x, y - origin.y, z - origin.z), way = target.clone().sub(eye)
    ray.set(eye, way.clone().normalize())
    ray.far = way.length() - 0.2
    tried++
    if (ray.intersectObject(exterior.way).length === 0) seen++
  }
  assert.ok(seen / tried > 0.85, `只看得到 ${seen} / ${tried}`)
  exterior.dispose()
})

test('地下跟车也在侧后方，视线越过剖口的土壁，看得到车头两节的侧面', () => {
  const id = '1-xinzhuang-to-fujin-road', path = pathOf(id)
  for (const station of ['1/xujiahui', '1/peoples-square'] as const) for (const pastM of [0, 500]) {
    const m = routes.route(id).stop(station).m + pastM, where = sceneAt(id, m), pose = poseAt(where), origin = path.frame.at(m)
    assert.ok(where.isBuried && Math.abs(wrap(pose.yaw - where.heading)) > 15 * DEG)
    const exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() }), eye = new Vector3(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z), ray = new Raycaster()
    exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 1.05, isAlone: true })
    let seen = 0
    for (let back = 3; back < 45; back += 3) {
      const [x, y, z] = path.frame.at(m - back).place(1.55, 2.4), way = new Vector3(x - origin.x, y - origin.y, z - origin.z).sub(eye)
      ray.set(eye, way.clone().normalize())
      ray.far = way.length() - 0.2
      if (ray.intersectObject(exterior.way).length === 0) seen++
    }
    assert.ok(seen >= 13, `${station}+${pastM}：只看得到 ${seen} / 14`)
    exterior.dispose()
  }
})

test('全网露天的站：跟车镜头不在楼里，看车头的视线也不被示意的楼挡住', (t) => {
  const mask = createCityMask(read<ShanghaiCity>('shanghai/city.json'), read<ShanghaiCorridor>('shanghai/corridor.json'), network)
  const metro = new Set(network.lines.map(({ id }) => id)), own = network.routes.filter(({ line }) => metro.has(line))
  const stops = own.flatMap((route) => route.stops.map(({ station, m }) => ({ id: route.id, station, m })))
  const blocks = createBlocks({ mask, stops: stops.map(({ id, m }) => routes.route(id).poseAt(m)) }), blockedAt: string[] = []
  let count = 0
  for (const { id, station, m } of stops) {
    const where = sceneAt(id, m)
    if (where.isBuried) continue
    count++
    const pose = poseAt(where), near = blocks.nearCells(pose.x, pose.z, 160).flatMap((cell) => cell.blocks)
    const isHit = Array.from({ length: 24 }, (_, i) => i / 24).some((k) => {
      const x = pose.x + (where.train.x - pose.x) * k, y = pose.y + (where.train.y + 2 - pose.y) * k - where.groundY, z = pose.z + (where.train.z - pose.z) * k
      return near.some((b) => {
        const dx = x - b.x, dz = z - b.z, right = dx * Math.cos(b.turnRad) + dz * Math.sin(b.turnRad), south = dz * Math.cos(b.turnRad) - dx * Math.sin(b.turnRad)
        return y < b.baseM + b.heightM && y > b.baseM && Math.abs(right) < b.eastWestM / 2 + 1 && Math.abs(south) < b.northSouthM / 2 + 1
      })
    })
    if (isHit) blockedAt.push(`${id.split('-')[0]} ${station}`)
  }
  t.diagnostic(`露天停靠点 ${count} 处，被挡 ${blockedAt.length} 处：${blockedAt.join('，')}`)
  assert.ok(count > 100)
  assert.ok(blockedAt.length / count < 0.02, `${blockedAt.length} / ${count}`)
})

test('露天时每个中间值也连续；进出隧道时镜头慢慢换角度，不跳', () => {
  const open: ZoomScene = { ...sceneAt(ELEVATED, stopM) }
  let last = poseAt(open, 0)
  // 0.66 处由跟车转换成上北下南，走动时另有差额慢慢消掉，zoom.test.ts 已查
  for (let i = 1; i <= 320; i++) {
    const value = i / 500, next = poseAt(open, value), reach = Math.max(6, distanceAt(value))
    assert.ok(Math.hypot(next.x - last.x, next.y - last.y, next.z - last.z) < reach * 0.36, `${value} 处跳了`)
    assert.ok(Math.abs(wrap(next.yaw - last.yaw)) < 0.24 && Math.abs(next.pitch - last.pitch) < 0.12, `${value} 处转得太急`)
    last = next
  }
  const rig = createZoomRig(), buried = { ...open, isBuried: true }
  rig.jump(CHASE_AT)
  for (let i = 0; i < 60; i++) rig.advance(1 / 60, buried)
  let before = rig.pose(buried)
  const start = before
  for (let i = 0; i < 300; i++) {
    rig.advance(1 / 60, open)
    const now = rig.pose(open)
    assert.ok(Math.abs(wrap(now.yaw - before.yaw)) < 0.02 && Math.abs(now.pitch - before.pitch) < 0.02)
    before = now
  }
  assert.ok(before.pitch > start.pitch + 5 * DEG, '出了隧道镜头没有放低')
})
