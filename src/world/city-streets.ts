import { DynamicDrawUsage, Group, Mesh, Vector4, type BufferGeometry, type Material } from 'three'
import { isShanghai } from '../line/city-facts.ts'
import { STREET, type StreetKind } from '../line/street-scenes.ts'
import type { StreetTile, StreetTiles } from '../line/street-tiles.ts'
import type { Block } from './city-blocks.ts'
import { isStood } from './bridge-style.ts'
import { chance } from './city-districts.ts'
import { resample, ribbonGeometry, type Flat, type Point, type Rgb } from './city-geometry.ts'
import type { CityUniforms } from './city-material.ts'
import { HERE, IS_LEFT } from './city-style.ts'
import { frontsOf, type Fronts, type Prop } from './city-street-fronts.ts'
import { yardMaterial } from './city-street-material.ts'
import { carsNear, closestOn, LANES, pointOn, ROW_M, rowsOf, WALK_M, type Car, type Street, type StreetPlan } from './city-street-plan.ts'
import { createPace, type Pace } from './pace.ts'
import { cropped, type Cropped, type Lot, type Sight } from './city-sight.ts'
import { thinned } from './city-viaducts.ts'
import { createDecks, deckDetail, deckMaterial, type DeckLine } from './street-deck.ts'
import { parkedIn, parkedVersion, type Parked } from './green-fill.ts'
import { carLamp, createRuns, moversNear, settleRuns, VEHICLE_M, walkLamp, type Run, type Tide, type VehicleKind } from './street-flow.ts'
import type { Roof } from './city-heights.ts'
import { gateQueues } from './street-gates.ts'
import { clearCrossings, clearWays, createTrackRoom, keptClear, SPLIT_ID } from './street-clear.ts'
import { raiseWays, turnedOvers, type Over } from './street-over.ts'
import { createWater, footprints, deckFixtures, entrancesOf, furnish, isVehicle, standsDry, type Fixture, type Lamp } from './street-furnish.ts'
import { box, createKitLayer, createPools, FACE, half, isCutThrough, Kit, kitMaterial, POOL, spanOf, wheel, type Part, type Pose } from './street-kit.ts'
import { BARGE, BRAKES, dyesOf, fixtureOf, paintOf, placePerson, placeRider, VEHICLES } from './street-models.ts'
import { createNet, isSketch, waysOfStreet, waySteps, type Net, type Road, type Way } from './street-net.ts'
import { farPaint, roadGeometry, roadPaint, type Chunk } from './street-paint.ts'
import { footwaysOf, peopleNear, type Footways } from './street-people.ts'
import { gatesOf, lotsOf, sideParked, yardsOf } from './street-lots.ts'
import { turned, turnedAll, turnedLines, turnedTile, turnPaving } from './street-side.ts'
import { createSigns } from './street-signs.ts'

// 沿途街景的画面。有真实路网的地方照真实的画，没有的地方画示意街道，两样用同一套画法。
// 镜头附近的路、街具、车和人每走一段换一批，分几帧备好再换上；远处只留示意街道的一条带子。

export interface StreetView { readonly focus: Flat; readonly distanceM: number; /** 游戏时间。车、人和灯只跟着它走 */ readonly timeS: number; /** 见 CityView.sight */ readonly sight?: Sight | null; /** 高峰有几成，0 至 1。不给当平常 */ readonly busy?: number; /** 见 CityView.workMs */ readonly workMs?: number; /** 见 catch-up.ts */ readonly isBehind?: boolean; readonly pace?: Pace }
export interface StreetCount { readonly cars: number; readonly people: number; readonly props: number; readonly blocks: number; readonly trees: number; /** 画出来的零件 */ readonly parts: number }
export interface StreetLayer {
  readonly group: Group
  update(view: StreetView): void
  /** 现在摆着多少，给测试和核对用 */
  count(): StreetCount
  /** 镜头附近的都摆好了 */
  readonly isSettled: boolean
  dispose(): void
}
export interface StreetLayerOptions {
  readonly plan: StreetPlan
  /** 快速路、大桥和别的真实道路上的车流 */
  readonly roads: readonly Street[]
  readonly barges: readonly Block[]
  readonly uniforms: CityUniforms
  /** 楼和树用城市现成的材质和影子 */
  readonly addBlocks: (blocks: readonly Block[], role: 'near' | 'tree') => Lot
  readonly dropBlocks: (lot: Lot, role: 'near' | 'tree') => void
  /** 沿线真实街道。没有就全用示意 */
  readonly tiles?: StreetTiles | null
  /** 登记过的湖、江和海湾，街具不立在里面 */
  readonly isInLake?: (x: number, z: number) => boolean
  /** 高架桥面，宽的在先。标线、护栏、声屏障和灯都照它画 */
  readonly decks?: readonly DeckLine[]
  /** 贴地和高架的轨道，y 是轨面高度，见 lowTracks。路、人、车和立着的东西都给它让开 */
  readonly rails?: readonly (readonly Point[])[]
  /** 路堑上面的平桥，见 city-heights.ts */
  readonly roofs?: readonly Roof[]
  /** 有轨电车的平交道口 */
  readonly gates?: readonly Roof[]
  /** 从贴地的轨道上面抬起来过去的路 */
  readonly overs?: readonly Over[]
}

/** 楼摆到这么远，要盖住 city.ts 里细楼的范围；小东西和车近得多 */
const BLOCKS_M = 2450, TREES_M = 1150, PROPS_M = 900, YARD_CARS_M = 480, /** 镜头或剖口挪开这么远才把立着的东西重摆一遍 */ REDRESS_M = 8, CARS_M = 760, ROADS_M = 1000, PEOPLE_M = 270, THINGS_M = 780, DECK_M = 800
/** 这么近的路分出路缘 */
const CURB_M = 340
/** 镜头挪这么远换一批。格点固定，同一处总是同一批 */
const MOVE_M = 200, JUMP_M = 900
/** 刚到一处，先把这么近的摆好，再摆远的 */
const FIRST_M = 340
/** 镜头比这远，小东西只有一两个像素 */
const FAR_M = 3800, STREET_SEEN_M = 14_000
/** 每帧花这么多毫秒备料，不让正在开的车顿住；一批最迟多久备好。见 pace.ts */
const WORK_MS = 2.5, DUE_MS = 4000
const MOST_CELLS = 2600
/** 街和高架之间那条绿化的半宽。外缘 5 m 渐隐，要伸进街面底下 */
const VERGE_HALF_M = 8
const ORDER = { yard: -85, street: -77.5, near: -76.5, pool: -68, wall: 0, deck: 2 } as const

/** 街边的地是草、是硬地还是田：按这一种街景里绿地占几成 */
function groundOf({ id, front }: StreetKind): Rgb {
  const green = (front.grove ?? 0) + (id === 'estate' || id === 'town' ? 0.42 : id === 'tech' || id === 'campus' ? 0.4 : id === 'avenue' ? 0.26 : 0.08)
  return [Math.min(1, green), id === 'works' || id === 'port' ? 0 : id === 'lane' ? 1 : 0.6, id === 'field' ? 1 : id === 'village' ? 0.72 : 0]
}
/** 亮着的那盏灯，朝 -x */
const lampOf = (ink: number): Part => ({ ...wheel(0, 0, 0.135, 0.05, ink, 460), y: -0.135, face: FACE.signal })
/** 立着的东西多高、往旁边伸出多远 */
export const sizeOf = ({ kind, size = [1, 1, 1] }: Fixture): { readonly tallM: number; readonly wideM: number } => {
  const parts = isVehicle(kind) ? VEHICLES[kind] : fixtureOf(kind), [long, high, wide] = size
  return { tallM: Math.max(...parts.map((p) => p.y + p.high)) * high, wideM: Math.max(...parts.map((p) => Math.hypot((Math.abs(p.x) + p.long / 2) * long, (Math.abs(p.z) + p.wide / 2) * wide))) }
}
const LAMPS = [lampOf(0xf0402c), lampOf(0xf2ac2e), lampOf(0x35d488)] as const
/** 远看只剩一两个像素时，用一个小方块接着亮 */
const LAMPS_FAR = LAMPS.map(({ ink }) => box([-0.03, 0.03], [-0.13, 0.13], half(0.26), ink, { face: FACE.signal, seenM: 700 }))
const CAR_KIND: Readonly<Record<Exclude<Car['kind'], 'car'>, VehicleKind>> = { van: 'van', bus: 'bus', truck: 'truck' }
const kindOfCar = ({ kind, tone }: Car): VehicleKind => (kind !== 'car' ? CAR_KIND[kind] : tone < 0.5 ? 'sedan' : tone < 0.8 ? 'suv' : 'taxi')

/** 真实的路占着哪里：每隔几米记一点，示意的东西照着让开 */
function createRoadMap(ways: readonly Way[]) {
  const CELL_M = 40, cells = new Map<string, number[]>(), keyOf = (x: number, z: number) => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`
  for (const { points, halfM, paint } of ways) if (paint === 'street') points.forEach((b, i) => {
    const a = points[i - 1]
    if (!a) return
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 6))
    for (let k = 0; k <= n; k++) { const x = a.x + (b.x - a.x) * k / n, z = a.z + (b.z - a.z) * k / n, key = keyOf(x, z), list = cells.get(key); if (list) list.push(x, z, halfM); else cells.set(key, [x, z, halfM]) }
  })
  return {
    /** 离车行道边不到 spareM */
    touches(x: number, z: number, spareM: number): boolean {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const list = cells.get(keyOf(x + i * CELL_M, z + j * CELL_M))
        if (list) for (let k = 0; k < list.length; k += 3) if (Math.hypot((list[k] ?? 0) - x, (list[k + 1] ?? 0) - z) < (list[k + 2] ?? 0) + spareM) return true
      }
      return false
    },
  }
}
type RoadMap = ReturnType<typeof createRoadMap>
/** 人和一盏红绿灯多大。灯跟着灯杆收，灯杆的横臂伸出几米 */
const PERSON_M = [1.9, 0.4, 0.4] as const, LAMP_M = [1, 6, 6] as const
/** 备好的一批 */
interface Scene { readonly net: Net; readonly runs: readonly Run[]; readonly stops: readonly Fixture[]; readonly lamps: readonly Lamp[]; readonly footways: Footways; readonly fixtures: readonly Fixture[] }

/** 看得见的范围，边上多留一圈：转头时不必每一度都重摆 */
const inSight = (sight: Sight | null, x: number, y: number, z: number, spareM: number): boolean => !sight || sight.exact.every(([a, b, c, d]) => a * x + b * y + c * z + d > -spareM)

/** 示意候车亭旁边没有画出来的示意街道。只管上海，别的城照原来的摆 */
export function strayStops(drawn: readonly Way[]): (prop: Pick<Prop, 'kind' | 'x' | 'z'>) => boolean {
  const map = isShanghai() ? createRoadMap(drawn) : null
  return ({ kind, x, z }) => map !== null && kind === 'busStop' && !map.touches(x, z, 3)
}
export function createStreets({ plan, roads, barges, uniforms, addBlocks, dropBlocks, isInLake, tiles = null, decks = [], rails = [], roofs = [], gates = [], overs = [] }: StreetLayerOptions): StreetLayer {
  /** 和路一样在翻过来的一面算 */
  const turnedRoof = ({ a, b, via = [] }: Roof): Roof => ({ a: turned(a), b: turned(b), via: via.map(turned) })
  const room = createTrackRoom(rails.map(turnedAll), roofs.map(turnedRoof), gates.map(turnedRoof)), isOnTrack = (own: Flat) => room.touches(turned(own))
  const lifted = turnedOvers(overs), highAt = (p: Flat): number => Math.max(0, ...lifted.map(({ lift }) => lift(p))), raise = (own: Fixture): Fixture => { const y = highAt(own); return y > 0 ? { ...own, y: own.y + y } : own }
  const group = new Group(), hole = { value: new Vector4(0, 0, ROADS_M, 0) }, yard = yardMaterial(uniforms, hole), far = farPaint(uniforms, 3.4, 2.4, STREET.halfM, hole), paving = roadPaint(uniforms, hole), boxes = kitMaterial(uniforms, false), drums = kitMaterial(uniforms, true)
  const flat = (geometry: BufferGeometry, material: Material, order: number): Mesh => {
    const mesh = new Mesh(geometry, material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = mesh.frustumCulled = false
    group.add(mesh)
    return mesh
  }
  const reachOf = (kind: StreetKind) => (rowsOf(kind) * ROW_M + 6) / 2
  /** 沿街往右偏 offM 的一条线，负的是靠轨道一侧 */
  const beside = (street: Street, offM: number) => thinned(street.at.map((m) => { const p = pointOn(street, m); return { x: p.x - Math.sin(p.turnRad) * offM, y: 0, z: p.z + Math.cos(p.turnRad) * offM } }), 0.4)
  /** 资料画全的地方和没画全的地方分开成几段，前一种的颜色加上记号，见 yardMaterial */
  const parted = (line: ReturnType<typeof beside>, halfM: number, [r, g, b]: Rgb): { readonly points: ReturnType<typeof beside>; readonly halfM: number; readonly color: Rgb }[] => {
    const own = tiles ? resample(line, 60, (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: 0, z: p.z + (q.z - p.z) * t })) : line, runs: { isReal: boolean; points: ReturnType<typeof beside> }[] = []
    own.forEach((p, i) => {
      const isReal = tiles?.covers(p.x, p.z) ?? false, last = runs.at(-1)
      if (last && last.isReal === isReal) last.points.push(p)
      else { last?.points.push(p); runs.push({ isReal, points: [p] }) }
      if (i === own.length - 1 && runs.at(-1)?.points.length === 1) runs.pop()
    })
    return runs.map(({ isReal, points }) => ({ points: thinned(points, 0.4), halfM, color: [r + (isReal ? 2 : 0), g, b] }))
  }
  const surfaces = [
    // 两种地合成一次画，先画的在下面。街和高架之间是绿化，不露出底下的田垄。郊外的田本来就种到桥边
    cropped(flat(ribbonGeometry([...plan.streets.filter(({ kind }) => kind.id !== 'field').flatMap((street) => parted(beside(street, -WALK_M - VERGE_HALF_M + 5.5), VERGE_HALF_M, [0.9, 0.6, 0])),
    // 直的一长段只留两头，全网几百公里也只有几万个面
    ...plan.streets.flatMap((street) => { const reachM = reachOf(street.kind); return parted(beside(street, WALK_M + reachM - 0.5), reachM, groundOf(street.kind)) })]), yard, ORDER.yard)),
    cropped(flat(ribbonGeometry(plan.streets.map(({ points, id }) => ({ points: thinned(points, 0.12), halfM: WALK_M, color: [id * 0.37 % 1, 1, 1] }))), far, ORDER.street)),
  ]
  const still = { kit: new Kit(), layer: createKitLayer(boxes, drums) }, moving = { kit: new Kit(), layer: createKitLayer(boxes, drums) }, pools = createPools(uniforms), signs = createSigns(uniforms)
  pools.mesh.renderOrder = ORDER.pool
  group.add(...still.layer.meshes, ...moving.layer.meshes, pools.mesh, signs.mesh)
  const deckLanes = createDecks(decks), deckIds = new Map(decks.map((deck) => [deck.id, deck]))
  const concrete = deckMaterial(uniforms)
  let sheet: Mesh | null = null, deckParts: readonly Cropped[] = []

  // ---- 镜头附近的一批 ----

  const cells = new Map<string, Fronts>(), ownPace = createPace()
  let anchor: Flat | null = null, work: Generator<void, () => void> | null = null, shown: { readonly near?: Lot; readonly tree?: Lot } = {}, scene: Scene | null = null, tilesNow: readonly StreetTile[] = []
  let decksHere: readonly Street[] = [], real: RoadMap = createRoadMap([]), counted = { props: 0, blocks: 0, trees: 0 }, carCount = 0, peopleCount = 0, isDisposed = false
  let roadsNow: { readonly chunks: readonly Chunk[]; readonly all: ArrayLike<number> } = { chunks: [], all: [] }
  /** 街具是照哪个镜头摆的 */
  let dressed: { readonly x: number; readonly y: number; readonly z: number; readonly axis: readonly number[]; readonly isNear: boolean; readonly version: number; /** 剖口的中点和宽 */ readonly cut: readonly number[] } | null = null
  /** 用地里停着的车，近处的压一块影子 */
  let parkedNear: readonly Parked[] = []

  function dropShown(): void { for (const role of ['near', 'tree'] as const) { const lot = shown[role]; if (lot) dropBlocks(lot, role) } }
  const kinds = new Map<string, StreetKind>()
  /** 真实的路算哪一种街景：照最近的那段沿途街道 */
  function kindAt({ x, z }: Flat): StreetKind {
    const key = `${Math.round(x / 150)},${Math.round(z / 150)}`, kept = kinds.get(key)
    if (kept) return kept
    let best: Street | undefined, bestM = Infinity
    for (const reachM of [300, 1200, 4000]) {
      for (const street of plan.near(x, z, reachM)) { const p = pointOn(street, closestOn(street, x, z)), awayM = Math.hypot(p.x - x, p.z - z); if (awayM < bestM) { bestM = awayM; best = street } }
      if (best) break
    }
    const kind = (best ?? plan.streets[0])?.kind
    if (!kind) throw new Error('没有街道')
    kinds.set(key, kind)
    return kind
  }
  /** 示意街道只留在没有真实道路、资料也没覆盖的地方 */
  const isBare = ({ points, halfM }: Way, map: RoadMap): boolean => points.every((p, i) => {
    const q = points[i + 1] ?? p, n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 12))
    return Array.from({ length: n }, (_, k) => ({ x: p.x + (q.x - p.x) * k / n, z: p.z + (q.z - p.z) * k / n })).every(({ x, z }) => !tiles?.covers(x, z) && !map.touches(x, z, halfM + 5))
  })
  const isWithin = (road: Pick<Road, 'points'>, at: Flat, reachM: number): boolean => road.points.some((b, i) => { const a = road.points[i - 1] ?? b, dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / square)) : 0; return Math.hypot(a.x + dx * t - at.x, a.z + dz * t - at.z) < reachM })

  /** most 是这一批摆到多远：刚到一处先摆近的一圈 */
  function* gather(at: Flat, most: number, own: readonly StreetTile[]): Generator<void, () => void> {
    const blocksM = Math.min(most, BLOCKS_M), roadsM = Math.min(most, ROADS_M), thingsM = Math.min(most, THINGS_M), decksM = Math.min(most, DECK_M)
    const isIn = (p: Flat, reachM: number) => Math.hypot(p.x - at.x, p.z - at.z) < reachM
    // 以下凡是和路有关的都在翻过来的一面算，there 是镜头在那一面的位置；map、楼、树和桥面在原来的一面
    const there = turned(at), kindThere = (p: Flat) => kindAt(turned(p)), flipped = own.map(turnedTile)
    const isBuilt = footprints(own)
    yield
    const cleared = yield* clearWays(raiseWays(yield* waySteps(flipped, kindThere), lifted).filter((way) => isWithin(way, there, roadsM + 120)), room, (p) => isBuilt(turned(p)), new Set(flipped.flatMap(({ roads: list }) => list.filter(({ bridge, layer }) => bridge || layer > 0).map(({ id }) => id)))), { ways } = cleared
    yield
    const map = createRoadMap(turnedLines(ways)), bare = plan.near(at.x, at.z, roadsM + 200).flatMap(waysOfStreet).filter((way) => isWithin(way, at, roadsM + 200) && isBare(way, map)), sketches = turnedLines(bare), isStray = strayStops(bare)
    yield
    const wet = createWater(own, isInLake), isWet = (p: Flat) => wet(turned(p)), spots = flipped.flatMap((tile) => tile.spots).filter((spot) => isIn(turned(spot.at), thingsM)), { gates, aprons } = entrancesOf(spots, ways, (p) => { const { x, z } = turned(p); return tiles?.covers(x, z) ?? false }, isWet)
    const isYard = yardsOf(own), isFree = (p: Flat, spareM: number) => { const q = turned(p); return !room.touches(p, spareM) && !room.isGate?.(p) && !isYard(q) && !map.touches(q.x, q.z, spareM) && !wet(q) && !isBuilt(q) && !isStood(q, 2.4) }
    yield
    const lots = lotsOf(flipped, (p) => isIn(turned(p), thingsM), isFree, kindThere)
    yield
    const rest = yield* clearWays([...lots.ways, ...aprons, ...sketches], room), net = createNet([...ways, ...rest.ways], { signals: new Set(own.flatMap(({ junctions }) => junctions.filter(({ signals }) => signals).flatMap(({ id }) => [id, id + SPLIT_ID]))) })
    yield
    const runs = createRuns(net)
    yield
    yield* settleRuns(runs)
    const lay = (isUp: boolean) => roadGeometry(net, (road) => (road.lift !== undefined) === isUp && isWithin(road, there, roadsM), (road) => isWithin(road, there, CURB_M)), paved = turnPaving(yield* lay(false))
    // 抬起来的路面写不了深度，和高架桥面一起排在桥身后面画
    const high = lifted.length > 0 ? yield* lay(true) : null, upAt = high?.geometry.getAttribute('position').array ?? []
    for (let i = 0; i < upAt.length; i += 3) upAt[i + 1] = (upAt[i + 1] ?? 0) + highAt({ x: upAt[i] ?? 0, z: upAt[i + 2] ?? 0 })
    yield

    const decksNear = decks.filter((deck) => isWithin(deck, at, decksM))
    yield
    const decked = yield* deckDetail(decksNear, deckLanes, at, decksM)
    const blocks: Block[] = [], trees: Block[] = [], props: Prop[] = []
    // 资料画全的地方归真实的楼和树；再远一点真的还没摆，先留着示意的
    const isTaken = (p: Flat) => (tiles?.covers(p.x, p.z) ?? false) && isIn(p, roadsM)
    if (cells.size > MOST_CELLS) cells.clear()
    // 候车亭只跟着画出来的示意街道：街没画，亭子就不留在田里
    for (const street of plan.near(at.x, at.z, blocksM)) for (let m = 50; m < street.lengthM + 50; m += 100) {
      if (!isIn(pointOn(street, Math.min(m, street.lengthM)), blocksM)) continue
      const cell = frontsOf(street, m - 50, Math.min(street.lengthM, m + 49), plan, cells)
      const isFit = (block: Block) => !isTaken(block) && isOffRoad(block, map) && !isOnTrack(block), lost = cell.blocks.filter((block) => !isFit(block))
      // 楼身让了路，压在它上面的机房和塔楼也不留在半空
      for (const block of cell.blocks) if (isFit(block) && !(block.baseM > 0 && lost.some((low) => low.baseM < block.baseM && Math.hypot(low.x - block.x, low.z - block.z) < Math.max(low.eastWestM, low.northSouthM) / 2))) blocks.push(block)
      for (const tree of cell.trees) if (isIn(tree, TREES_M) && !isTaken(tree) && !map.touches(tree.x, tree.z, 1.5) && !isOnTrack(tree)) trees.push(tree)
      for (const prop of cell.props) if (isIn(prop, PROPS_M) && prop.kind !== 'lamp' && !isStray(prop) && !tiles?.covers(prop.x, prop.z) && !map.touches(prop.x, prop.z, Math.max(prop.alongM, prop.acrossM) / 2 + 3) && !isOnTrack(prop)) props.push(prop)
      yield
    }
    // 相邻两次取格子会重复一格，同一份只摆一次
    const once = <T>(list: readonly T[]) => [...new Set(list)], [kept, wood, things] = [once(blocks), once(trees), once(props)]
    const stops = things.filter(({ kind }) => kind === 'busStop'), isDressed = (road: Road) => isWithin(road, there, thingsM)
    const furniture = yield* furnish(net, [...spots.filter(({ kind }) => kind !== 'subwayEntrance'), ...gates], isDressed, turnedAll(stops)), isDry = standsDry(isWet), waiting = furniture.stops.filter((stop) => isDry(stop) && !room.touches(stop, 3)), offRoad = (p: Flat) => isFree(p, 0.3)
    furniture.stops.splice(0, furniture.stops.length, ...waiting)
    yield
    const allWays = footwaysOf(net, (p) => isBuilt(turned(p)))
    yield
    const queues = gateQueues(ways, room, (p) => !room.touches(p, 1) && !isBuilt(turned(p)) && !wet(turned(p))), footways = { ...clearCrossings(allWays, room), waits: queues.people }
    yield
    // 树池跟着示意街道的行道树；真实街道的树和树池由别处种
    const pits: Fixture[] = []
    for (const road of net.roads) if (isSketch(road) && isDressed(road)) for (const tree of turnedAll(wood)) {
      const awayM = Math.abs(sideOf(road, tree))
      if (awayM > road.halfM + 0.6 && awayM < road.halfM + road.walkR - 0.5) pits.push({ kind: 'treePit', x: tree.x, y: 0, z: tree.z, turnRad: tree.turnRad, tone: 0.5 })
    }
    yield
    const parked = sideParked(net.roads.filter(isDressed), isFree), gated = gatesOf(spots, ways, isFree)
    yield
    const standing = yield* keptClear([...[...furniture.fixtures.filter(isDry), ...parked].map(raise), ...lots.cars, ...queues.cars, ...gated, ...pits], room, sizeOf, offRoad), poles = standing.filter(({ kind }) => kind === 'signalPole' || kind === 'walkPole' || kind === 'signPole')
    const fixtures: Fixture[] = [...turnedAll([...standing, ...cleared.fences, ...rest.fences]), ...things.map((p): Fixture => ({ kind: p.kind, x: p.x, y: p.baseM + (p.kind === 'busStop' ? 0.14 : 0), z: p.z, turnRad: p.turnRad, tone: p.tone, ...(p.kind !== 'busStop' && { size: [p.alongM, p.heightM, p.acrossM] as const }) })), ...yield* deckFixtures(decksNear, deckLanes, at, decksM)]
    // 等车的人在翻过来的一面算，灯和路牌直接画
    furniture.stops.push(...turnedAll(stops.map((p): Fixture => ({ kind: 'busStop', x: p.x, y: 0.14, z: p.z, turnRad: p.turnRad, tone: p.tone }))))
    // 杆子没了，灯和牌子也不留
    const isUp = (own: Flat) => poles.some((p) => Math.hypot(p.x - own.x, p.z - own.z) < 6.5), lamps = turnedAll(furniture.lamps.filter(isUp)), plates = turnedAll(furniture.plates.filter(isUp))
    yield
    return () => {
      dropShown()
      shown = { ...(kept.length > 0 && { near: addBlocks(kept, 'near') }), ...(wood.length > 0 && { tree: addBlocks(wood, 'tree') }) }
      const { geometry, chunks } = paved, all = geometry.index?.array.slice() ?? new Uint32Array()
      geometry.index?.setUsage(DynamicDrawUsage)
      if (sheet) { sheet.geometry.dispose(); sheet.geometry = geometry } else sheet = flat(geometry, paving, ORDER.near)
      roadsNow = { chunks, all }
      for (const { mesh } of deckParts) { mesh.removeFromParent(); mesh.geometry.dispose() }
      deckParts = [cropped(flat(decked.walls, concrete, ORDER.wall)), cropped(flat(decked.paint, paving, ORDER.deck)), ...(high ? [cropped(flat(turnPaving(high).geometry, paving, ORDER.deck))] : [])]
      hole.value.set(at.x, at.z, roadsM, 1)
      scene = { net, runs, stops: furniture.stops, lamps, footways, fixtures }
      real = map
      dressed = null
      signs.fill(plates, at)
      counted = { props: fixtures.length, blocks: kept.length, trees: wood.length }
    }
  }
  /** 示意的楼不压在真实的路上：四角、四边和正中都看一眼 */
  const isOffRoad = ({ x, z, eastWestM, northSouthM, turnRad }: Block, map: RoadMap): boolean => {
    const c = Math.cos(turnRad), s = Math.sin(turnRad), n = Math.max(1, Math.ceil(eastWestM / 12)), k = Math.max(1, Math.ceil(northSouthM / 12))
    for (let i = 0; i <= n; i++) for (let j = 0; j <= k; j++) { const right = (i / n - 0.5) * eastWestM, down = (j / k - 0.5) * northSouthM; if (map.touches(x + right * c - down * s, z + right * s + down * c, 2)) return false }
    return true
  }
  function sideOf(road: Road, at: Flat): number { const p = pointOn({ points: road.points.map(({ x, z }) => ({ x, y: 0, z })), at: road.at }, closestOn({ points: road.points.map(({ x, z }) => ({ x, y: 0, z })), at: road.at }, at.x, at.z)), offM = (at.z - p.z) * Math.cos(p.turnRad) - (at.x - p.x) * Math.sin(p.turnRad); return Math.hypot(at.x - p.x, at.z - p.z) > Math.abs(offM) + 0.1 ? Infinity : offM }

  let sinceMs = 0, isCatching = true, gatheredAt: Flat | null = null
  function arrange(focus: Flat, { workMs, isBehind = false, pace = ownPace }: Pick<StreetView, 'workMs' | 'isBehind' | 'pace'>): void {
    const isHurried = workMs !== undefined, startMs = performance.now()
    if (!isHurried && pace.isFull) return
    const movedM = anchor ? Math.max(Math.abs(focus.x - anchor.x), Math.abs(focus.z - anchor.z)) : Infinity, isMoved = movedM > MOVE_M * 0.75, isJump = movedM > JUMP_M
    if (isMoved) anchor = { x: Math.round(focus.x / MOVE_M) * MOVE_M, z: Math.round(focus.z / MOVE_M) * MOVE_M }
    const at = anchor ?? focus, here = tiles?.near(at.x, at.z, ROADS_M) ?? []
    if (isJump) isCatching = true
    const isOld = at !== gatheredAt || here.length !== tilesNow.length || here.some((tile) => !tilesNow.includes(tile))
    if (!isOld && !work && !isBehind) isCatching = false
    // 摆到一半又到了一格、又挪了一段：手上这批先摆出来，再摆新的，不从头来
    if (isOld && (!work || isJump || isHurried)) {
      const isEmpty = !isHurried && isJump
      tilesNow = here
      gatheredAt = at
      sinceMs = startMs
      // 换线、跳站一下子到了别处，跟前是空的：跟前的一圈当场摆，远的再分步补
      if (isEmpty) for (const near = gather(at, FIRST_M, here);;) { const step = near.next(); if (step.done) { step.value(); break } }
      work = gather(at, BLOCKS_M, here)
      decksHere = [...roads.filter((road) => { const p = pointOn(road, closestOn(road, at.x, at.z)); return Math.hypot(p.x - at.x, p.z - at.z) < CARS_M + MOVE_M })]
    }
    if (!work) return
    // 一点点备，备好之前旧的先留着
    const mostMs = workMs ?? pace.give(WORK_MS, DUE_MS, sinceMs, isCatching)
    do {
      const step = work.next()
      if (!step.done) continue
      step.value()
      work = null
      break
    } while (performance.now() - startMs < mostMs)
    pace.took(startMs)
  }

  // ---- 每帧 ----

  /** 摆一件立着的东西。剖口碰到的整件不摆；隔几米才重摆一遍，所以宽放这几米 */
  function stand(parts: readonly Part[], pose: Pose, awayM: number): void { if (!isCutThrough(uniforms, pose, spanOf(parts), REDRESS_M)) still.kit.place(parts, pose, awayM) }
  /** 单位大小的东西按三边拉长 */
  function placeSized(parts: readonly Part[], pose: Pose, [long, high, wide]: readonly [number, number, number], awayM: number): void {
    stand(parts.map((p) => ({ ...p, x: p.x * long, y: p.y * high, z: p.z * wide, long: p.long * long, high: p.high * high, wide: p.wide * wide, front: p.front * long, back: p.back * long, side: p.side * wide })), pose, awayM)
  }
  /** 路面只交看得见的几段，先后不变 */
  function crop(sight: Sight | null): void {
    const index = sheet?.geometry.index, eye = uniforms.eyeAt.value
    if (!sheet || !index) return
    let count = 0
    for (const { from, count: many, x, z, reachM } of roadsNow.chunks) if (inSight(sight, x, 0, z, reachM + 12 + Math.hypot(x - eye.x, z - eye.z) * 0.1)) { for (let i = 0; i < many; i++) index.array[count + i] = roadsNow.all[from + i] ?? 0; count += many }
    index.clearUpdateRanges()
    index.addUpdateRange(0, count)
    index.needsUpdate = true
    sheet.geometry.setDrawRange(0, count)
  }
  /** 镜头挪开几米或转过几度，把立着的东西和路面重挑一遍，只摆看得见的 */
  function dress(sight: Sight | null, isNear: boolean): void {
    const { eyeAt: { value: eye }, cover: { value: [, middle] }, coverM: { value: { y: cutM } } } = uniforms, axis = sight?.exact.flatMap(([a, b, c]) => [a, b, c]) ?? [], cut = cutM > 0 ? [middle?.x ?? 0, middle?.y ?? 0, cutM] : [0, 0, 0]
    if (dressed && dressed.isNear === isNear && dressed.version === parkedVersion() && Math.hypot(dressed.x - eye.x, dressed.y - eye.y, dressed.z - eye.z) < REDRESS_M && Math.hypot(...cut.map((v, i) => v - (dressed?.cut[i] ?? 0))) < REDRESS_M && axis.length === dressed.axis.length && axis.every((v, i) => Math.abs(v - (dressed?.axis[i] ?? 0)) < 0.06)) return
    dressed = { x: eye.x, y: eye.y, z: eye.z, axis, isNear, version: parkedVersion(), cut }
    crop(sight)
    still.kit.clear()
    for (const b of barges) { const awayM = Math.hypot(b.x - eye.x, b.z - eye.z); if (awayM < 6000 && inSight(sight, b.x, 0, b.z, 40 + awayM * 0.1)) still.kit.place(BARGE, { x: b.x, y: 0, z: b.z, turnRad: b.turnRad, dyes: dyesOf('barge', b.tone) }, awayM) }
    if (isNear && scene) for (const { kind, x, y, z, turnRad, tone, size, isTurned = false } of scene.fixtures) {
      const awayM = Math.hypot(x - eye.x, y - eye.y, z - eye.z)
      if (awayM > PROPS_M || !inSight(sight, x, y, z, 18 + awayM * 0.1)) continue
      const isCar = isVehicle(kind), pose = { x, y, z, turnRad, dyes: isCar ? paintOf(kind, tone) : dyesOf(kind, tone), isTurned }, nearM = Math.max(0, awayM - 9), parts = isCar ? VEHICLES[kind] : fixtureOf(kind)
      if (size) placeSized(parts, pose, size, nearM)
      else stand(parts, pose, nearM)
    }
    parkedNear = isNear ? tilesNow.flatMap(parkedIn).filter(({ x, z }) => { if (isOnTrack({ x, z })) return false; const awayM = Math.hypot(x - eye.x, z - eye.z); return awayM < YARD_CARS_M && inSight(sight, x, 0, z, 18 + awayM * 0.1) }) : []
    for (const { kind, x, z, turnRad, tone } of parkedNear) stand(VEHICLES[kind], { x, y: 0.01, z, turnRad, dyes: paintOf(kind, tone) }, Math.max(0, Math.hypot(x - eye.x, eye.y, z - eye.z) - 9))
    still.layer.fill(still.kit)
  }
  function drive(focus: Flat, timeS: number, tide: Tide, sight: Sight | null): void {
    const { kit } = moving, eye = uniforms.eyeAt.value, night = uniforms.night.value, away = (x: number, y: number, z: number) => Math.hypot(x - eye.x, y - eye.y, z - eye.z)
    kit.clear()
    pools.clear()
    carCount = peopleCount = 0
    /** 快到看不见的地方渐渐收掉，不在边上忽然没了 */
    const fade = (x: number, z: number, reachM: number, overM: number) => Math.max(0, Math.min(1, (reachM - Math.hypot(x - focus.x, z - focus.z)) / overM))
    const putVehicle = (kind: VehicleKind, x: number, y: number, z: number, turnRad: number, shownAs: number, tone: number, rolledM: number, isBraking: boolean, isRiding: boolean): void => {
      carCount++
      const scale = Math.min(shownAs, fade(x, z, CARS_M, 70))
      const isBike = kind === 'ebike' || kind === 'bike' || kind === 'trike', [highM, longWayM, wideWayM] = spanOf(VEHICLES[kind])
      if (scale <= 0.02 || isCutThrough(uniforms, { x, y, z, turnRad }, [isBike ? PERSON_M[0] : highM, longWayM, wideWayM])) return
      const awayM = away(x, y, z)
      if (!inSight(sight, x, y, z, 9)) return
      const pose = { x, y, z, turnRad, scale, dyes: paintOf(kind, tone), spinRad: rolledM / 0.33, isTurned: IS_LEFT }, longM = VEHICLE_M[kind]
      kit.place(VEHICLES[kind], pose, awayM)
      if (isBraking) kit.place(BRAKES[kind] ?? [], pose, awayM)
      if (isBike && isRiding) placeRider(kit, { x, y, z, turnRad, tone, stepRad: rolledM * 1.9, stride: 1, shown: scale }, kind === 'bike', awayM)
      const wideM = isBike ? 0.7 : longM > 8 ? 2.6 : 1.9
      if (awayM < 320) pools.add(x, y + 0.012, z, turnRad, (longM + 0.9) * scale, (wideM + 0.9) * scale, POOL.shade, 0.5 * (1 - 0.5 * night))
      if (night > 0.05 && awayM < 420 && !isBike) {
        const c = Math.cos(turnRad), s = Math.sin(turnRad), headM = longM / 2 + 8.5
        pools.add(x + c * headM, y + 0.014, z + s * headM, turnRad, 17, 6, POOL.beam, 0.5 * night * scale)
        if (isBraking) pools.add(x - c * (longM / 2 + 1), y + 0.014, z - s * (longM / 2 + 1), turnRad, 3.4, 3, POOL.red, 0.3 * night)
      }
    }
    for (const { kind, x, z, turnRad } of parkedNear) if (away(x, 0, z) < 220) pools.add(x, 0.022, z, turnRad, VEHICLE_M[kind] + 0.9, kind === 'truck' ? 3.3 : 2.8, POOL.shade, 0.5 * (1 - 0.5 * night))
    if (scene) for (const m of turnedAll(moversNear(scene.runs, turned(focus), CARS_M, timeS, tide))) putVehicle(m.kind, m.x, m.y + 0.01, m.z, m.turnRad, m.shown, m.tone, m.rolledM, m.isBraking, true)
    // 快速路、大桥照旧；真实的路已经画出来的地方，地面上的这一批让开
    const express = carsNear(decksHere, focus, CARS_M, timeS).filter((car) => car.y > 1 || (!real.touches(car.x, car.z, 4) && !isOnTrack(car))).map((car) => {
      const own = car.id.split(':')[0] ?? '', deck = deckIds.get(Number(own)), byM = deck ? deckLanes.laneOffM(deck, closestOn(deck, car.x, car.z), car.lane === 0 ? 0 : 1, chance(Number(car.id.split(':')[2] ?? 0), car.lane, 263)) - (LANES[car.lane]?.offM ?? 0) : 0
      return { car, own, x: car.x - Math.sin(car.turnRad) * byM, z: car.z + Math.cos(car.turnRad) * byM }
    })
    for (const [i, { car, own, x, z }] of express.entries()) {
      // 匝道汇进来的地方两条线叠在一起：靠得太近的，后一条线上的那辆渐渐收掉
      const room = express.slice(0, i).reduce((least, other) => ((other.own !== own || other.car.lane !== car.lane) && Math.abs(other.car.y - car.y) < 2 && Math.abs((other.x - x) * Math.sin(car.turnRad) - (other.z - z) * Math.cos(car.turnRad)) < 2.4 ? Math.min(least, (Math.hypot(other.x - x, other.z - z) - (other.car.lengthM + car.lengthM) / 2 - 1) / 6) : least), 1)
      if (room > 0) putVehicle(kindOfCar(car), x, car.y, z, car.turnRad, Math.min(car.shown, room), car.tone, timeS * 17, false, true)
    }
    if (scene) {
      for (const own of peopleNear(scene.footways, scene.stops, turned(focus), PEOPLE_M, timeS, tide)) {
        const body = turned(own)
        peopleCount++
        const awayM = away(body.x, body.y, body.z)
        if (!inSight(sight, body.x, body.y, body.z, 3) || isCutThrough(uniforms, body, PERSON_M)) continue
        placePerson(kit, { ...body, shown: Math.min(body.shown, fade(body.x, body.z, PEOPLE_M, 30)) }, awayM)
        if (awayM < 120) pools.add(body.x, body.y + 0.012, body.z, 0, 0.75, 0.75, POOL.shade, 0.42)
      }
      for (const { x, y, z, turnRad, node, phase, walks } of scene.lamps) {
        const awayM = away(x, y, z)
        if (awayM > 700 || !inSight(sight, x, y, z, 2) || isCutThrough(uniforms, { x, y, z, turnRad }, LAMP_M, REDRESS_M)) continue
        const lit = walks ? (walkLamp(node, walks, timeS) ? 2 : 0) : carLamp(node, phase, timeS), up = walks ? (lit === 2 ? 0 : 0.36) : (2 - lit) * 0.36, lamp = awayM < 90 ? LAMPS[lit] : LAMPS_FAR[lit]
        // 圆灯的轴横着，转过来朝着来车
        const asideM = HERE?.fixtures.signal.isFlat && !walks ? (1 - lit) * 0.4 : null
        if (lamp) kit.place([lamp], { x: x - (asideM ?? 0) * Math.sin(turnRad), y: y + (walks ? up : asideM !== null ? 0 : lit === 0 ? 0.72 : lit === 1 ? 0.36 : 0), z: z + (asideM ?? 0) * Math.cos(turnRad), turnRad: awayM < 90 ? turnRad + Math.PI / 2 : turnRad }, awayM)
      }
    }
    moving.layer.fill(kit)
    pools.done()
  }

  return {
    group,
    update({ focus, distanceM, timeS, sight = null, busy = 0.5, workMs, isBehind, pace }) {
      if (isDisposed) return
      const isNear = distanceM < FAR_M, isWorn = distanceM < STREET_SEEN_M
      for (const { mesh, crop } of surfaces) { mesh.visible = isWorn; if (isWorn) crop(sight) }
      if (isWorn) arrange(focus, { ...(workMs !== undefined && { workMs }), ...(isBehind && { isBehind }), ...(pace && { pace }) })
      if (scene) hole.value.w = Math.max(0, Math.min(1, (FAR_M - distanceM) / 900))
      if (sheet) sheet.visible = isWorn && hole.value.w > 0
      for (const { mesh, crop } of deckParts) { mesh.visible = isWorn && hole.value.w > 0; if (mesh.visible) crop(sight) }
      for (const lot of [shown.near, shown.tree]) if (lot) lot.isShown = isWorn
      if (isWorn) dress(sight, isNear)
      still.layer.show(isWorn)
      moving.layer.show(isNear)
      signs.show(isNear && distanceM < 900)
      pools.mesh.visible = isNear
      if (isNear) drive(focus, timeS, { night: uniforms.night.value, busy }, sight)
    },
    count: () => ({ ...counted, cars: carCount, people: peopleCount, parts: still.kit.boxes.count + still.kit.drums.count + moving.kit.boxes.count + moving.kit.drums.count }),
    get isSettled() { return anchor !== null && work === null },
    dispose() {
      if (isDisposed) return
      isDisposed = true
      dropShown()
      for (const { mesh } of surfaces) mesh.geometry.dispose()
      sheet?.geometry.dispose()
      for (const { mesh } of deckParts) mesh.geometry.dispose()
      for (const own of [still.layer, moving.layer, pools, signs, yard, far, paving, concrete, boxes, drums]) own.dispose()
      cells.clear()
      kinds.clear()
      group.removeFromParent()
      group.clear()
    },
  }
}
