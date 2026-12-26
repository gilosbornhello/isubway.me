import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { looksFor } from '../../src/app/metro-stations.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { BESIDE_QUADS, MATE_QUADS } from '../../src/world/exterior-way.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { createBesides } from '../../src/world/rail-beside.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { intrusions } from './rail-mate.shared.ts'
import { readRise } from '../../tools/city-rise.ts'

// 上海以外打开了的城：站里其余股道也照资料画。块数装不下会直接报错，开不了车，所以每座有这种股道的站都量一遍。
afterEach(() => resetCity())
const FILES = ['metro-doors', 'metro-fleets', 'metro-forms', 'metro-limits', 'metro-power', 'metro-cabs'] as const
const CITIES = readdirSync(new URL('../../src/line/cities', import.meta.url)).map((name) => name.replace('.ts', ''))
for (const city of CITIES) test(`${city}：站里其余股道的限界里没有栏板、柱子、站台，块数装得下`, (t) => {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  resetCity({ id: city, files: Object.fromEntries(FILES.filter((name) => existsSync(url(name))).map((name) => [name, read(name)])) })
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), styles = createStationStyles(read('metro-stations')), done = new Set<string>()
  let most = 0, where = ''
  const bads: string[] = []
  for (const { id } of network.routes) {
    const tracks = besideTracks(network, id)
    if (tracks.length === 0) continue
    const route = routes.route(id), other = routes.route(route.info.opposite), along = heights.along(id), supply = supplyOf(route.info.line), shape = shapeOf(fleetOf(id))
    const mated = withMate(createRoutePath(route, along, berthOf(shape), designStops(route, other, along, looksFor(route.info, undefined, styles))), route, other, heights.along(other.id))
    const besides = createBesides(mated, tracks, (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
    if (!besides) continue
    const path: ExteriorPath = { ...mated, besides, ...(supply && { supply }) }
    for (const m of new Set(besides.list.map(({ stopM }) => stopM))) {
      const here = besides.list.filter(({ stopM }) => stopM === m), key = `${route.info.stops.find((own) => own.m === m)?.station} ${here.map(({ frame: { at } }) => { const { x, z } = at(m); return `${x.toFixed(0)},${z.toFixed(0)}` }).join()} ${route.poseAt(m).x.toFixed(0)}`
      if (done.has(key)) continue
      done.add(key)
      const exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() })
      for (const [by, isCab] of [[-150, false], [0, true], [120, false]] as const) {
        const at = m + by
        if (at < 0 || at > route.lengthM) continue
        exterior.update({ frontM: at, doorProgress: 0, origin: path.frame.at(at), grown: 0, lidM: 6.2, isAlone: true, isCab })
        const count = exterior.way.geometry.drawRange.count / 6
        if (count > most) { most = count; where = key }
        const bad = [exterior.way, ...exterior.halls.filter(({ visible }) => visible)].flatMap((mesh) => intrusions(mesh, path, at))
        if (bad.length) bads.push(`${id} ${key} ${by} ${isCab} ${bad.length} 处：${JSON.stringify(bad.slice(0, 2))}`)
      }
      exterior.dispose()
    }
  }
  t.diagnostic(`${done.size} 处，最多 ${most} 块，在 ${where}`)
  assert.deepEqual(bads, [])
  assert.ok(most < (WAY_QUADS + MATE_QUADS + BESIDE_QUADS) * 0.85, `最多 ${most}`)
})
