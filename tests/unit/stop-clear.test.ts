import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { CITIES } from '../../src/line/cities.ts'
import { unpackMoves, type PierPack, type PierPlan } from '../../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { decodeTile, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { layBridges, ownBridges } from '../../src/world/bridge-style.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { bridgeRuns, levelled, metroDecks, openTracks, piersAlong, thinned } from '../../src/world/city-viaducts.ts'
import { createRoutePath } from '../../src/world/exterior-path.ts'
import { METRO_LOW_M, metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../../src/world/main-rail-near.ts'
import { planMainRail, type MainRailPlan } from '../../src/world/main-rail.ts'
import { standPier } from '../../src/world/street-piers.ts'
import { openNetwork } from '../../tools/open-network.ts'
import { deckFaces, gridOf, isHit, pierFaces, railFaces, STEP_M, TUNNEL_M, type Frame } from './body-clear.shared.ts'

// 停准以后往前看：停车位和它前面 200 米里，列车要占的地方不许有别的线的桥面、墙、站台、雨棚和柱子。
// 能开的几座城全部交路、每个站都查。量的是真画出来的面，不是推导用的数。

const DATA = new URL('../../data/', import.meta.url), json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, DATA), 'utf8')) as T
after(() => { dressCity(null); layBridges(undefined, json('shanghai/network.json')) })
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }

/** 车体，和停车位前后量多远 */
const BODY = { halfM: 1.55, lowM: 0.3, highM: 3.8 }, AHEAD_M = 200, TRAIN_M = 140

/** 国铁那一层和游戏里一样，只看近旁这么远的格子 */
const NEAR_M = 1100
interface Without { /** 国铁不看地铁在哪 */ readonly metro?: boolean; /** 桥墩不挪 */ readonly moves?: boolean; readonly routes?: (id: string) => boolean }
/** 一座城里，哪条交路哪个站被什么挡着、在停车位前面几米 */
async function blockedStops(city: string, without: Without = {}): Promise<{ readonly count: number; readonly blocked: string[] }> {
  const { network, rise } = await openNetwork(city), styleFile = `${city}/street-style.json`, style = city !== 'shanghai' && existsSync(new URL(styleFile, DATA)) ? json<StreetStyle>(styleFile) : null
  const pack = json<PierPack>(`${city}/piers.json`), plan: PierPlan | null = without.moves ? null : { far: unpackMoves(pack.far), near: Object.fromEntries(Object.entries(pack.near).map(([id, row]) => [id, unpackMoves(row)])) }
  dressCity(style)
  layBridges(style?.bridges, network, plan)
  const heights = createTrackHeights(network, rise), open = openTracks(network, heights), sunk = openTracks(network, heights, METRO_LOW_M), tracks = levelled(open), bridges = bridgeRuns(tracks), own = drain(ownBridges(tracks, thinned, sunk))
  const piers = own?.piers ?? piersAlong(bridges, { topM: 2, wideM: 2.4, thickM: 1.8, isEach: pack.isEach ?? false }).flatMap((pier, i) => { const spot = plan?.far.get(i); return spot ? standPier(pier, spot) : spot === null ? [] : [pier] })
  const metro = gridOf([...(own?.decks ?? metroDecks(bridges.map((line) => thinned(line)), [0, 0, 0])).flatMap(deckFaces), ...piers.flatMap(pierFaces)])

  const tiles = new Map<string, StreetTile | null>(), cover = metroCover(open), beside = metroBeside(open), room = metroRoom(city === 'shanghai' ? openTracks(network, heights, METRO_LOW_M, undefined, true) : sunk), plans = new Map<string, { readonly plan: MainRailPlan; readonly near: ReturnType<typeof gridOf> }>()
  const tileAt = (i: number, j: number): StreetTile | null => {
    const key = `${i}_${j}`, file = new URL(`${city}/streets/tiles/t${key}.bin`, DATA)
    if (!tiles.has(key)) tiles.set(key, existsSync(file) ? drain(decodeTile(inflateRawSync(readFileSync(file)), i, j)) : null)
    return tiles.get(key) ?? null
  }
  const railAt = (at: Flat) => {
    const key = `${Math.round(at.x / 60)},${Math.round(at.z / 60)}`, had = plans.get(key)
    if (had) return had
    const near: StreetTile[] = [], tileOf = (v: number): number => Math.floor(v / TILE_M)
    for (let i = tileOf(at.x - NEAR_M); i <= tileOf(at.x + NEAR_M); i++) for (let j = tileOf(at.z - NEAR_M); j <= tileOf(at.z + NEAR_M); j++) { const tile = tileAt(i, j); if (tile?.rail) near.push(tile) }
    const rails = planMainRail(railDataOf(near, cover, () => true, beside, without.metro ? undefined : room)), made = { plan: rails, near: gridOf(railFaces(rails, at)) }
    plans.set(key, made)
    return made
  }
  /** 终点前面没有自己的轨道了。接着国铁私铁走的，看的是接下去那一股 */
  const onwards = ({ runs }: MainRailPlan, end: Flat): Frame[] => {
    const out: Frame[] = []
    for (let at = end, longM = 0; longM < AHEAD_M;) {
      const next = runs.flatMap(({ spots }) => { const [a, z] = [spots[0], spots.at(-1)]; return a && Math.hypot(a.x - at.x, a.z - at.z) < 1 ? [spots] : z && Math.hypot(z.x - at.x, z.z - at.z) < 1 ? [[...spots].reverse()] : [] }).find((spots) => !out.some((p) => spots.slice(1).some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 1)))
      if (!next) break
      next.slice(1).forEach((b, i) => { const a = next[i] ?? b, spanM = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.round(spanM / STEP_M)), heading = Math.atan2(b.x - a.x, a.z - b.z); for (let k = 0; k < n && longM < AHEAD_M; k++, longM += spanM / n) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n, z: a.z + (b.z - a.z) * k / n, heading }) })
      at = next.at(-1) ?? at
    }
    return out
  }

  const routes = createShanghaiRoutes(network), names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), blocked: string[] = []
  let count = 0
  for (const { id, stops, through } of network.routes.filter((route) => without.routes?.(route.id) ?? true)) for (const way of [{ service: undefined, stops }, ...(through ? [{ service: through.services[0], stops: through.stops }] : [])]) {
    const { service } = way
    const route = routes.route(id, service), { frame } = createRoutePath(route, heights.along(id, service))
    for (const { station, m } of way.stops) {
      count++
      const here = frame.at(m), lasts = !route.loop && m + AHEAD_M > route.lengthM, frames = Array.from({ length: (TRAIN_M + AHEAD_M) / STEP_M + 1 }, (_, i) => i * STEP_M - TRAIN_M).filter((aheadM) => m + aheadM >= 0 && (route.loop || m + aheadM <= route.lengthM)).map((aheadM) => ({ aheadM, on: frame.at(m + aheadM) as Frame }))
      if (frames.every(({ on }) => on.y < TUNNEL_M)) continue
      const { plan: rails, near } = railAt(here), restM = route.lengthM - m, further = lasts ? onwards(rails, frame.at(route.lengthM)).map((on, i) => ({ aheadM: restM + i * STEP_M, on })) : []
      const found = new Map<string, number>(), stepM = further[0] ? further[0].on.y - frame.at(route.lengthM).y : 0
      if (Math.abs(stepM) > 0.1) found.set(`接着走的国铁私铁股道差 ${stepM.toFixed(1)} 米，没接上`, restM)
      for (const { aheadM, on } of [...frames, ...further]) if (on.y > TUNNEL_M) for (const face of [...metro(on), ...near(on)]) if (!found.has(face.what) && isHit(on, face, BODY)) found.set(face.what, aheadM)
      for (const [what, aheadM] of found) blocked.push(`${id}${service === undefined ? '' : ' 大站车'} ${names.get(station) ?? station}：${what}，停车位前 ${Math.round(aheadM)} 米`)
    }
  }
  return { count, blocked }
}

for (const { id } of CITIES) test(`${id} 全部交路：停车位和前面 200 米，车要走的地方没有别的线的桥、墙和柱子`, async () => {
  const { count, blocked } = await blockedStops(id)
  assert.ok(count > 500, `只查了 ${count} 站`)
  assert.deepEqual(blocked, [])
})
test('反例：国铁不看地铁在哪、桥墩不挪，这一条就查得出来', async () => {
  const kita = (await blockedStops('tokyo', { metro: true, routes: (id) => id.startsWith('hibiya') })).blocked
  assert.ok(kita.some((own) => own.startsWith('hibiya-naka-meguro-to-kita-senju 北千住：接着走的国铁私铁股道差 4.5 米')), kita.join('\n'))
  const piersIn = (await blockedStops('newyork', { moves: true, routes: (id) => /^(l|6)-/.test(id) })).blocked
  assert.ok(piersIn.some((own) => own.includes('百老汇交汇：地铁的桥墩')), piersIn.join('\n'))
})
