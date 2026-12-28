import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { Mesh, Raycaster, Vector3 } from 'three'
import { withAdded } from '../../src/line/added-lines.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { unpackMoves, type PierPack } from '../../src/line/pier-plan.ts'
import { decodeTile, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { layBridges, ownBridges } from '../../src/world/bridge-style.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { bridgeRuns, levelled, metroDecks, openTracks, piersAlong, thinned } from '../../src/world/city-viaducts.ts'
import { berthOf, createExterior, createRoutePath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { METRO_LOW_M, metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../../src/world/main-rail-near.ts'
import { planMainRail } from '../../src/world/main-rail.ts'
import { standPier } from '../../src/world/street-piers.ts'
import { readRise } from '../../tools/city-rise.ts'
import { EAST, open, routes, WEST } from './airport.shared.ts'
import { deckFaces, gridOf, isHit, pierFaces, railFaces, STEP_M, TUNNEL_M, type Face, type Frame } from './body-clear.shared.ts'

// 市域机场线从头到尾，车身要占的地方不许有站台、墙、桥墩。车宽 3.3 m、高 3.88 m，见 data/shanghai/research/airport-line.json。

const DATA = new URL('../../data/shanghai/', import.meta.url), json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, DATA), 'utf8')) as T
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const rise = readRise('shanghai'), heights = createTrackHeights(open, rise && withAdded(rise)), BODY = { halfM: 1.65, lowM: 0.3, highM: 3.88 }, NEAR_M = 1100
after(() => layBridges(undefined, json('network.json')))
/** 车停在两头时，头尾伸出这条交路的里程多远：起点那头的尾巴，终点那头的头 */
const spanOf = (id: string): readonly [number, number] => { const route = routes.route(id), { stops } = route.info, { lengthM } = fleetOf(id); return [Math.min(0, (stops[0]?.m ?? 0) - lengthM), Math.max(route.lengthM, stops.at(-1)?.m ?? 0)] }

/** 露天一段四周画出来的国铁、桥面、桥墩 */
function hitsOf(id: string): string[] {
  const pack = json<PierPack>('piers.json'), plan = { far: unpackMoves(pack.far), near: Object.fromEntries(Object.entries(pack.near).map(([key, row]) => [key, unpackMoves(row)])) }
  layBridges(undefined, open, plan)
  const track = openTracks(open, heights), sunk = openTracks(open, heights, METRO_LOW_M), tracks = levelled(track), bridges = bridgeRuns(tracks), own = drain(ownBridges(tracks, thinned, sunk))
  const piers = own?.piers ?? piersAlong(bridges, { topM: 2, wideM: 2.4, thickM: 1.8, isEach: pack.isEach ?? false }).flatMap((pier, i) => { const spot = plan.far.get(i); return spot ? standPier(pier, spot) : spot === null ? [] : [pier] })
  const metro = gridOf([...(own?.decks ?? metroDecks(bridges.map((line) => thinned(line)), [0, 0, 0])).flatMap(deckFaces), ...piers.flatMap(pierFaces)])
  const tiles = new Map<string, StreetTile | null>(), plans = new Map<string, (at: Flat) => readonly Face[]>(), cover = metroCover(track), beside = metroBeside(track), room = metroRoom(openTracks(open, heights, METRO_LOW_M, undefined, true))
  const tileAt = (i: number, j: number): StreetTile | null => {
    const key = `${i}_${j}`, file = new URL(`streets/tiles/t${key}.bin`, DATA)
    if (!tiles.has(key)) tiles.set(key, existsSync(file) ? drain(decodeTile(inflateRawSync(readFileSync(file)), i, j)) : null)
    return tiles.get(key) ?? null
  }
  const railAt = (at: Flat) => {
    const key = `${Math.round(at.x / 150)},${Math.round(at.z / 150)}`, had = plans.get(key)
    if (had) return had
    const near: StreetTile[] = [], tileOf = (v: number): number => Math.floor(v / TILE_M)
    for (let i = tileOf(at.x - NEAR_M); i <= tileOf(at.x + NEAR_M); i++) for (let j = tileOf(at.z - NEAR_M); j <= tileOf(at.z + NEAR_M); j++) { const tile = tileAt(i, j); if (tile?.rail) near.push(tile) }
    const made = gridOf(railFaces(planMainRail(railDataOf(near, cover, () => true, beside, room)), at))
    plans.set(key, made)
    return made
  }
  const { frame } = createRoutePath(routes.route(id), heights.along(id)), [fromM, toM] = spanOf(id), out: string[] = []
  let count = 0
  for (let m = fromM; m <= toM; m += STEP_M) {
    const on = frame.at(m) as Frame
    if (on.y < TUNNEL_M) continue
    count++
    for (const face of new Set([...metro(on), ...railAt(on)(on)])) if (isHit(on, face, BODY)) out.push(`${Math.round(m)} m ${face.what}`)
  }
  assert.ok(count > 2900, `露天只量了 ${count} 处`)
  return [...new Set(out)]
}

for (const id of [EAST, WEST]) {
  const name = id === EAST ? '去浦东' : '去虹桥'
  test(`${name}：露天全程，连停在两头时伸出去的一截，车身范围里没有国铁的站台和墙、没有桥面和桥墩`, () => { assert.deepEqual(hitsOf(id), []) })
  test(`${name}：全程本线自己画的站台、墙、洞壁都不伸进车身`, () => {
    const route = routes.route(id), other = routes.route(route.info.opposite), path = withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id)), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() })
    const [fromM, toM] = spanOf(id), VIEW_M = 150, CHORD_M = 15, HALF_M = BODY.halfM - 0.01, highs = [0.6, 2.2, BODY.highM], ray = new Raycaster(), bad: string[] = []
    for (let frontM = Math.max(0, fromM); frontM < toM; frontM += VIEW_M) {
      const origin = path.frame.at(frontM)
      exterior.update({ frontM, doorProgress: 0, origin, grown: 1, lidM: 40, isAlone: true, isCab: true })
      const meshes = [exterior.way, ...exterior.halls].filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.visible)
      for (const mesh of meshes) { mesh.updateMatrixWorld(); mesh.geometry.computeBoundingSphere() }
      const at = (m: number, x: number, h: number) => { const own = path.frame.at(m); return new Vector3(own.x + Math.cos(own.heading) * x - origin.x, own.y + h - origin.y, own.z + Math.sin(own.heading) * x - origin.z) }
      const isBlocked = (a: Vector3, b: Vector3): boolean => { const way = b.clone().sub(a), far = way.length(); ray.set(a, way.normalize()); ray.near = 0; ray.far = far; return ray.intersectObjects(meshes, false).length > 0 }
      for (let m = frontM === 0 ? fromM : frontM; m < Math.min(toM, frontM + VIEW_M); m += CHORD_M) for (const h of highs) {
        // 顺着两边各量一条，再横着量一条：正对来车的面和夹在两边的墙都漏不掉
        if (isBlocked(at(m, -HALF_M, h), at(m + CHORD_M, -HALF_M, h)) || isBlocked(at(m, HALF_M, h), at(m + CHORD_M, HALF_M, h)) || isBlocked(at(m, -HALF_M, h), at(m, HALF_M, h)) || isBlocked(at(m, HALF_M, h), at(m, -HALF_M, h))) bad.push(`${Math.round(m)} m（${path.mate?.boreAt(m) ?? ''}）高 ${h}`)
      }
    }
    exterior.dispose()
    assert.deepEqual(bad, [])
  })
}
