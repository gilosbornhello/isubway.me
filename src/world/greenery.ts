import { BufferAttribute, BufferGeometry, DataTexture, LinearFilter, Mesh, NearestFilter, RGFormat, type Material } from 'three'
import type { AreaKind, RealArea, StreetTile, StreetTiles } from '../line/street-tiles.ts'
import type { Cell } from './city-blocks.ts'
import { chance } from './city-districts.ts'
import type { Flat } from './city-geometry.ts'
import { areaM2 } from './building-shape.ts'
import { cropped, type Cropped, type Lot, type Sight } from './city-sight.ts'
import { keepParked } from './green-fill.ts'
import { pavingGeometry, plotGeometry, type Plot } from './green-ground.ts'
import type { Green, Placement } from './green-layer.ts'
import { growTile, type Grown } from './green-real.ts'
import { HERE } from './green-species.ts'
import { createRoom, isInRing, type Room, type RoomMask } from './green-room.ts'
import { yardOf, type IsFree, type Trails } from './green-yards.ts'

// 镜头走到哪里，哪里的真实地块、树和小件就摆出来；走远了收掉。没有真实数据的地方用示意的院子。

export interface GreeneryOptions {
  readonly green: Green
  readonly tiles: StreetTiles | null
  /** 只管海、地标和轨道 */
  readonly mask: RoomMask
  /** 没有真实数据时能不能放小件：示意的街道、江河、轨道都要让开 */
  readonly isOpen: IsFree
  /** 江边的栏杆、桥下的灌木能不能放 */
  readonly isBeside: (x: number, z: number) => boolean
  readonly cellsNear: (x: number, z: number, radiusM: number) => readonly Cell[]
  readonly trails: Trails
  /** 全市都画的公园和水面 */
  readonly fixed: readonly Plot[]
  readonly material: Material
  /** 地块、水面各排第几 */
  readonly orders: readonly [land: number, water: number]
}
export interface Greenery {
  /** 先地块后水面：高架下的绿化带画在两者之间，过江时才不会盖住水 */
  readonly sheets: readonly Mesh[]
  update(view: { readonly focus: Flat; readonly eye: Flat; readonly isNear: boolean; readonly sight: Sight | null; /** 见 CityView.workMs */ readonly workMs?: number }): void
  readonly isSettled: boolean
  /** 已经读到的都摆好了。还在路上的数据不算，所以不用等网络 */
  readonly isAtRest: boolean
  count(): ReturnType<Green['count']>
  dispose(): void
}
/** 真实的一格从多近开始长、多远收掉。读数据的范围见 city.ts 的 STREETS */
const TILE = { growM: 650, dropM: 1100, wantM: 1400 } as const
/** 从一格的正中往外看这么远，斜对角的四格也在内：铺不铺砖要看格子外 300 米 */
const ROOM_M = 760
const THINGS = { reachM: 235, moveM: 36, yardM: 190 } as const
const WORK_MS = 1.6, MOST_YARDS = 160

/** 一格里真农田至少多少平方米、又比楼和建成的用地加起来多，没画全的地方才补成田。推定：上海远郊有成片田的格子多在 10 公顷以上，建成区几乎没有 */
const FARM = { leastM2: 100_000, built: ['residential', 'industrial', 'commercial', 'school', 'construction'] as readonly string[] } as const
export function isFarmland({ areas, buildings }: { readonly areas: readonly Pick<RealArea, 'kind' | 'ring'>[]; readonly buildings: readonly { readonly ring: readonly Flat[] }[] }): boolean {
  const sum = (own: readonly { readonly ring: readonly Flat[] }[]): number => own.reduce((all, { ring }) => all + areaM2(ring), 0), farmM2 = sum(areas.filter(({ kind }) => kind === 'farmland'))
  return farmM2 >= FARM.leastM2 && farmM2 > sum(areas.filter(({ kind }) => FARM.built.includes(kind))) + sum(buildings)
}
/** 每格两样。红：已经画上真实水面，示意宽度的江在这些格子里不画；绿：这里是田。没有资料的格子跟着挨着的走 */
export const REAL_MAP = { px: 256, cellM: 1000 } as const
/**
 * 没有登记用地的空地是什么颜色：照读好的街区里林、草、田和裸地各占几成调，一格一公里，连着挨着的几格一起平均，越远越淡回底色。
 * 颜色是推定，不说那里就是林子或田
 */
const TONE = { reach: 4, enoughM2: 200_000, nature: { wood: 'wood', park: 'wood', garden: 'wood', grass: 'grass', wetland: 'grass', farmland: 'farm', construction: 'bare' } as Readonly<Partial<Record<AreaKind, 'wood' | 'grass' | 'farm' | 'bare'>>> } as const
const between = (a: readonly number[], b: readonly number[]): number[] => a.map((v, i) => (v + (b[i] ?? 0)) / 2)
/** 四种地远看的平均色，和 green-ground.ts 画出来的一样 */
function tonesNow(): Readonly<Record<'wood' | 'grass' | 'farm' | 'bare', readonly number[]>> {
  const { turf, crops } = HERE.ground, grass = between(turf[0] ?? [], turf[1] ?? [])
  return { grass, wood: grass.map((v, i) => v * ([0.7, 0.77, 0.65][i] ?? 1)), farm: [0, 1, 2].map((i) => crops.reduce((sum, [share, own]) => sum + share * (own[i] ?? 0), 0)), bare: [0.6, 0.525, 0.4] }
}
/** 一格的颜色和天然地占几成。空地上什么都没读到就不作数 */
export function toneOf({ areas, buildings }: Pick<StreetTile, 'areas' | 'buildings'>): { readonly color: readonly number[]; readonly nature: number; readonly weight: number } {
  const tones = tonesNow(), color = [0, 0, 0]
  let natural = 0, built = buildings.reduce((all, { ring }) => all + areaM2(ring), 0)
  for (const { kind, ring } of areas) {
    const own = TONE.nature[kind], m2 = areaM2(ring)
    if (own) { natural += m2; tones[own].forEach((v, i) => { color[i] = (color[i] ?? 0) + v * m2 }) } else if (kind !== 'water') built += m2
  }
  const all = natural + built
  return { color: color.map((v) => v / (natural || 1)), nature: all > 0 ? natural / all : 0, weight: Math.min(1, all / TONE.enoughM2) }
}
export function createRealMap(): { readonly texture: DataTexture; /** 空地的颜色，已经乘过浓淡；第四个数是浓淡 */ readonly tone: DataTexture; set(tile: StreetTile, isOn: boolean): void; /** 读好的几格里哪些是田 */ farm(tiles: readonly StreetTile[]): void } {
  const data = new Uint8Array(REAL_MAP.px ** 2 * 2), texture = new DataTexture(data, REAL_MAP.px, REAL_MAP.px, RGFormat), known = new Set<number>()
  const shades = new Uint8Array(REAL_MAP.px ** 2 * 4), tone = new DataTexture(shades, REAL_MAP.px, REAL_MAP.px), sums = new Float32Array(REAL_MAP.px ** 2 * 5)
  tone.minFilter = tone.magFilter = LinearFilter
  const indexOf = ({ box: [west, north, east, south] }: StreetTile): number => { const half = REAL_MAP.px / 2; return (Math.floor((north + south) / 2 / REAL_MAP.cellM) + half) * REAL_MAP.px + Math.floor((west + east) / 2 / REAL_MAP.cellM) + half }
  texture.minFilter = texture.magFilter = NearestFilter
  texture.needsUpdate = true
  /** 新读好的一格，往四周各摊几格。先读哪一格，结果都一样 */
  function spread(tile: StreetTile): void {
    const { color, nature, weight } = toneOf(tile), at = indexOf(tile)
    if (weight === 0) return
    for (let j = -TONE.reach; j <= TONE.reach; j++) for (let i = -TONE.reach; i <= TONE.reach; i++) {
      const by = at + j * REAL_MAP.px + i, w = weight * Math.max(0, 1 - Math.hypot(i, j) / (TONE.reach + 0.5)) ** 2
      if (w === 0 || by < 0 || by >= REAL_MAP.px ** 2) continue
      for (const [k, v] of [...color.map((own) => own * nature), nature, 1].entries()) sums[by * 5 + k] = (sums[by * 5 + k] ?? 0) + v * w
      const all = sums[by * 5 + 4] ?? 1, much = Math.min(1, all) / all
      for (let k = 0; k < 4; k++) shades[by * 4 + k] = Math.round((sums[by * 5 + k] ?? 0) * much * 255)
    }
  }
  return {
    texture, tone,
    set(tile, isOn) { data[indexOf(tile) * 2] = isOn ? 255 : 0; texture.needsUpdate = true },
    farm(tiles) {
      const fresh = tiles.filter((tile) => !known.has(indexOf(tile)))
      for (const tile of fresh) { spread(tile); known.add(indexOf(tile)); data[indexOf(tile) * 2 + 1] = isFarmland(tile) ? 255 : 0 }
      for (const tile of fresh) if (isFarmland(tile)) for (const j of [-1, 0, 1]) for (const i of [-1, 0, 1]) { const by = indexOf(tile) + j * REAL_MAP.px + i; if (!known.has(by)) data[by * 2 + 1] = 255 }
      if (fresh.length > 0) texture.needsUpdate = tone.needsUpdate = true
    },
  }
}

type Split = readonly [land: BufferGeometry, banks: BufferGeometry, water: BufferGeometry]
/** 第二张先铺各处的石岸、再铺各处的水面：登记过的湖和江盖得住街区里旧的岸线 */
export const stacked = (splits: readonly Split[], sheet: number): BufferGeometry[] => (sheet === 0 ? [0] : [1, 2]).flatMap((layer) => splits.flatMap((own) => own[layer] ?? []))
const isLate = ({ kind, isLate: isOver }: Plot): boolean => isOver === true || kind === 'water' || kind === 'railway'
/** 水面和铁路用地后画：高架下和轨道边的绿化带排在两层中间，伸不进江里和站场里 */
export function split(plots: readonly Plot[]): Split {
  const late = plots.filter(isLate)
  return [plotGeometry(plots.filter((plot) => !isLate(plot))), plotGeometry(late, 'banks'), plotGeometry(late, 'rest')]
}
/** 示意的树不种在这些真实地块上 */
const BARE: readonly Plot['kind'][] = ['pitch', 'parking', 'construction', 'farmland', 'plaza', 'water', 'railway', 'wetland']
interface Shown { readonly tile: StreetTile; readonly grown: Grown; readonly geometries: Split; readonly paving: BufferGeometry; readonly room: Room; readonly lots: readonly Lot[] }
/** 密林每格留这么多棵画到最远，其余的走近了才有。远处树冠本来就连成一片 */
const DENSE = { cellM: 48, most: 8 } as const
/** 先后按位置定，从哪边走来都一样 */
export function sparse<T extends Flat>(trees: readonly T[]): { readonly main: readonly T[]; readonly spare: readonly T[] } {
  const cells = new Map<string, T[]>(), rank = ({ x, z }: Flat) => chance(Math.floor(x * 4), Math.floor(z * 4), 108)
  for (const tree of trees) { const key = `${Math.floor(tree.x / DENSE.cellM)},${Math.floor(tree.z / DENSE.cellM)}`, own = cells.get(key); if (own) own.push(tree); else cells.set(key, [tree]) }
  const main: T[] = [], spare: T[] = []
  for (const own of cells.values()) { if (own.length > DENSE.most) own.sort((a, b) => rank(a) - rank(b)); main.push(...own.slice(0, DENSE.most)); spare.push(...own.slice(DENSE.most)) }
  return { main, spare }
}
/** 离海这么近就不铺草，岸线照底下的地面。推定 */
const SHORE_M = 60
const awayM = ({ box: [west, north, east, south] }: StreetTile, { x, z }: Flat): number => Math.hypot(Math.max(west - x, 0, x - east), Math.max(north - z, 0, z - south))

export function createGreenery({ green, tiles, mask, isOpen, isBeside, cellsNear, trails, fixed, material, orders }: GreeneryOptions, real: ReturnType<typeof createRealMap>): Greenery {
  const shown = new Map<StreetTile, Shown>(), yards = new Map<number, readonly Placement[]>(), base = split(fixed)
  const sheets = orders.map((order, i) => { const mesh = new Mesh(joined(stacked([base], i)), material); mesh.renderOrder = order; mesh.matrixAutoUpdate = false; return mesh })
  let crops: readonly Cropped[] = sheets.map(cropped), work: Generator<void> | null = null, room: Room | null = null, thingsAt: Flat | null = null, isDisposed = false, wantedAt: Flat | null = null, isWanting = false, needsThings = true, isTending = false

  function redraw(): void {
    sheets.forEach((mesh, i) => { mesh.geometry.dispose(); mesh.geometry = joined([...(i === 0 ? [...shown.values()].map(({ paving }) => paving) : []), ...stacked([base, ...[...shown.values()].map(({ geometries }) => geometries)], i)]) })
    crops = sheets.map(cropped)
  }

  function* grow(tile: StreetTile): Generator<void> {
    const [west, north, east, south] = tile.box, middle = { x: (west + east) / 2, z: (north + south) / 2 }
    // 连旁边的一起看，格子边上的树才不会长进隔壁的楼
    const own = yield* createRoom(tiles?.near(middle.x, middle.z, ROOM_M) ?? [tile], mask), grown = yield* growTile(tile, own), geometries = split(grown.plots)
    yield
    const { main, spare } = sparse(grown.trees)
    yield
    keepParked(tile, grown.cars)
    shown.set(tile, { tile, grown, geometries, paving: pavingGeometry(grown.paving, (x, z) => (tiles?.covers(x, z) ?? false) && mask.coverAt(x, z, SHORE_M) !== 'sea'), room: own, lots: [green.plant(main, true), ...(spare.length > 0 ? [green.plant(spare, true, true)] : [])] })
    yield
    green.thin(isTaken, middle, 560)
    yield
    if (grown.plots.some(({ kind }) => kind === 'water')) real.set(tile, true)
    redraw()
    needsThings = true
  }
  const shownAt = (x: number, z: number) => [...shown.values()].find(({ tile: { box: [west, north, east, south] } }) => x >= west && x < east && z >= north && z < south)
  const isOn = (own: Shown | undefined, kinds: readonly Plot['kind'][], x: number, z: number): boolean => own?.tile.areas.some(({ kind, ring }) => kinds.includes(kind) && isInRing(ring, x, z)) ?? false
  /** 真的路、楼、水面和球场占着的地方。示意的树要让开 */
  function isTaken(x: number, z: number): boolean {
    const own = shownAt(x, z)
    return own !== undefined && (own.room.isOnLane(x, z, 0.4) || own.room.isInWater(x, z) || own.room.isInHouse(x, z, 1.2) || isOn(own, BARE, x, z))
  }
  function dropFar(focus: Flat): void {
    for (const [tile, { geometries, paving, lots }] of shown) if (awayM(tile, focus) > TILE.dropM) {
      for (const lot of lots) green.drop(lot)
      for (const own of [...geometries, paving]) own.dispose()
      real.set(tile, false)
      shown.delete(tile)
      redraw()
    }
  }
  /** 有真实数据的地方按真的查，其余按示意的遮罩 */
  const isFree: IsFree = (x, z, reachM) => !(tiles?.covers(x, z) ?? false) && isOpen(x, z, reachM) && !(room?.isOnRoad(x, z, reachM) ?? false) && !(room?.isInHouse(x, z, Math.max(0, reachM)) ?? false)
  function* arrange(eye: Flat): Generator<void> {
    const list: Placement[] = [], isIn = (p: Flat) => Math.hypot(p.x - eye.x, p.z - eye.z) < THINGS.reachM
    if (tiles) room = yield* createRoom(tiles.near(eye.x, eye.z, THINGS.reachM), mask)
    if (yards.size > MOST_YARDS) yards.clear()
    for (const cell of cellsNear(eye.x, eye.z, THINGS.yardM + 170)) {
      if (tiles?.covers(cell.x, cell.z)) continue
      let own = yards.get(cell.key)
      if (!own) { own = yardOf(cell, (x, z, reachM) => isFree(x, z, reachM) && !green.hasTree(x, z, reachM + 0.5)); yards.set(cell.key, own) }
      list.push(...own.filter(isIn))
      yield
    }
    for (const { grown: { things } } of shown.values()) { for (const thing of things) if (isIn(thing)) list.push(thing); yield }
    // 半径 0 的是栏杆：真实水边另有栏杆，示意的不要。铁路用地里桥下也不种东西
    list.push(...trails.near(eye.x, eye.z, THINGS.reachM, (x, z, reachM) => !(reachM === 0 && tiles?.covers(x, z)) && !(room?.isOnRoad(x, z, reachM) ?? false) && isBeside(x, z) && !isOn(shownAt(x, z), ['railway'], x, z)))
    yield
    green.furnish(list)
  }

  /** 要数据、收远处、长近处，一帧只做一小会儿 */
  function tend(focus: Flat, eye: Flat, workMs: number, isHurried: boolean): void {
    if (tiles && !isWanting && !(wantedAt && Math.hypot(focus.x - wantedAt.x, focus.z - wantedAt.z) < 60)) {
      wantedAt = { x: focus.x, z: focus.z }
      isWanting = true
      void tiles.want(focus.x, focus.z, TILE.wantM).then(() => { if (!isDisposed) real.farm(tiles.near(focus.x, focus.z, TILE.wantM)) }).finally(() => { isWanting = false })
    }
    if (!work) choose(focus, eye)
    const startMs = performance.now()
    while (work && performance.now() - startMs < workMs) if (work.next().done) { work = null; if (isHurried) choose(focus, eye) }
    // 还有下一件就先排上，免得中间有一帧看着像做完了
    if (!work) choose(focus, eye)
  }
  function choose(focus: Flat, eye: Flat): void {
    dropFar(focus)
    const next = isWanting ? undefined : [...tiles?.near(focus.x, focus.z, TILE.growM) ?? []].filter((tile) => !shown.has(tile)).sort((a, b) => awayM(a, focus) - awayM(b, focus))[0]
    if (needsThings || !thingsAt || Math.hypot(eye.x - thingsAt.x, eye.z - thingsAt.z) > THINGS.moveM) { thingsAt = { x: eye.x, z: eye.z }; needsThings = false; work = arrange(eye) }
    else if (next) work = grow(next)
  }

  return {
    sheets,
    get isSettled() { return work === null && !isWanting && !needsThings },
    get isAtRest() { return !isTending || (work === null && !needsThings) },
    count: () => green.count(),
    update({ focus, eye, isNear, sight, workMs }) {
      if (isDisposed) return
      isTending = isNear
      if (isNear) tend(focus, eye, workMs ?? WORK_MS, workMs !== undefined)
      // 放在最后：刚重拼的网格当帧就要裁，不然会有一帧画出全城
      for (const crop of crops) crop.crop(sight)
    },
    dispose() {
      isDisposed = true
      work = null
      for (const { geometries, paving } of shown.values()) for (const own of [...geometries, paving]) own.dispose()
      shown.clear()
      yards.clear()
      for (const own of [...base, ...sheets.map(({ geometry }) => geometry)]) own.dispose()
      real.texture.dispose()
      real.tone.dispose()
    },
  }
}

/** 几块地并成一张网格 */
function joined(parts: readonly BufferGeometry[]): BufferGeometry {
  const geometry = new BufferGeometry(), vertices = parts.reduce((sum, part) => sum + part.getAttribute('position').count, 0), indices = parts.reduce((sum, part) => sum + (part.index?.count ?? 0), 0), index = new Uint32Array(indices)
  for (const [name, size] of [['position', 3], ['plan', 4], ['mark', 2]] as const) {
    const list = new Float32Array(vertices * size)
    let at = 0
    for (const part of parts) { const own = part.getAttribute(name).array; list.set(own, at); at += own.length }
    geometry.setAttribute(name, new BufferAttribute(list, size))
  }
  let at = 0, first = 0
  for (const part of parts) { for (const i of part.index?.array ?? []) index[at++] = first + i; first += part.getAttribute('position').count }
  return geometry.setIndex(new BufferAttribute(index, 1))
}
