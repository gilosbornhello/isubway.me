import { riverBridgeOf } from '../line/river-bridge.ts'
import { createCityMask, isNearSegment, type CityMask } from '../line/shanghai-mask.ts'
import { createShanghaiRoutes, type RouteGeometry, type ShanghaiRoutes } from '../line/shanghai-route.ts'
import type { MetroNetwork, MetroRoute, ShanghaiCity, ShanghaiCorridor } from '../line/shanghai-schema.ts'
import { createStreetScenes, pairKey, STREET, type StreetKind } from '../line/street-scenes.ts'
import { chance } from './city-districts.ts'
import type { Flat, Point } from './city-geometry.ts'

// 沿途街道铺在哪里：贴着轨道两侧各一条单向的路，遇到江河、公园、地标、真实道路和别的轨道就断开或往外让。
// 上下行用同一条中线，所以两个方向看到的是同一条街。位置是示意，资料里没有这些路。

export interface Street {
  readonly id: number
  readonly line: string
  readonly kind: StreetKind
  /** 顺着行车方向。y 是路面高度，地面街道为 0 */
  readonly points: readonly Point[]
  /** 每一点的里程 */
  readonly at: readonly number[]
  readonly lengthM: number
  /** 街道中点旁边的轨道中线 */
  readonly railAt: Flat
  /** 不给就是沿途街道的样子：两条车道、street-scenes.json 里的车速 */
  readonly lanes?: 1 | 2
  readonly speedKmh?: number
}
export interface StreetPlan {
  readonly streets: readonly Street[]
  near(x: number, z: number, reachM: number): Street[]
  /** 碰不碰得到车道和人行道 */
  touches(x: number, z: number, marginM: number): boolean
  /** 街面和街边一排房子占的地方，别的示意街区要让开 */
  reserves(x: number, z: number, marginM: number): boolean
  /** street 的沿街能不能在这里放半径 reachM 的东西 */
  isFree(street: Street, x: number, z: number, reachM: number): boolean
}
export interface StreetData { readonly network: MetroNetwork; readonly city: ShanghaiCity; readonly corridor: ShanghaiCorridor }

const STEP_M = 20
/** 贴着轨道放不下，就往外挪这么多再试 */
const SHIFTS_M = [0, 15, 31, 48] as const
/** 滨水带让出来 */
const BANK_M = 40
/** 两条线离得这么近，算同一条走廊，只铺一次 */
const SAME_WAY_M = 42
/** 对向轨道离得比这还远，就各走各的 */
const PAIR_M = 90
export const WALK_M = STREET.halfM + STREET.walkM
/** 沿街一排地块多深，郊外多排几排 */
export const ROW_M = 46
/** 房子离大桥匝道中线至少这么远 */
const RAMP_KEEP_M = 8
export const rowsOf = ({ id }: StreetKind): number => (id === 'field' ? 4 : id === 'village' ? 3 : id === 'park' || id === 'port' || id === 'river' ? 2 : 1)
const reserveOf = (kind: StreetKind) => WALK_M + 6 + rowsOf(kind) * ROW_M

/** 一批带宽度的折线，按格子存。每段记得属于哪条街 */
function createBands() {
  const CELL = 200, cells = new Map<number, number[]>(), data: number[] = [], keyOf = (i: number, j: number) => (i + 4096) * 8192 + j + 4096
  const range = (a: number, b: number, reachM: number) => [Math.floor((Math.min(a, b) - reachM) / CELL), Math.floor((Math.max(a, b) + reachM) / CELL)] as const
  function some(x: number, z: number, marginM: number, use: (owner: number) => boolean): boolean {
    const [i0, i1] = range(x, x, marginM), [j0, j1] = range(z, z, marginM)
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const list = cells.get(keyOf(i, j))
      if (list) for (const at of list) {
        const reachM = (data[at + 4] ?? 0) + marginM
        if (reachM > 0 && isNearSegment(x, z, data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0, data[at + 3] ?? 0, reachM) && use(data[at + 5] ?? 0)) return true
      }
    }
    return false
  }
  return {
    add(line: readonly Flat[], halfM: number, owner: number): void {
      line.forEach((b, k) => {
        const a = line[k - 1]
        if (!a) return
        const at = data.push(a.x, a.z, b.x, b.z, halfM, owner) - 6, [i0, i1] = range(a.x, b.x, halfM), [j0, j1] = range(a.z, b.z, halfM)
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const list = cells.get(keyOf(i, j)); if (list) list.push(at); else cells.set(keyOf(i, j), [at]) }
      })
    },
    some,
  }
}

/** 轨道走廊上的一点：中线、朝向、中线离两边轨道多远 */
interface Way extends Flat { readonly heading: number; readonly halfM: number; readonly kind: StreetKind }

/** 旁边对向轨道上最近的一点。从估计的里程出发，沿切线修几次就到 */
function besides(route: RouteGeometry, guessM: number, { x, z }: Flat): Flat | null {
  let m = guessM
  for (let i = 0; i < 4; i++) {
    const p = route.poseAt(route.loop ? m : Math.max(0, Math.min(route.lengthM, m)))
    m = (route.loop ? m : p.m) + (x - p.x) * Math.sin(p.headingRad) - (z - p.z) * Math.cos(p.headingRad)
  }
  const at = route.poseAt(route.loop ? m : Math.max(0, Math.min(route.lengthM, m)))
  return Math.hypot(at.x - x, at.z - z) < PAIR_M ? at : null
}

/** 一条交路上还没铺过的区间，逐段给出走廊 */
function* waysOf(info: MetroRoute, routes: ShanghaiRoutes, kindOf: (a: string, b: string) => StreetKind, done: Set<string>): Generator<Way[]> {
  const route = routes.route(info.id), back = routes.route(info.opposite), backM = new Map(back.info.stops.map(({ station, m }) => [station, m]))
  let run: Way[] = []
  for (const [i, { station, m: fromM }] of info.stops.entries()) {
    const next = info.stops[i + 1] ?? (info.loop ? info.stops[0] : undefined)
    if (!next || done.has(pairKey(station, next.station))) {
      if (run.length > 1) yield run
      run = []
      continue
    }
    done.add(pairKey(station, next.station))
    const kind = kindOf(station, next.station), toM = next.m > fromM ? next.m : next.m + route.lengthM, count = Math.max(1, Math.round((toM - fromM) / STEP_M))
    const startM = backM.get(station) ?? 0, endM = backM.get(next.station) ?? 0, spanM = startM > endM ? startM - endM : startM + back.lengthM - endM
    for (let k = 0; k <= count; k++) {
      const p = route.poseAt(fromM + (toM - fromM) * k / count), q = besides(back, startM - spanM * k / count, p), at = q ? { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 } : p
      run.push({ ...at, heading: p.headingRad, halfM: q ? Math.hypot(p.x - q.x, p.z - q.z) / 2 : 0, kind })
    }
  }
  if (run.length > 1) yield run
}
/** 站台两头轨道会忽然分开，街道提前慢慢让，不拐急弯 */
function smoothed(ways: readonly Way[]): number[] {
  const REACH = 6, half = ways.map((w) => w.halfM), near = (list: readonly number[], i: number) => list.slice(Math.max(0, i - REACH), i + REACH + 1)
  const widest = half.map((_, i) => Math.max(...near(half, i)))
  return widest.map((_, i) => { const own = near(widest, i); return own.reduce((a, b) => a + b, 0) / own.length })
}

/** known 是同一份资料已经算好的街道，给了就不再铺一遍 */
export function* createStreetPlan({ network, city, corridor }: StreetData, known: readonly Street[] | null = null): Generator<void, StreetPlan> {
  const routes = createShanghaiRoutes(network), scenes = createStreetScenes(network), mask = createCityMask(city, corridor, network), bare = { ...city, landmarks: [], expressways: [], parks: [] }
  const wet: CityMask = createCityMask(bare, { ...corridor, roads: [], parks: [] }, { tracks: [] })
  const streets: Street[] = [], done = new Set<string>(), ways = createBands(), paved = createBands(), rows = createBands()
  const isDry = (x: number, z: number, marginM: number) => !['sea', 'river', 'water'].includes(wet.coverAt(x, z, marginM))
  yield

  /** 走廊的一侧。side 1 是顺行方向的右手边，-1 是对向 */
  function pave(line: string, run: readonly Way[], half: readonly number[], isNew: readonly boolean[], side: 1 | -1): void {
    let own: Point[] = [], shift = 0, kind: StreetKind | null = null, middle: Way[] = []
    const placeOf = (w: Way, i: number, byM: number): Point => { const offM = side * ((half[i] ?? 0) + STREET.clearM + byM); return { x: w.x + Math.cos(w.heading) * offM, y: 0, z: w.z + Math.sin(w.heading) * offM } }
    const isOpen = (p: Flat) => mask.coverAt(p.x, p.z, WALK_M - 0.5) === 'open' && isDry(p.x, p.z, WALK_M + BANK_M) && !paved.some(p.x, p.z, WALK_M, (id) => id < first)
    const first = streets.length
    const close = (): void => {
      const points = side === 1 ? own : [...own].reverse(), at = [0], railAt = middle[middle.length >> 1]
      points.forEach((p, i) => { const q = points[i - 1]; if (q) at.push((at[i - 1] ?? 0) + Math.hypot(p.x - q.x, p.z - q.z)) })
      const lengthM = at.at(-1) ?? 0
      if (kind && railAt && lengthM >= STREET.leastRunM) streets.push({ id: streets.length, line, kind, points, at, lengthM, railAt: { x: railAt.x, z: railAt.z } })
      own = []
      middle = []
    }
    run.forEach((w, i) => {
      const free = isNew[i] ? [shift, ...SHIFTS_M].find((byM) => isOpen(placeOf(w, i, byM))) : undefined
      if (free === undefined) { close(); shift = 0; return }
      const p = placeOf(w, i, free)
      if (free !== shift) close()
      if (kind !== w.kind) { const last = own.at(-1), before = middle.at(-1); close(); if (last && before) { own.push(last); middle.push(before) } }
      shift = free
      kind = w.kind
      const last = own.at(-1)
      if (last && Math.hypot(last.x - p.x, last.z - p.z) < 1) return
      // 两点之间也要空着：公园的尖角、斜穿的小路正好能落在中间
      if (last && [0.25, 0.5, 0.75].some((t) => !isOpen({ x: last.x + (p.x - last.x) * t, z: last.z + (p.z - last.z) * t }))) close()
      own.push(p)
      middle.push(w)
    })
    close()
    for (const street of streets.slice(first)) paved.add(street.points, WALK_M, street.id)
  }

  for (const [i, info] of known ? [] : network.routes.entries()) {
    if (info.loop === 'outer' || !network.lines.some(({ id }) => id === info.line)) continue
    for (const run of waysOf(info, routes, scenes.between, done)) {
      const isNew = run.map((w) => !ways.some(w.x, w.z, SAME_WAY_M, (owner) => owner !== i)), half = smoothed(run)
      yield
      pave(info.line, run, half, isNew, 1)
      yield
      pave(info.line, run, half, isNew, -1)
      ways.add(run, 0, i)
      yield
    }
  }
  // 大桥和它的匝道占着的一段，街道收到匝道落地处；编号不变，别处的房子和车都不动
  const bridge = riverBridgeOf(routes), byId = new Map<number, Street>((known ?? []).map((street) => [street.id, street])), bands = createBands()
  for (const street of streets) for (const [k, own] of outside(street, bridge.takes).entries()) { const id = k === 0 ? street.id : streets.length + byId.size; byId.set(id, { ...own, id }) }
  const kept = [...byId.values()]
  for (const { points, id } of kept) bands.add(points, WALK_M, id)
  for (const road of bridge.roads) bands.add(road, RAMP_KEEP_M, -1)
  yield
  for (const street of kept) { const reachM = reserveOf(street.kind); rows.add(street.points.map((_, k) => { const p = pointOn(street, street.at[k] ?? 0); return { x: p.x - Math.sin(p.turnRad) * reachM / 2, z: p.z + Math.cos(p.turnRad) * reachM / 2 } }), reachM / 2, street.id) }
  yield

  return {
    streets: kept,
    near(x, z, reachM) {
      const found = new Set<number>()
      bands.some(x, z, reachM, (id) => { found.add(id); return false })
      return [...found].sort((a, b) => a - b).flatMap((id) => byId.get(id) ?? [])
    },
    touches: (x, z, marginM) => bands.some(x, z, marginM, () => true),
    reserves: (x, z, marginM) => bands.some(x, z, marginM, () => true) || rows.some(x, z, marginM, () => true),
    isFree: ({ id }, x, z, reachM) => mask.coverAt(x, z, reachM) === 'open' && isDry(x, z, reachM + BANK_M) && !bands.some(x, z, reachM, () => true) && !rows.some(x, z, reachM, (owner) => owner < id && !isNeighbour(byId, owner, id)),
  }
}
/** 去掉 takes 占着的点，剩下的各成一条。没碰到就是原来那条 */
function outside(street: Street, takes: (at: Flat) => boolean): Street[] {
  const free = street.points.map((p) => !takes(p))
  if (free.every(Boolean)) return [street]
  const lines: Point[][] = [[]]
  street.points.forEach((p, i) => { if (free[i]) lines.at(-1)?.push(p); else if (lines.at(-1)?.length) lines.push([]) })
  return lines.flatMap((points): Street[] => {
    const at = [0]
    points.forEach((p, i) => { const q = points[i - 1]; if (q) at.push((at[i - 1] ?? 0) + Math.hypot(p.x - q.x, p.z - q.z)) })
    const lengthM = at.at(-1) ?? 0, half = points[points.length >> 1]
    // 原来的 railAt 多半在桥那边，按剩下这截的正中往左手边量回去
    const turnRad = half ? pointOn({ points, at }, at[points.length >> 1] ?? 0).turnRad : 0
    return half && lengthM >= STREET.leastRunM ? [{ ...street, points, at, lengthM, railAt: { x: half.x + Math.sin(turnRad) * STREET.clearM, z: half.z - Math.cos(turnRad) * STREET.clearM } }] : []
  })
}
/** 同一条街前后相接的两截，地块带在接头处本来就会叠一点 */
function isNeighbour(streets: ReadonlyMap<number, Street>, a: number, b: number): boolean {
  const p = streets.get(a)?.points, q = streets.get(b)?.points, isSame = (s: Flat | undefined, t: Flat | undefined) => s !== undefined && t !== undefined && Math.hypot(s.x - t.x, s.z - t.z) < 1
  return isSame(p?.[0], q?.at(-1)) || isSame(p?.at(-1), q?.[0])
}

export interface StreetPoint extends Point { /** 行进方向，由东向南为正，与街区的转角相同 */ readonly turnRad: number }
/** 沿街 m 米处 */
export function pointOn({ points, at }: Pick<Street, 'points' | 'at'>, m: number): StreetPoint {
  let low = 0, high = Math.max(0, points.length - 2)
  while (low < high) { const middle = (low + high + 1) >> 1; if ((at[middle] ?? 0) <= m) low = middle; else high = middle - 1 }
  const a = points[low] ?? { x: 0, y: 0, z: 0 }, b = points[low + 1] ?? a, lengthM = (at[low + 1] ?? 0) - (at[low] ?? 0), t = lengthM > 0 ? Math.max(0, Math.min(1, (m - (at[low] ?? 0)) / lengthM)) : 0
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, turnRad: Math.atan2(b.z - a.z, b.x - a.x) }
}

// ---- 车流 ----

export type CarKind = 'car' | 'van' | 'bus' | 'truck'
export const CAR_LENGTH_M: Readonly<Record<CarKind, number>> = { car: 4.6, van: 5.2, bus: 10.5, truck: 9.6 }
export interface Car extends StreetPoint {
  readonly id: string
  readonly kind: CarKind
  readonly lane: number
  readonly lengthM: number
  /** 比街上的车速快慢几成 */
  readonly pace: number
  /** 0 至 1。街道尽头渐渐收掉，不会忽然没了 */
  readonly shown: number
  readonly tone: number
}
/** 离街道中线多远，右手边为正。外侧车道慢，公交和货车只走这条 */
export const LANES = [{ offM: 2.4, pace: 0.8 }, { offM: -1.6, pace: 1 }] as const
const FADE_M = 16, LEAST_GAP_M = 26

/** at 附近的车。位置只由时间决定，同一时刻总是同一批，时间停了车就停 */
export function carsNear(streets: readonly Street[], { x, z }: Flat, reachM: number, timeS: number): Car[] {
  return streets.flatMap((street) => {
    const { kind: { carsPerKm, busShare, truckShare }, lengthM, id } = street
    if (carsPerKm <= 0) return []
    const nearM = closestOn(street, x, z) // 几条车道共用，每条街只找一次
    return LANES.slice(0, street.lanes).flatMap(({ offM, pace }, lane): Car[] => {
      const slots = Math.max(1, Math.floor(lengthM / Math.max(LEAST_GAP_M, 1000 / carsPerKm))), gapM = lengthM / slots, movedM = (street.speedKmh ?? STREET.speedKmh) / 3.6 * pace * timeS % lengthM, out: Car[] = []
      const from = Math.max(Math.ceil((nearM - reachM - movedM) / gapM) - 1, -slots), to = Math.min(Math.floor((nearM + reachM - movedM) / gapM) + 1, slots - 1)
      for (let k = from; k <= to; k++) {
        const slot = (k % slots + slots) % slots, seed = id * 4 + lane
        if (chance(seed, slot, 40) > 0.88) continue // 车距有疏有密
        const m = ((slot * gapM + (chance(seed, slot, 41) - 0.5) * Math.max(0, gapM - LEAST_GAP_M) + movedM) % lengthM + lengthM) % lengthM, p = pointOn(street, m)
        const px = p.x - Math.sin(p.turnRad) * offM, pz = p.z + Math.cos(p.turnRad) * offM
        if (Math.hypot(px - x, pz - z) > reachM || out.some((car) => car.id === `${id}:${lane}:${slot}`)) continue
        const pick = chance(seed, slot, 42), kind: CarKind = lane === 0 && pick < busShare * 2 ? 'bus' : lane === 0 && pick < (busShare + truckShare) * 2 ? 'truck' : pick > 0.86 ? 'van' : 'car'
        out.push({ ...p, x: px, z: pz, id: `${id}:${lane}:${slot}`, kind, lane, lengthM: CAR_LENGTH_M[kind], pace, shown: Math.max(0, Math.min(1, Math.min(m, lengthM - m) / FADE_M)), tone: chance(seed, slot, 43) })
      }
      return out
    })
  })
}
/** 离这一点最近的里程 */
export function closestOn({ points, at }: Pick<Street, 'points' | 'at'>, x: number, z: number): number {
  let best = Infinity, m = 0
  // 车流每帧要问几百次，写成直白的循环
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    if (!a || !b) continue
    const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0
    const px = x - a.x - dx * t, pz = z - a.z - dz * t, awayM = px * px + pz * pz
    if (awayM < best) { best = awayM; m = (at[i - 1] ?? 0) + Math.sqrt(square) * t }
  }
  return m
}
