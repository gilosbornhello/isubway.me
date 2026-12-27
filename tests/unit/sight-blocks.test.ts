import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BEIJING } from '../../src/line/cities/beijing.ts'
import { MOSCOW } from '../../src/line/cities/moscow.ts'
import { NEWYORK } from '../../src/line/cities/newyork.ts'
import { GUANGZHOU } from '../../src/line/cities/guangzhou.ts'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { TOKYO } from '../../src/line/cities/tokyo.ts'
import { openEntry, type CityEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { bareGround } from '../../src/line/city-network-load.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { realBody, type Body, type RealShape } from '../../src/world/building-body.ts'
import { isWithin } from '../../src/world/building-shape.ts'
import { clearOf } from '../../src/world/building-yield.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { sectionPoints, zoomSceneOf } from '../../src/world/city-view.ts'
import { createRoutePath } from '../../src/world/exterior.ts'
import { createZoomRig, mix, smooth, zoomFor, type Spot } from '../../src/world/zoom.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

// 停在每个露天站，从车外几个远近看：挡在镜头和列车之间的真楼要压低，看得见车身。

after(() => resetCity())
type Flat = Pick<Spot, 'x' | 'z'>
const CELL_M = 100, AROUND = 4, FAR_M = [50, 70, 100, 150, 220], STREET_M = 0.3
/** 车身上看这几处：离车头多远、轨面以上多高。浅堑里低于路面的那一截归剖开的槽管，这里不看 */
const SEEN = Array.from({ length: 12 }, (_, i) => 4 + i * 8).flatMap((backM) => [2, 3.8].map((highM) => ({ backM, highM })))

/** 二十四处里最多这么多处看不见：拉到 220 m 时，浅堑边上压平的楼还盖得住车身下沿 */
const MOST_HIDDEN = 2

/** 和 city-material.ts 的 lowFor、makeWay 同一条规则，这里镜头总在车外，目标总在车上 */
function lowFor(aim: Flat, eye: Spot, { x, z, radiusM, topM }: Body): number {
  const dx = aim.x - eye.x, dz = aim.z - eye.z, longM = Math.max(Math.hypot(dx, dz), 1), far = smooth(4, 12, longM), t = Math.max(0, Math.min(1, ((x - eye.x) * dx + (z - eye.z) * dz) / (longM * longM)))
  const sideM = Math.hypot(x - eye.x - dx * t, z - eye.z - dz * t) - radiusM, clearM = Math.max(mix(2, 0.3, far), mix(eye.y, 0, Math.min(1, t + radiusM / longM * far)) - 6)
  return topM - Math.max(0, topM - clearM) * (1 - smooth(12, 60, sideM))
}

/** 从镜头到车身上一点，半路有没有楼 */
function isBlocked(eye: Spot, at: Spot, tops: readonly (readonly [Body, number])[]): boolean {
  const dx = at.x - eye.x, dz = at.z - eye.z, longM = Math.hypot(dx, dz)
  return tops.some(([body, topM]) => {
    const near = Math.max(0, Math.min(1, ((body.x - eye.x) * dx + (body.z - eye.z) * dz) / (longM * longM)))
    if (Math.hypot(eye.x + dx * near - body.x, eye.z + dz * near - body.z) > body.radiusM) return false
    for (let m = 0.5; m < longM - 1.6; m++) if (mix(eye.y, at.y, m / longM) < topM && isWithin(body.outer, { x: eye.x + dx * m / longM, z: eye.z + dz * m / longM })) return true
    return false
  })
}

for (const [city, entry] of [['shanghai', null], ['shenzhen', SHENZHEN], ['guangzhou', GUANGZHOU], ['beijing', BEIJING], ['tokyo', TOKYO], ['newyork', NEWYORK], ['moscow', MOSCOW]] as readonly (readonly [string, CityEntry | null])[]) test(`${city}：停在露天站，真楼不挡车外镜头`, async (t) => {
  const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/${city}/${path}`, import.meta.url), 'utf8')) as T
  resetCity()
  if (entry) await openEntry(entry, async (url) => JSON.parse(await readFile(new URL(url), 'utf8')) as unknown)
  const network = read<ShanghaiNetwork>('network.json'), ground = entry ? bareGround(network) : { city: read<ShanghaiCity>('city.json'), corridor: read<ShanghaiCorridor>('corridor.json') }
  const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, existsSync(new URL(`../../data/${city}/track-rise.json`, import.meta.url)) ? read<TrackRise>('track-rise.json') : undefined), isClear = clearOf(createCityMask(ground.city, ground.corridor, network))
  const cells = new Map<string, RealShape[]>(), bodies = new Map<RealShape, Body | null>()
  for (const shape of decodeAll(readStreetFiles(fileURLToPath(new URL(`../../data/${city}/streets`, import.meta.url))), []).flatMap(({ buildings }) => buildings)) {
    const [first] = shape.ring, key = `${Math.floor((first?.x ?? 0) / CELL_M)},${Math.floor((first?.z ?? 0) / CELL_M)}`, own = cells.get(key)
    if (own) own.push(shape); else cells.set(key, [shape])
  }
  const bodyOf = (shape: RealShape): readonly Body[] => {
    if (!bodies.has(shape)) { const body = realBody(shape); bodies.set(shape, body && isClear(body) ? body : null) }
    return [bodies.get(shape) ?? []].flat()
  }
  const seen = new Set<string>(), bad: string[] = [], was = new Set<string>()
  for (const { id, stops } of network.routes) {
    const route = routes.route(id), path = createRoutePath(route, heights.along(id))
    for (const { station } of stops) {
      const { m } = route.stop(station), here = path.frame.at(m), key = [station, here.x / 30, here.z / 30, here.heading * 2].map((own) => (typeof own === 'number' ? Math.round(own) : own)).join(), where = zoomSceneOf(path, m, eyeOf(path.frame, m))
      if (seen.has(key) || where.isBuried) continue
      seen.add(key)
      const near = Array.from({ length: (2 * AROUND + 1) ** 2 }, (_, i) => cells.get(`${Math.floor(here.x / CELL_M) - AROUND + i % (2 * AROUND + 1)},${Math.floor(here.z / CELL_M) - AROUND + Math.floor(i / (2 * AROUND + 1))}`) ?? []).flat().flatMap(bodyOf)
      for (const farM of FAR_M) {
        const rig = createZoomRig()
        rig.jump(zoomFor(farM))
        for (let i = 0; i < 200; i++) rig.advance(1 / 30, where)
        const pose = rig.pose(where), eye = { x: pose.x, y: pose.y - path.groundY, z: pose.z }, [, middle] = sectionPoints(path, m).points
        const count = (tops: readonly (readonly [Body, number])[]): number => SEEN.filter(({ backM, highM }) => { const at = path.frame.at(m - backM); const y = at.y + highM - path.groundY; return y > STREET_M && isBlocked(eye, { x: at.x, y, z: at.z }, tops) }).length
        const name = `${network.stations.find((own) => own.id === station)?.name.zh ?? station} ${id} ${farM} m`, hidden = count(near.map((body) => [body, Math.min(lowFor(pose.focus, eye, body), lowFor(middle, eye, body))]))
        if (hidden > MOST_HIDDEN) bad.push(`${name} ${hidden}/${SEEN.length}`)
        if (farM === 70 && count(near.map((body) => [body, body.topM])) > 0) was.add(name)
      }
    }
  }
  t.diagnostic(`露天停靠 ${seen.size} 处，不压低时 70 m 有 ${was.size} 处被挡${bad.length > 0 ? `，还挡着：${bad.join('；')}` : ''}`)
  assert.ok(seen.size > 40)
  assert.deepEqual(bad, [])
})
