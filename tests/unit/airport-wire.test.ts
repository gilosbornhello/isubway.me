import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Mesh, Raycaster, Vector3 } from 'three'
import { withAdded } from '../../src/line/added-lines.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { unpackDecks, type RoadDeckPack } from '../../src/line/road-decks.ts'
import { lowBridgesOf } from '../../src/world/low-bridges.ts'
import { contactHeightAt, overheadOf } from '../../src/world/power-draw.ts'
import { clearOf, tubeReach, USUAL } from '../../src/world/rail-clear.ts'
import { undersideAt } from '../../src/world/street-deck.ts'
import { oversOf } from '../../src/world/street-over.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, routes, WEST } from './airport.shared.ts'

// 受电弓落下时高 4.64 m（data/shanghai/research/airport-line.json 的来源 emu-4）。接触线要比它高，弓子滑板走的地方全程不许有东西。
const STOWED_M = 4.64, HEAD_HALF_M = 0.7
const rise = readRise('shanghai'), heights = createTrackHeights(open, rise && withAdded(rise))
const pathOf = (id: string) => { const route = routes.route(id), other = routes.route(route.info.opposite); return withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id)) }

test('接触线全线高过落下的受电弓，圆洞和站厅的顶又高过接触线；别的线还是原来的尺寸', () => {
  for (const id of [EAST, WEST]) {
    const path = pathOf(id), clear = clearOf(path), { lengthM } = routes.route(id)
    for (let m = 0; m < lengthM; m += 25) assert.ok(contactHeightAt(path, m) > STOWED_M + 0.2, `${id} ${m} ${contactHeightAt(path, m)}`)
    assert.ok(clear.roofM > clear.wireUnderM + 0.5 && clear.centreM + clear.radiusM > clear.wireUnderM + 0.5)
    // 车宽 3.3 m，车顶高 3.88 m，圆洞在这个高度还要宽过车
    assert.ok(tubeReach(clear, 3.88) > 1.65 + 0.5 && tubeReach(clear, clear.wireUnderM) > HEAD_HALF_M + 0.5)
  }
  const usual = clearOf(createRoutePath(routes.route('1-fujin-road-to-xinzhuang'), () => 0))
  assert.deepEqual([usual, usual.wireUnderM, usual.wireOpenM], [USUAL, 4.05, 4.6])
})

for (const id of [EAST, WEST]) test(`${id === EAST ? '去浦东' : '去虹桥'}：受电弓滑板走的地方，站里、洞口、换洞形处都没有东西挡着`, () => {
  const path = pathOf(id), route = routes.route(id), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), boreAt = (m: number) => path.mate?.boreAt(m) ?? ''
  const spots = new Set(route.info.stops.map(({ m }) => m))
  for (let m = 40; m < route.lengthM - 40; m++) if (boreAt(m) !== boreAt(m + 1)) spots.add(m)
  for (let m = 500; m < route.lengthM; m += 4000) spots.add(m)
  const bad: string[] = []
  for (const spot of spots) {
    const frontM = Math.max(5, Math.min(route.lengthM - 5, spot - 20)), origin = path.frame.at(frontM)
    exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 40, isAlone: true, isCab: true })
    const meshes = [exterior.way, ...exterior.halls].filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.visible)
    for (const mesh of meshes) { mesh.updateMatrixWorld(); mesh.geometry.computeBoundingSphere() }
    // 一小段一小段往前量，弯道上也贴着中线
    for (let m = frontM; m < Math.min(route.lengthM - 6, frontM + 130); m += 5) for (const x of [-HEAD_HALF_M, HEAD_HALF_M]) for (const h of [STOWED_M, 5.02]) {
      const at = (by: number) => { const own = path.frame.at(by); return new Vector3(own.x + Math.cos(own.heading) * x - origin.x, own.y + h - origin.y, own.z + Math.sin(own.heading) * x - origin.z) }
      const from = at(m), way = at(m + 5).sub(from), far = way.length()
      const hit = new Raycaster(from, way.normalize(), 0, far).intersectObjects(meshes, false)[0]
      if (hit) bad.push(`${Math.round(m)} m（${boreAt(m)}）离中线 ${x}、高 ${h}`)
    }
  }
  exterior.dispose()
  assert.deepEqual(bad, [])
})

for (const id of [EAST, WEST]) test(`${id === EAST ? '去浦东' : '去虹桥'}：地下每一处换洞形、进出站的地方，从驾驶室里往四面看都有墙有顶`, () => {
  const path = pathOf(id), route = routes.route(id), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), boreAt = (m: number) => path.mate?.boreAt(m) ?? ''
  const bad: string[] = []
  let looked = 0
  for (let spot = 40; spot < route.lengthM - 40; spot++) if (boreAt(spot) !== boreAt(spot + 1)) for (const backM of [25, 8]) {
    const frontM = Math.max(5, spot - backM), origin = path.frame.at(frontM)
    if (path.groundY - origin.y < 7) continue
    exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 40, isAlone: true, isCab: true })
    const meshes = [exterior.way, ...exterior.halls].filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.visible)
    for (const mesh of meshes) { mesh.updateMatrixWorld(); mesh.geometry.computeBoundingSphere() }
    const next = path.frame.at(frontM + 5), ahead = new Vector3(next.x - origin.x, 0, next.z - origin.z).normalize(), right = new Vector3(Math.cos(origin.heading), 0, Math.sin(origin.heading)), tan = (degrees: number) => Math.tan(degrees * Math.PI / 180)
    // 正前方是洞的深处，不算
    for (let a = -40; a <= 40; a += 4) for (let b = -14; b <= 30; b += 4) if (Math.abs(a) >= 6 || Math.abs(b) >= 5) {
      looked++
      const way = ahead.clone().addScaledVector(right, tan(a)).add(new Vector3(0, tan(b), 0)).normalize()
      if (!new Raycaster(new Vector3(0, 2.5, 0), way, 0.1, 400).intersectObjects(meshes, false)[0]) bad.push(`${spot} m 前 ${backM} m：左右 ${a}°、上下 ${b}°`)
    }
  }
  exterior.dispose()
  assert.deepEqual(bad, [])
  assert.ok(looked > 5000, `${looked}`)
})

/** 带电的线离桥底至少这么远。25 千伏交流的静态空气间隙 */
const AIR_M = 0.3
test('露天一段从上面过的路桥和高架，桥底离接触线、承力索、腕臂和柱顶都隔得开', (t) => {
  const decks = unpackDecks(JSON.parse(readFileSync(new URL('../../data/shanghai/road-decks.json', import.meta.url), 'utf8')) as RoadDeckPack), overs = oversOf(rise?.overs), wrong: string[] = []
  let least = Infinity, over = 0
  for (const id of [EAST, WEST]) {
    const route = routes.route(id), own_ = pathOf(id), path = { ...own_, lows: lowBridgesOf(own_.frame, (x, z) => route.project(x, z).m, overs) }, line = overheadOf(path)
    const spots = Array.from({ length: Math.floor(route.lengthM / 2) }, (_, i) => i * 2).filter((m) => path.groundY - path.frame.at(m).y < 1.2).map((m) => ({ m, own: path.frame.at(m) })), xs = spots.map(({ own }) => own.x), zs = spots.map(({ own }) => own.z)
    const [w, e, n, s] = [Math.min(...xs) - 20, Math.max(...xs) + 20, Math.min(...zs) - 20, Math.max(...zs) + 20]
    const pieces = [...decks, ...overs.map(({ points }) => points)].flatMap((points) => points.slice(1).map((b, i) => [points[i] ?? b, b])).filter(([a, b]) => a && b && Math.max(a.x, b.x) > w && Math.min(a.x, b.x) < e && Math.max(a.z, b.z) > n && Math.min(a.z, b.z) < s)
    for (const { m, own } of spots) {
      const near = pieces.filter(([a, b]) => a && b && Math.min(a.x, b.x) - 30 < own.x && Math.max(a.x, b.x) + 30 > own.x && Math.min(a.z, b.z) - 30 < own.z && Math.max(a.z, b.z) + 30 > own.z)
      const side = path.masts?.sideAt(m) ?? 1
      // 前三样带电；柱顶接地，不碰着就行
      for (const [[x, y, z], needM, name] of [[line.wireAt(m), AIR_M, '接触线'], [line.carrierAt(m), AIR_M, '承力索'], [own.place(side * 2, line.carrierAt(m)[1] - own.y), AIR_M, '腕臂'], [own.place(side * 4.1, contactHeightAt(path, m) + 1.5), 0.1, '柱顶']] as const) for (const piece of near) {
        const bottom = undersideAt(piece, { x, z })
        if (bottom === null || bottom < own.y) continue
        over++; least = Math.min(least, bottom - y)
        if (bottom - y < needM) wrong.push(`${id} ${m} m ${name} ${(bottom - y).toFixed(2)}`)
      }
    }
  }
  t.diagnostic(`桥下量了 ${over} 处，最小 ${least.toFixed(2)} m`)
  assert.deepEqual(wrong, [])
  assert.ok(over > 0)
})
