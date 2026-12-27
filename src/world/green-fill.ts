import type { AreaKind, StreetTile } from '../line/street-tiles.ts'
import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import { frameOf, GRASS_M, type Frame, type Paving, type Plot, type Skin } from './green-ground.ts'
import type { Placement, Tree } from './green-layer.ts'
import type { Room } from './green-room.ts'
import { drawn, DYE, HERE } from './green-species.ts'
import { LAID } from './ground-style.ts'
import type { VehicleKind } from './street-flow.ts'

// 大块空地里排什么：先铺内部路，再一片片排停车场、装卸区、堆场、花坛、草地和活动角，最后零星补一点。
// 地块的用途来自 OpenStreetMap，里面怎么排全是示意，只放在没有楼、路、水和轨道的地方。同一处每次一样。

/** 停着不动的车。画法用街上现成的，见 city-streets.ts */
export interface Parked extends Flat { readonly kind: VehicleKind; readonly turnRad: number; readonly tone: number }
export interface Filled { readonly plots: readonly Plot[]; readonly things: readonly Placement[]; readonly trees: readonly Tree[]; readonly cars: readonly Parked[]; /** 在新排的场地上：原来撒的树和小件让开 */ isLaid(at: Flat): boolean; /** 在内部路上：围墙留口 */ isDrive(at: Flat): boolean }

type Use = 'works' | 'shops' | 'homes' | 'school' | 'waste'
const USE: Readonly<Partial<Record<AreaKind, Use>>> = { industrial: 'works', commercial: 'shops', plaza: 'shops', residential: 'homes', school: 'school' }
/** 内部路：多宽、顺长边隔多远一条、横着隔多远一条。都是推定 */
const DRIVE: Readonly<Record<Use, { readonly skin: Skin; readonly wideM: number; readonly rowM: number; readonly crossM: number }>> = {
  works: { skin: 'drive', wideM: 8, rowM: 52, crossM: 110 }, shops: { skin: 'drive', wideM: 6, rowM: 74, crossM: 130 }, homes: { skin: 'drive', wideM: 5, rowM: 56, crossM: 90 }, school: { skin: 'drive', wideM: 5, rowM: 60, crossM: 100 }, waste: { skin: 'dirt', wideM: 4.6, rowM: 95, crossM: 160 },
}
type Module = 'dock' | 'crates' | 'heap' | 'cars' | 'bed' | 'ramp' | 'lawn' | 'green' | 'play' | 'flag' | 'bikes' | 'copse' | 'crops'
/** 长、深。cars 的深正好是两排车位加一条车道，和 green-ground.ts 的 carPark 对得上 */
const SIZE: Readonly<Record<Module, readonly [number, number]>> = { dock: [36, 21], crates: [28, 16], heap: [18, 12], cars: [31.2, 17.2], bed: [18, 13], ramp: [16, 10], lawn: [24, 15], green: [12, 8], play: [18, 13], flag: [15, 9], bikes: [11, 6], copse: [16, 14], crops: [26, 14] }
/** 按位置轮着挑，放不下就试下一样；写几遍就多几成 */
const MIX: Readonly<Record<Use, readonly Module[]>> = {
  works: ['dock', 'crates', 'heap', 'cars', 'dock', 'lawn', 'heap', 'green'], shops: ['cars', 'bed', 'lawn', 'bed', 'ramp', 'green'], homes: ['lawn', 'play', 'cars', 'lawn', 'bikes', 'green'], school: ['lawn', 'flag', 'bed', 'lawn', 'bikes', 'green'], waste: ['copse', 'copse', 'crops', 'copse', 'copse'],
}
/** 写了硬地占几成、又不算少的城，没地块的地方是院子和窄巷，不是荒地 */
const isHardTown = (): boolean => (LAID?.openPaved ?? 0) > 0.2
const HARD: readonly Module[] = ['cars', 'green', 'copse', 'green', 'copse']
const CELL_M = 5, GAP_M = 3, BLOCK_M = 250, REACH_M = 3.2, LEAST_RUN_M = 28, LEAST_CELLS = 24, FRONT_M = 260, UNASKED = 0, OPEN = 1, TAKEN = 2, NOBODY = -1
/** 一步里最多问这么多个格子，一步不到 1 毫秒 */
const PER_STEP = 700

interface Site { readonly id: number; readonly seed: number; readonly use: Use; readonly kind: AreaKind; readonly isLate: boolean; /** 车站门前 */ readonly isFront?: boolean; readonly frame: Frame }

/** 一片场地自己的坐标：u 顺长边，v 顺短边 */
const inside = ({ x, z, turnRad }: Pick<Frame, 'x' | 'z' | 'turnRad'>, u: number, v: number): Flat => { const c = Math.cos(turnRad), s = Math.sin(turnRad); return { x: x + u * c - v * s, z: z + u * s + v * c } }
/** 最长的一段路的朝向：没有地块的地方照它摆正 */
function turnNear(roads: StreetTile['roads'], x: number, z: number): number {
  let longest = 0, turnRad = 0
  for (const { points } of roads) for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    if (!a || !b || Math.abs(a.x + b.x - x * 2) > BLOCK_M * 1.4 || Math.abs(a.z + b.z - z * 2) > BLOCK_M * 1.4) continue
    const long = Math.hypot(b.x - a.x, b.z - a.z)
    if (long > longest) { longest = long; turnRad = Math.atan2(b.z - a.z, b.x - a.x) }
  }
  return turnRad
}
/** 把一圈里面的格子记成 id，后来的盖住先来的 */
function paint(owner: Int16Array, side: number, west: number, north: number, ring: readonly Flat[], id: number): void {
  const zs = ring.map((p) => p.z)
  for (let j = Math.max(0, Math.floor((Math.min(...zs) - north) / CELL_M)); j <= Math.min(side - 1, (Math.max(...zs) - north) / CELL_M); j++) {
    const z = north + (j + 0.5) * CELL_M, cuts = ring.flatMap((b, i) => { const a = ring.at(i - 1) ?? b; return a.z > z !== b.z > z ? [a.x + (z - a.z) / (b.z - a.z) * (b.x - a.x)] : [] }).sort((a, b) => a - b)
    for (let k = 0; k + 1 < cuts.length; k += 2) for (let i = Math.max(0, Math.ceil(((cuts[k] ?? 0) - west) / CELL_M - 0.5)); i < side && west + (i + 0.5) * CELL_M < (cuts[k + 1] ?? 0); i++) owner[j * side + i] = id
  }
}

/** plots 照叠放的先后给；多数留着草地的那种不用填。aprons 里 kind 是 plaza 的是站前空地 */
export function* fillTile(tile: StreetTile, plots: readonly Plot[], aprons: readonly Plot[], paving: Paving, room: Room): Generator<void, Filled> {
  const [west, north, east] = tile.box, side = Math.round((east - west) / CELL_M), owner = new Int16Array(side * side).fill(NOBODY), state = new Uint8Array(side * side), laid = new Uint8Array(side * side)
  const out = { plots: [] as Plot[], things: [] as Placement[], trees: [] as Tree[], cars: [] as Parked[] }, sites: Site[] = []
  const cellOf = (x: number, z: number): number => { const i = Math.floor((x - west) / CELL_M), j = Math.floor((z - north) / CELL_M); return i < 0 || j < 0 || i >= side || j >= side ? -1 : j * side + i }
  let asked = 0

  // 谁的地
  const blocks = (east - west) / BLOCK_M
  for (let k = 0; k < blocks * blocks; k++) {
    const x = west + (k % blocks + 0.5) * BLOCK_M, z = north + (Math.floor(k / blocks) + 0.5) * BLOCK_M, h = BLOCK_M / 2
    paint(owner, side, west, north, [{ x: x - h, z: z - h }, { x: x + h, z: z - h }, { x: x + h, z: z + h }, { x: x - h, z: z + h }], sites.length)
    sites.push({ id: sites.length, seed: Math.abs(Math.round(x * 3 + z * 7)), use: 'waste', kind: 'grass', isLate: false, frame: { x, z, turnRad: turnNear(tile.roads, x, z), halfX: h * Math.SQRT2, halfZ: h * Math.SQRT2 } })
  }
  // 不是城里的空地，和水边、高速路外侧留的草，照旧空着
  for (let k = 0; k < side * side; k++) { const i = Math.round((k % side + 0.5) * CELL_M / paving.stepM), j = Math.round((Math.floor(k / side) + 0.5) * CELL_M / paving.stepM), at = j * paving.many + i; if ((paving.shares[at] ?? 0) < 0.5 || (paving.grassy[at] ?? 0) <= GRASS_M) owner[k] = NOBODY }
  yield
  const fronts = aprons.filter((own) => own.kind === 'plaza')
  for (const [i, { kind, ring, isOpen, isBare, isLate = false }] of [...fronts, ...plots].entries()) {
    const use = isOpen || isBare ? undefined : USE[kind]
    paint(owner, side, west, north, ring, use ? sites.length : NOBODY)
    // 紧挨着车站的商业地块也算站前
    const isFront = i < fronts.length || use === 'shops' && fronts.some((own) => { const { x, z } = frameOf(own.ring); return ring.some((p) => Math.hypot(p.x - x, p.z - z) < FRONT_M) })
    if (use) sites.push({ id: sites.length, seed: Math.abs(Math.round((ring[0]?.x ?? 0) * 3 + (ring[0]?.z ?? 0) * 7)) + i, use, kind, isLate, isFront, frame: frameOf(ring) })
    if (i % 12 === 11) yield
  }
  yield

  function isOpenAt({ id, isFront = false }: Site, x: number, z: number): boolean {
    const k = cellOf(x, z)
    if (k < 0 || owner[k] !== id) return false
    if (state[k] === UNASKED) { asked++; state[k] = room[isFront ? 'isFreeAtStation' : 'isFree'](west + (k % side + 0.5) * CELL_M, north + (Math.floor(k / side) + 0.5) * CELL_M, REACH_M) ? OPEN : TAKEN }
    return state[k] === OPEN
  }
  /** 一片长方形里每隔一格看一眼 */
  function fits(site: Site, u: number, v: number, longM: number, deepM: number): boolean {
    const nu = Math.ceil(longM / CELL_M), nv = Math.ceil(deepM / CELL_M)
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const p = inside(site.frame, u + longM * i / nu, v + deepM * j / nv); if (!isOpenAt(site, p.x, p.z)) return false }
    return true
  }
  /** 占住一片。mark：1 是场地，2 是内部路 */
  function take(site: Site, u: number, v: number, longM: number, deepM: number, gapM: number, mark: 1 | 2): void {
    const nu = Math.ceil((longM + gapM * 2) / 2.5), nv = Math.ceil((deepM + gapM * 2) / 2.5)
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const du = (longM + gapM * 2) * i / nu - gapM, dv = (deepM + gapM * 2) * j / nv - gapM, p = inside(site.frame, u + du, v + dv), k = cellOf(p.x, p.z)
      if (k < 0) continue
      state[k] = TAKEN
      if (du >= 0 && dv >= 0 && du <= longM && dv <= deepM) laid[k] = Math.max(laid[k] ?? 0, mark)
    }
  }
  const ringOf = (site: Site, u: number, v: number, longM: number, deepM: number): Flat[] => [inside(site.frame, u, v), inside(site.frame, u + longM, v), inside(site.frame, u + longM, v + deepM), inside(site.frame, u, v + deepM)]
  const lay = (site: Site, skin: Skin, u: number, v: number, longM: number, deepM: number): void => { out.plots.push({ kind: site.kind, skin, isLate: site.isLate, ring: ringOf(site, u, v, longM, deepM) }) }

  /** 两头各伸一点，接上外面的路或另一条内部路。伸出去碰到楼就短一点 */
  const spareAt = (site: Site, isCross: boolean, at: number, m: number, way: 1 | -1, wideM: number): number => [4, 2].find((byM) => [-0.5, 0, 0.5].every((t) => [byM, byM / 2].every((by) => { const [u, v] = isCross ? [at + t * wideM, m + by * way] : [m + by * way, at + t * wideM], p = inside(site.frame, u, v); return !room.isInHouse(p.x, p.z, 0.3) }))) ?? 0
  /** 内部路：一条线上空着的一段段连起来铺 */
  function* driveOf(site: Site): Generator<void> {
    const { frame: { halfX, halfZ } } = site, { wideM, rowM, crossM } = DRIVE[site.use], skin = isHardTown() ? 'drive' : DRIVE[site.use].skin
    for (const [isCross, everyM, alongM, acrossM] of [[false, rowM, halfX, halfZ], [true, crossM, halfZ, halfX]] as const) {
      const lines = Math.max(1, Math.round(acrossM * 2 / everyM))
      for (let k = 0; k < lines; k++) {
        const at = (k + 0.35 + 0.3 * chance(site.seed, k, isCross ? 141 : 140)) / lines * acrossM * 2 - acrossM
        let from: number | null = null
        for (let m = -alongM; m <= alongM + CELL_M; m += CELL_M) {
          const isFree = m <= alongM && [-0.5, 0, 0.5].every((t) => { const [u, v] = isCross ? [at + t * wideM, m] : [m, at + t * wideM], p = inside(site.frame, u, v); return isOpenAt(site, p.x, p.z) })
          if (isFree) { from ??= m; continue }
          const to = m - CELL_M
          if (from !== null && to - from >= LEAST_RUN_M) { const a = from - spareAt(site, isCross, at, from, -1, wideM), long = to + spareAt(site, isCross, at, to, 1, wideM) - a, box = isCross ? [at - wideM / 2, a, wideM, long] as const : [a, at - wideM / 2, long, wideM] as const; lay(site, skin, ...box); take(site, ...box, 1, 2) }
          from = null
        }
        if (asked > PER_STEP) { asked = 0; yield }
      }
    }
  }

  function dress(site: Site, what: Module, u0: number, v0: number): void {
    const [longM, deepM] = SIZE[what], { turnRad } = site.frame, seed = Math.abs(Math.round(site.seed + u0 * 13 + v0 * 101)), pick = (i: number) => chance(seed, i, 142)
    const at = (u: number, v: number): Flat => inside(site.frame, u0 + longM / 2 + u, v0 + deepM / 2 + v), put = (kind: Placement['kind'], u: number, v: number, turn = 0, more: Partial<Placement> = {}): void => { out.things.push({ kind, ...at(u, v), turnRad: turnRad + turn, tone: pick(out.things.length % 97), ...more }) }
    const flower = (i: number): Partial<Placement> => ({ dye: ([DYE.pink, DYE.yellow, DYE.violet, DYE.photinia] as const)[Math.floor(pick(i) * 4)] ?? DYE.pink })
    const tree = (u: number, v: number, i: number, sizeM = 6): void => { const p = at(u, v), size = sizeM * (0.85 + 0.3 * pick(i)); out.trees.push({ ...p, eastWestM: size, northSouthM: size, heightM: size * 1.25, baseM: 0, turnRad: pick(i) * 6, kind: 'mass', tone: pick(i + 1), species: drawn(HERE.mixes.yard, pick(50)) }) }
    const car = (kind: VehicleKind, u: number, v: number, turn: number, i: number): void => { out.cars.push({ kind, ...at(u, v), turnRad: turnRad + turn, tone: pick(i) }) }
    switch (what) {
      case 'dock':
        lay(site, 'dock', u0, v0, longM, deepM)
        for (let i = 0; i < 8; i++) if (pick(i) < 0.5) car('truck', (i - 3.5) * 4, -4.6, Math.PI / 2, i + 10)
        put('forklift', (pick(20) - 0.5) * 26, 5, pick(21) * 6); put('crates', 11, 7.4, 0, { scale: [1, 0.5, 0.7] })
        break
      case 'crates': for (let i = 0; i < 6; i++) if (pick(i) < 0.85) put('crates', (i % 3 - 1) * 9, i < 3 ? -4.6 : 4.6, 0, { scale: [1.2, pick(i + 9) < 0.4 ? 0.5 : 1, 1] }); break
      case 'heap': for (let i = 0; i < 4; i++) put(pick(i) < 0.7 ? 'stack' : 'crates', (i % 2 - 0.5) * 9, i < 2 ? -3.4 : 3.4, 0, pick(i) < 0.7 ? {} : { scale: [0.9, 0.5, 0.6] }); put('forklift', 0, 0, pick(5) * 6); break
      case 'cars':
        out.plots.push({ kind: 'parking', isLate: site.isLate, ring: ringOf(site, u0, v0, longM, deepM) })
        for (let i = 0; i < 24; i++) if (pick(i) < 0.62) { const kind = pick(i + 30), low = i < 12; car(kind < 0.56 ? 'sedan' : kind < 0.88 ? 'suv' : 'van', (i % 12 - 5.5) * 2.6, low ? -5.9 : 5.9, low === pick(i + 60) < 0.8 ? -Math.PI / 2 : Math.PI / 2, i + 90) }
        break
      case 'bed': put('bed', -4.5, 0, 0, flower(1)); put('bed', 4.5, 0, 0, flower(1)); for (const [i, u] of [-4.5, 4.5].entries()) { put('bench', u, 3.9, Math.PI); put('bench', u, -3.9); tree(u + (i ? 4 : -4), 4.6, i, 5) } put('lamp', 0, 4.4); put('lamp', 0, -4.4); break
      case 'ramp': put('ramp', 0, 0); for (const v of [-4, 4]) for (let i = -2; i <= 2; i++) put('hedge', i * 3, v); break
      case 'lawn': lay(site, 'lawn', u0, v0, longM, deepM); for (let i = 0; i < 4; i++) tree((i - 1.5) * 6, (pick(i + 5) - 0.5) * 8, i); for (let i = 0; i < 5; i++) put('ball', (i - 2) * 4.6, (pick(i + 9) < 0.5 ? -1 : 1) * 5.6, 0, i % 2 ? {} : { dye: DYE.photinia }); break
      case 'green': lay(site, 'lawn', u0, v0, longM, deepM); tree(-2.6, 0, 1, 5); for (const u of [1.6, 4]) put('ball', u, (pick(3) - 0.5) * 3, 0, flower(4)); break
      case 'play': lay(site, 'pad', u0, v0, longM, deepM); put('slide', -4.4, 0.6); put('gym', 4, -2.6); put('bench', 4.5, 4.6, Math.PI); put('bench', 0.5, 4.6, Math.PI); tree(7.4, 4.6, 1, 5); break
      case 'flag': lay(site, 'lawn', u0, v0, longM, deepM); for (const u of [-2.4, 0, 2.4]) put('flag', u, 0); for (const u of [-5.4, 5.4]) put('bed', u, 0, 0, flower(1)); break
      case 'bikes': put('bikes', 0, 0); break
      case 'copse': for (let i = 0; i < 1 + pick(4) * 5; i++) tree((pick(i + 5) - 0.5) * 15, (pick(i + 11) - 0.5) * 13, i, 5 + 2.6 * pick(i + 17)); for (let i = 0; i < pick(3) * 5; i++) put('ball', (pick(i + 23) - 0.5) * 16, (pick(i + 29) - 0.5) * 14); break
      case 'crops': out.plots.push({ kind: 'farmland', ring: ringOf(site, u0, v0, longM, deepM) }); for (let i = 0; i < 3; i++) put('vines', (i - 1) * 7, -4.4); break
    }
  }
  /** 从一头到另一头，一格格看放得下什么 */
  function* arrange(site: Site): Generator<void> {
    const { frame: { halfX, halfZ }, use, seed } = site, mix = use === 'waste' && isHardTown() ? HARD : MIX[use]
    for (let v = -halfZ, j = 0; v < halfZ; v += CELL_M, j++) for (let u = -halfX, i = 0; u < halfX; u += CELL_M, i++) {
      if (asked > PER_STEP) { asked = 0; yield }
      const corner = inside(site.frame, u, v)
      if (!isOpenAt(site, corner.x, corner.z)) continue
      // 草地上疏疏落落的才像，不排成行
      if (use === 'waste' && chance(seed + j, i, 146) > (isHardTown() ? 0.3 : 0.12)) continue
      const first = Math.floor(chance(seed + j, i, 143) * mix.length)
      for (let k = 0; k < mix.length; k++) {
        const what = mix[(first + k) % mix.length] ?? 'green', [longM, deepM] = SIZE[what]
        if (!fits(site, u, v, longM, deepM)) continue
        dress(site, what, u, v)
        take(site, u, v, longM, deepM, GAP_M, 1)
        break
      }
    }
  }
  /** 剩下的边角里零星一两样 */
  const LOOSE: Readonly<Record<Use, readonly Placement['kind'][]>> = { works: ['stack', 'ball', 'lamp'], shops: ['bed', 'bench', 'lamp', 'ball'], homes: ['ball', 'lamp', 'bench'], school: ['ball', 'lamp', 'bench'], waste: ['ball', 'ball', 'rock'] }

  // 一小片都放不下的用地不必挨个格子试
  const cells = new Uint32Array(sites.length)
  for (const id of owner) if (id !== NOBODY) cells[id] = (cells[id] ?? 0) + 1
  for (const site of sites) {
    if ((cells[site.id] ?? 0) < LEAST_CELLS) continue
    yield* driveOf(site)
    yield* arrange(site)
  }
  for (let k = 0; k < side * side; k++) {
    const i = k % side, j = Math.floor(k / side), site = sites[owner[k] ?? NOBODY]
    if (asked > PER_STEP) { asked = 0; yield }
    if (!site || i % 3 !== j % 2 || j % 3 !== 0) continue
    const x = west + (i + chance(i, j, 147)) * CELL_M, z = north + (j + chance(i, j, 148)) * CELL_M, list = LOOSE[site.use]
    if ((site.use !== 'waste' || chance(i, j, 149) < 0.4) && isOpenAt(site, x, z)) out.things.push({ kind: list[Math.floor(chance(i, j + site.seed, 144) * list.length)] ?? 'ball', x, z, turnRad: site.frame.turnRad, tone: chance(i, j, 145) })
  }
  const markAt = ({ x, z }: Flat): number => laid[cellOf(x, z)] ?? 0
  return { ...out, isLaid: (at) => markAt(at) > 0, isDrive: (at) => markAt(at) === 2 }
}

// ---- 停着的车交给街道一起画 ----

const parked = new WeakMap<StreetTile, readonly Parked[]>()
let version = 0
export const keepParked = (tile: StreetTile, cars: readonly Parked[]): void => { parked.set(tile, cars); version++ }
export const parkedIn = (tile: StreetTile): readonly Parked[] => parked.get(tile) ?? []
/** 又长好一格就加一，街道照着重挑 */
export const parkedVersion = (): number => version
