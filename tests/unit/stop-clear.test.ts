import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { CITIES } from '../../src/line/cities.ts'
import { unpackMoves, type PierPack, type PierPlan } from '../../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { decodeTile, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { layBridges, ownBridges } from '../../src/world/bridge-style.ts'
import type { Block } from '../../src/world/city-blocks.ts'
import type { Deck, Flat, Point } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { bridgeRuns, levelled, metroDecks, openTracks, piersAlong, thinned } from '../../src/world/city-viaducts.ts'
import { createRoutePath } from '../../src/world/exterior-path.ts'
import { METRO_LOW_M, metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside, metroCover, railDataOf } from '../../src/world/main-rail-near.ts'
import { mainRailAround, PART, planMainRail, type Box, type MainRailPlan } from '../../src/world/main-rail.ts'
import { standPier } from '../../src/world/street-piers.ts'
import { readRise } from '../../tools/city-rise.ts'

// 停准以后往前看：停车位和它前面 200 米里，列车要占的地方不许有别的线的桥面、墙、站台、雨棚和柱子。
// 能开的几座城全部交路、每个站都查。量的是真画出来的面，不是推导用的数。

const DATA = new URL('../../data/', import.meta.url), json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, DATA), 'utf8')) as T
after(() => { dressCity(null); layBridges(undefined, json('shanghai/network.json')) })
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }

/** 车体：半宽、轨面以上从多高到多高。每 STEP_M 量一片 */
const HALF_M = 1.55, LOW_M = 0.3, HIGH_M = 3.8, STEP_M = 2, AHEAD_M = 200, TRAIN_M = 140
/** 比地面低这么多，车就在隧道里了 */
const TUNNEL_M = -3
type Corner = readonly [number, number, number]
interface Face { readonly corners: readonly Corner[]; readonly what: string }
interface Frame extends Point { readonly heading: number }

/** 一片面有没有伸进这一片车体：拿车体的六个面依次去切，切完还有剩就是碰着了 */
function isHit(frame: Frame, { corners }: Face): boolean {
  const cos = Math.cos(frame.heading), sin = Math.sin(frame.heading)
  let left = corners.map(([x, y, z]): Corner => { const dx = x - frame.x, dz = z - frame.z; return [dx * cos + dz * sin, y - frame.y, dx * sin - dz * cos] })
  for (const [axis, sign, most] of [[0, 1, HALF_M], [0, -1, HALF_M], [1, 1, HIGH_M], [1, -1, -LOW_M], [2, 1, STEP_M / 2], [2, -1, STEP_M / 2]] as const) {
    left = left.flatMap((b, i): Corner[] => {
      const a = left.at(i - 1) ?? b, da = most - sign * a[axis], db = most - sign * b[axis], t = da / (da - db)
      const cut: Corner[] = da < 0 !== db < 0 ? [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]] : []
      return db >= 0 ? [...cut, b] : cut
    })
    if (!left.length) return false
  }
  return true
}
/** 方块的六个面。across 是横着的半宽方向 */
function boxFaces({ x, z }: Flat, lowM: number, highM: number, wide: number, long: number, turnRad: number, what: string): Face[] {
  const cos = Math.cos(turnRad), sin = Math.sin(turnRad), at = (a: number, b: number, y: number): Corner => [x + (cos * a * wide + sin * b * long) / 2, y, z + (sin * a * wide - cos * b * long) / 2], ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
  return [...ring.map(([a, b], i): Face => { const [c, d] = ring[(i + 1) % 4] ?? [a, b]; return { what, corners: [at(a, b, lowM), at(c, d, lowM), at(c, d, highM), at(a, b, highM)] } }), ...[lowM, highM].map((y): Face => ({ what, corners: ring.map(([a, b]) => at(a, b, y)) }))]
}
const deckFaces = ({ points, halfM, depthM, depths }: Deck): Face[] => points.flatMap((b, i): Face[] => {
  const a = points[i - 1]
  if (!a) return []
  const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / longM * halfM, nz = (b.x - a.x) / longM * halfM, lowA = a.y - (depths?.[i - 1] ?? depthM), lowB = b.y - (depths?.[i] ?? depthM), at = (side: number, p: Point, y: number): Corner => [p.x + nx * side, y, p.z + nz * side]
  return [[at(-1, a, a.y), at(1, a, a.y), at(1, b, b.y), at(-1, b, b.y)], [at(-1, a, lowA), at(1, a, lowA), at(1, b, lowB), at(-1, b, lowB)], ...[-1, 1].map((side) => [at(side, a, lowA), at(side, a, a.y), at(side, b, b.y), at(side, b, lowB)])].map((corners) => ({ corners, what: '地铁的桥面' }))
})
const pierFaces = ({ x, z, baseM, heightM, eastWestM, northSouthM, turnRad }: Block): Face[] => boxFaces({ x, z }, baseM, baseM + heightM, eastWestM, northSouthM, turnRad, '地铁的桥墩')
const railFaces = (plan: MainRailPlan, focus: Flat): Face[] => {
  const { quads, boxes } = mainRailAround(plan, focus), nameOf = (part: number) => (part === PART.concrete ? '桥身' : part === PART.wall ? '挡墙' : part === PART.bank ? '路堤' : part === PART.roof ? '雨棚' : part === PART.tile || part === PART.edge ? '站台' : '股道')
  return [...quads.filter(({ part }) => part !== PART.wire).map(({ corners, part }): Face => ({ corners: corners.map(({ x, y, z }): Corner => [x, y, z]), what: `国铁私铁的${nameOf(part)}` })), ...boxes.flatMap(({ x, y, z, wide, high, long, heading }: Box) => boxFaces({ x, z }, y, y + high, wide, long, heading, '国铁私铁的柱子'))]
}

const CELL_M = 50, cellOf = (v: number): number => Math.floor(v / CELL_M)
function gridOf(faces: readonly Face[]): (at: Flat) => readonly Face[] {
  const cells = new Map<string, Face[]>()
  for (const face of faces) {
    const xs = face.corners.map(([x]) => x), zs = face.corners.map(([, , z]) => z)
    for (let i = cellOf(Math.min(...xs) - 4); i <= cellOf(Math.max(...xs) + 4); i++) for (let j = cellOf(Math.min(...zs) - 4); j <= cellOf(Math.max(...zs) + 4); j++) { const own = cells.get(`${i},${j}`); if (own) own.push(face); else cells.set(`${i},${j}`, [face]) }
  }
  return ({ x, z }) => cells.get(`${cellOf(x)},${cellOf(z)}`) ?? []
}

/** 国铁那一层和游戏里一样，只看近旁这么远的格子 */
const NEAR_M = 1100
interface Without { /** 国铁不看地铁在哪 */ readonly metro?: boolean; /** 桥墩不挪 */ readonly moves?: boolean; readonly routes?: (id: string) => boolean }
/** 一座城里，哪条交路哪个站被什么挡着、在停车位前面几米 */
function blockedStops(city: string, without: Without = {}): { readonly count: number; readonly blocked: string[] } {
  const network = json<MetroNetwork>(`${city}/network.json`), styleFile = `${city}/street-style.json`, style = city !== 'shanghai' && existsSync(new URL(styleFile, DATA)) ? json<StreetStyle>(styleFile) : null
  const pack = json<PierPack>(`${city}/piers.json`), plan: PierPlan | null = without.moves ? null : { far: unpackMoves(pack.far), near: Object.fromEntries(Object.entries(pack.near).map(([id, row]) => [id, unpackMoves(row)])) }
  dressCity(style)
  layBridges(style?.bridges, network, plan)
  const heights = createTrackHeights(network, readRise(city)), open = openTracks(network, heights), sunk = openTracks(network, heights, METRO_LOW_M), tracks = levelled(open), bridges = bridgeRuns(tracks), own = drain(ownBridges(tracks, thinned, sunk))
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
      for (const { aheadM, on } of [...frames, ...further]) if (on.y > TUNNEL_M) for (const face of [...metro(on), ...near(on)]) if (!found.has(face.what) && isHit(on, face)) found.set(face.what, aheadM)
      for (const [what, aheadM] of found) blocked.push(`${id}${service === undefined ? '' : ' 大站车'} ${names.get(station) ?? station}：${what}，停车位前 ${Math.round(aheadM)} 米`)
    }
  }
  return { count, blocked }
}

for (const { id } of CITIES) test(`${id} 全部交路：停车位和前面 200 米，车要走的地方没有别的线的桥、墙和柱子`, () => {
  const { count, blocked } = blockedStops(id)
  assert.ok(count > 500, `只查了 ${count} 站`)
  assert.deepEqual(blocked, [])
})
test('反例：国铁不看地铁在哪、桥墩不挪，这一条就查得出来', () => {
  const kita = blockedStops('tokyo', { metro: true, routes: (id) => id.startsWith('hibiya') }).blocked
  assert.ok(kita.some((own) => own.startsWith('hibiya-naka-meguro-to-kita-senju 北千住：接着走的国铁私铁股道差 4.5 米')), kita.join('\n'))
  const piersIn = blockedStops('newyork', { moves: true, routes: (id) => /^(l|6)-/.test(id) }).blocked
  assert.ok(piersIn.some((own) => own.includes('百老汇交汇：地铁的桥墩')), piersIn.join('\n'))
})
