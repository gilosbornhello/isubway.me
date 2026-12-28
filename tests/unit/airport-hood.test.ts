import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { hoodOf, withAdded } from '../../src/line/added-lines.ts'
import { decodeTile, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { eyeOf } from '../../src/world/camera.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { openTracks } from '../../src/world/city-viaducts.ts'
import { zoomSceneOf } from '../../src/world/city-view.ts'
import { createRoutePath, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { METRO_LOW_M, metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../../src/world/main-rail-near.ts'
import { planMainRail } from '../../src/world/main-rail.ts'
import { CHASE_AT, createZoomRig } from '../../src/world/zoom.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, routes, WEST } from './airport.shared.ts'
import { railFaces, type Face } from './body-clear.shared.ts'

// 虹桥2号航站楼站夹在国铁站台中间，两边的雨棚比车顶高。跟车看车外时，从镜头到自己的车顶拉线，不许被雨棚挡住。

type Triple = readonly [number, number, number]
const ROOF_M = 3.88, HEAD_M = 46
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const rise = readRise('shanghai'), heights = createTrackHeights(open, rise && withAdded(rise)), tracks = openTracks(open, heights), cover = metroCover(tracks), beside = metroBeside(tracks), room = metroRoom(openTracks(open, heights, METRO_LOW_M, undefined, true))

function hoodsAt(at: Flat): Face[] {
  const near: StreetTile[] = [], tileOf = (v: number): number => Math.floor(v / TILE_M)
  for (let i = tileOf(at.x - 900); i <= tileOf(at.x + 900); i++) for (let j = tileOf(at.z - 900); j <= tileOf(at.z + 900); j++) {
    const file = new URL(`../../data/shanghai/streets/tiles/t${i}_${j}.bin`, import.meta.url), tile = existsSync(file) ? drain(decodeTile(inflateRawSync(readFileSync(file)), i, j)) : null
    if (tile?.rail) near.push(tile)
  }
  // 站房给轨道让掉了，不画，站台上才有雨棚
  return railFaces(planMainRail(railDataOf(near, cover, () => false, beside, room)), at).filter(({ what }) => what.includes('雨棚'))
}
const cross = (a: Triple, b: Triple): Triple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: Triple, b: Triple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], less = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
/** 两点之间有没有这片面 */
function isBetween(from: Triple, to: Triple, { corners: [a, b, c, d] }: Face): boolean {
  return [[a, b, c], [a, c, d]].some(([p, q, r]) => {
    if (!p || !q || !r) return false
    const ray = less(to, from), e1 = less(q, p), e2 = less(r, p), n = cross(ray, e2), size = dot(e1, n), s = less(from, p), u = dot(s, n) / size, w = cross(s, e1), v = dot(ray, w) / size, t = dot(e2, w) / size
    return Math.abs(size) > 1e-9 && u >= 0 && u <= 1 && v >= 0 && u + v <= 1 && t > 0.001 && t < 0.999
  })
}
/** 车头到车头后 46 m 的车顶，有几成看得见 */
function seenOf(path: ExteriorPath, frontM: number, faces: readonly Face[]): number {
  const rig = createZoomRig(), where = zoomSceneOf(path, frontM, eyeOf(path.frame, frontM))
  rig.jump(CHASE_AT)
  rig.advance(0, where)
  const { x, y, z } = rig.pose(where), spots = Array.from({ length: HEAD_M / 2 }, (_, i) => path.frame.at(frontM - 1 - i * 2))
  return spots.filter((at) => !faces.some((face) => isBetween([x, y, z], [at.x, at.y + ROOF_M, at.z], face))).length / spots.length
}

for (const id of [EAST, WEST]) test(`${id === EAST ? '去浦东' : '去虹桥'}：在虹桥2号航站楼站看车外，看得见自己的车，雨棚不挡；还照侧后方看就全挡住了`, () => {
  const route = routes.route(id), path = createRoutePath(route, heights.along(id)), stop = route.info.stops.find(({ station }) => station.includes('hongqiao')) ?? assert.fail(), { hood: _, ...plain } = path, away = id === EAST ? 1 : -1
  const stopFaces = hoodsAt(path.frame.at(stop.m))
  assert.ok(stopFaces.length > 100, '没有雨棚，量了也白量')
  assert.ok(seenOf(plain, stop.m, stopFaces) < 0.05)
  for (let awayM = 0; awayM <= 400; awayM += 20) {
    const m = stop.m + away * awayM, seen = seenOf(path, m, hoodsAt(path.frame.at(m)))
    assert.ok(seen > 0.95, `离站 ${awayM} m 只看得见 ${Math.round(seen * 100)}%`)
  }
})
test('别的站和别的线，镜头一点没变', () => {
  assert.deepEqual(open.routes.filter(({ id }) => hoodOf(id)).map(({ id }) => id).sort(), [EAST, WEST].sort())
  for (const id of [EAST, WEST]) {
    const route = routes.route(id), path = createRoutePath(route, heights.along(id)), { hood: _, ...plain } = path
    for (const { station, m } of route.info.stops) {
      if (station.includes('hongqiao')) continue
      const [now, was] = [path, plain].map((own) => { const rig = createZoomRig(), where = zoomSceneOf(own, m, eyeOf(own.frame, m)); rig.jump(CHASE_AT); rig.advance(0, where); return rig.pose(where) })
      assert.deepEqual(now, was, station)
    }
  }
})
