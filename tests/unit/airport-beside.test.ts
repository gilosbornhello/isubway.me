import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { withAdded } from '../../src/line/added-lines.ts'
import { berthOf, createRoutePath } from '../../src/world/exterior.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { aheadsOf, reachOf, withMate } from '../../src/world/exterior-path.ts'
import { MAST_BAND, mouthsOf, WALL_BAND } from '../../src/world/rail-mouths.ts'
import { EAST, open, pack, routes, WEST } from './airport.shared.ts'

// 市域机场线出虹桥后夹在国铁中间走，自己的围栏、支柱不能立在国铁的股道里。

const base = JSON.parse(readFileSync(new URL('../../data/shanghai/track-rise.json', import.meta.url), 'utf8')) as TrackRise, rise = withAdded(base), heights = createTrackHeights(open, rise)
const own = pack.rise.yards ?? assert.fail('没有近旁的国铁')
const pathOf = (id: string) => { const route = routes.route(id), other = routes.route(route.info.opposite); return withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id)) }
const mouthsAt = (id: string) => { const { frame } = pathOf(id); return mouthsOf(frame, rise.yards ?? []) ?? assert.fail('没认出国铁的股道') }

test('近旁的国铁接在地铁场线后面，地铁的一股不少', () => {
  assert.deepEqual(rise.yards, [...base.yards ?? [], ...own])
  for (const line of own) { assert.equal(line.length % 3, 0); assert.ok(line.length >= 6) }
})
test('出虹桥后左边挨着国铁：围栏、支柱都让开；进洞以后没有', () => {
  const mouths = mouthsAt(EAST)
  for (const m of [500, 560, 650]) for (const band of [WALL_BAND, MAST_BAND]) assert.equal(mouths.hits(m, 0, -1, band), true, `${m}`)
  for (const m of [5000, 20_000, 50_000]) for (const side of [-1, 1] as const) assert.equal(mouths.hits(m, 0, side, WALL_BAND), false, `${m}`)
})
test('国铁上桥的坡高出一米多：围栏碰不着，照画；支柱有七米高，要让', () => {
  const mouths = mouthsAt(EAST)
  assert.equal(mouths.hits(805, 0, -1, WALL_BAND), false)
  assert.equal(mouths.hits(805, 0, -1, MAST_BAND), true)
})
test('两头的站台一米没收', () => {
  for (const id of [EAST, WEST]) { const path = pathOf(id); assert.deepEqual(aheadsOf(path, mouthsAt(id)), path.stopsM.map((_, i) => reachOf(path, i).aheadM), id) }
})
