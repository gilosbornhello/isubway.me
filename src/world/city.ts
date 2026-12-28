import { smooth } from './frame.ts'
import { DataTexture, Group, IcosahedronGeometry, LinearFilter, Mesh, RedFormat, Vector3, Vector4, type BufferGeometry, type Material } from 'three'
import { riverBridgeOf, type RiverBridge } from '../line/river-bridge.ts'
import { isGap, isHeld } from '../line/span-bridges.ts'
import type { PierPlan } from '../line/pier-plan.ts'
import type { TrackRise } from '../line/track-rise.ts'
import type { RoadDeckPoint } from '../line/road-decks.ts'
import { laidTracks, type Rails } from '../line/round-tracks.ts'
import { pathPoints } from '../line/shanghai-city.ts'
import { cityNow } from '../line/city-facts.ts'
import { createCityMask, streetHalfM, type CityMask, type Cover } from '../line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../line/shanghai-route.ts'
import type { MetroNetwork, ShanghaiCity, ShanghaiCorridor } from '../line/shanghai-schema.ts'
import type { StreetTile, StreetTiles } from '../line/street-tiles.ts'
import { TILE_M } from '../line/street-tiles-codec.ts'
import { createBuildings, type BuildingHerd } from './building-herd.ts'
import { frontsOf } from './building-fronts.ts'
import { isShanghai } from '../line/city-facts.ts'
import { createCatchUp } from './catch-up.ts'
import { createPace } from './pace.ts'
import { clearOf, markSteps, takenBy, tracksOf } from './building-yield.ts'
import { mappedBlocks, type Block, type Blocks, type Parcel } from './city-blocks.ts'
import { blockCode, pierCode, boxMaterial, contactMaterial, shadowMaterial, type BoxRole } from './city-building.ts'
import { bridgeDecks, bridgeGeometry, bridgeRamps, bridgeRoads } from './city-bridge.ts'
import { quartersAt } from './city-districts-areas.ts'
import { besideOf, blocksOf, startFarBake } from './city-far.ts'
import { areaGeometry, boxGeometry, deckGeometry, facingBoxGeometry, hullGeometry, quadGeometry, rampedDecks, resample, ribbonGeometry, seaPixels, type Deck, type Flat, type Point, type Rgb, type Ribbon } from './city-geometry.ts'
import { bridgeShadeMaterial, groundDepthMaterial, parcelCode, roadMaterial, shadeLayMaterial } from './city-ground.ts'
import { trackLooksOf } from './power-supply.ts'
import { METRO_LOW_M, metroRoom } from './main-rail-metro.ts'
import { createNearRail, metroBeside, metroCover, type NearRail } from './main-rail-near.ts'
import { trackHeights, type Roof, type TrackHeights } from './city-heights.ts'
import { buildLandmarks, type LandmarkPlace } from './city-landmarks.ts'
import { Pen } from './city-landmarks-pen.ts'
import { createCityUniforms, PALETTE, rgb, SLOT_POINTS, solidMaterial, type CityUniforms } from './city-material.ts'
import { applyDaylight } from './green-daylight.ts'
import { edgeMaterial, edgeRibbons, groundMaterial, parcelMaterial, plotMaterial, SHORE_LINE, shoreMaterial, type Plot } from './green-ground.ts'
import type { Pause } from './green-bake.ts'
import { createGreen } from './green-layer.ts'
import { createTrails } from './green-yards.ts'
import { skyMaterial } from './green-sky.ts'
import { spotOn } from './street-net.ts'
import { FOOT } from './green-real.ts'
import { createGreenery, createRealMap, type Greenery } from './greenery.ts'
import { drawBridges, drawCables } from './city-sights-bridges.ts'
import { isUnderSpan, lakeAreas, lakeSurfaces, riverShores, sightCores, sightFeet, sightGrounds, toBridgeM, treelessAreas } from './city-sights-data.ts'
import { createSightLayer, shadowAreas, type SightLayer } from './sight-layer.ts'
import { sightMaterial } from './sight-skin.ts'
import { createHerd, cropped, type Cropped, type Herd, type Look, type Lot, type Shrunk, type Sight } from './city-sight.ts'
import { drawSights } from './city-sights.ts'
import { sortSlot } from './city-slot.ts'
import { createStreetPlan } from './city-street-plan.ts'
import { oversOf } from './street-over.ts'
import { bridgeTraffic, deckStreets, isDriven, mooredBarges, roadTraffic } from './city-street-traffic.ts'
import { createStreets, type StreetLayer } from './city-streets.ts'
import { standFar } from './street-piers.ts'
import { ownBridges } from './bridge-style.ts'
import { drawSpanCables, drawSpans } from './span-bridges.ts'
import { BUILT, HERE } from './city-style.ts'
import { cutRibbons, cutRuns, holeGeometry, keepsCutsOpen, trenchGeometry } from './city-cut.ts'
import { holeMaterial, trenchMaterial } from './city-cut-paint.ts'
import { coverShare } from './cover-fit.ts'
import { awayFromDecks, createLineMap, deckBodies, deckMaterial, deckPiers, type DeckLine } from './street-deck.ts'
import { plantTrees } from './city-trees.ts'
import { createTrackRoom, lowTracks } from './street-clear.ts'
import { bridgeRuns, bridgeShades, coarse, HIGH_DECKS, levelled, metroDecks, metroRamps, openTracks, piersAlong, simplified, thinned, verges, wetSpots, withLanes } from './city-viaducts.ts'

// 城市静态部分的总装：地面、水、绿地、道路、楼、树和地标。路面高度为 0，坐标 x 东、z 南。
// 搭建分成很多小步，由调用方每帧给几毫秒，正在开的车不会顿住。

export interface CityData { readonly network: MetroNetwork; readonly city: ShanghaiCity; readonly corridor: ShanghaiCorridor; /** 沿线真实街道。没读到就全用示意 */ readonly streets?: StreetTiles | null; /** 全网高架路的桥面。没读到就照城市资料里的走向按三车道画 */ readonly decks?: readonly (readonly RoadDeckPoint[])[] | null; /** 哪几根桥墩让开街道和国铁。没读到就照等距立 */ readonly piers?: PierPlan | null; /** 站台多长、桥下哪里有路，铺坡用。上海没有，照原来的画法 */ readonly rise?: TrackRise }
export interface Spot3 extends Flat { readonly y: number }
export interface CityView {
  /** 看哪里、镜头在哪里，城市坐标 */
  readonly focus: Spot3; readonly eye: Spot3
  readonly distanceM: number
  /** 一弧度多少像素 */
  readonly pxPerRad: number
  /** 游戏时间，街上的车跟着它走。不给就停着 */
  readonly timeS?: number
  /** 坐在地下的驾驶室里：地面上的街看不见，不画 */
  readonly isBuried?: boolean
  /** 镜头看得见的范围，外面的不画。不给就全画 */
  readonly sight?: Sight
  /** 没人在看的时候给：摆街道、楼和草木每样最多用这么多毫秒，不必分成几十帧 */
  readonly workMs?: number
}
/** 剖口上的一道横线，半宽 0 是不挖。由 exterior-path.ts 的 slotAlong 按埋深算 */
export interface SlotPoint extends Flat { readonly halfM: number; readonly railM?: number; readonly heading: number; readonly tracks?: readonly number[]; /** 本来就敞着的路堑，不是揭开来看的 */ readonly isCut?: boolean; /** 见 exterior-path.ts 的 SlotSpot */ readonly wideM?: number }
export interface City {
  readonly group: Group
  /** 车外近景用同一套光和雾 */
  readonly uniforms: CityUniforms
  readonly places: readonly LandmarkPlace[]
  /** 5 号线过江的闵浦二桥 */
  readonly bridge: RiverBridge
  /** 轨道画在多高。搭好之前为 null */
  readonly heights: TrackHeights | null
  /** 露天路堑列车不在也敞着的城。镜头不揭剖面时，列车附近本来就敞着的那一段仍要告诉地面 */
  readonly keepsCutsOpen: boolean
  /** 接着搭，最多用这么多毫秒；0 就只做一步。搭完返回 true */
  build(budgetMs: number): boolean
  /** 0 至 1 */
  readonly progress: number
  update(view: CityView): void
  /** 和 update 做的一样，分成几步。跳到别处之前先一帧做一步，到了那一帧就没有多少要做 */
  prepare(view: CityView): Generator<void>
  /** 镜头还远的时候，先把 focus 一带近处的楼和树备好，一次做一点，好了返回 true。拉近时就不必在一帧里全做 */
  foresee(focus: Flat, budgetMs: number): boolean
  /** 读到的真实街道、楼和草木都摆上了，画面不会再自己变。没有街道资料、在洞里或者离得太远看不见时也是 true */
  readonly isSettled: boolean
  /** 沿轨道揭开地面。open 是 0 至 1，0 合上 */
  setSlot(points: readonly SlotPoint[], open: number): void
  slot(): { readonly x: number; readonly z: number; readonly halfM: number }[]
  /** 列车前、中、后三点以上的高架路面剖开，从 aboveM 高算起，open 是 0 至 1，awayM 是镜头离车多远。null 是照常画 */
  setCover(points: readonly [Flat, Flat, Flat] | null, aboveM?: number, open?: number, awayM?: number): void
  /** 细楼现在以哪里为中心，没有为 null */
  detailAt(): Flat | null
  /** 沿途街景。搭好之前为 null */
  streets(): StreetLayer | null
  /** 真实街道已经摆上了几格 */
  realTiles(): number
  /** 是哪几格，空格隔开。画面照它在画布上留个记号，浏览器用例拿去和目录对 */
  readonly tilesUsed: string
  /** 细楼，给测试和核对用 */
  readonly buildings: Pick<BuildingHerd, 'count' | 'partScale' | 'meshes'>
  /** 镜头正对的地方旁边画着国铁股道没有，有没有地图没写接触网的。没有画就是 null */
  mainRailNote(): 'written' | 'unwritten' | null
  /** 树、地块和小件。搭好之前为 null */
  greens(): Greenery | null
  dispose(): void
}

type Role = BoxRole | 'near' | 'mapped' | 'tree'
/** 岸线资料往北只到这里附近，再远的照最后一行延伸，不露出一条直边 */
const EXTENT = { westM: -70_000, eastM: 110_000, northM: -43_700, southM: 90_000 } as const
const GROUND_HALF_M = 260_000, GROUND_CELL_M = 10_000
const SEA_PX = 2048
/** 细楼画到这么远，重排的距离要小于两者之差 */
const DETAIL = { reachM: 2000, builtM: 2450, moveM: 400, fromM: 3200, goneM: 7000 } as const
/** 远处的楼按这么大一片一组，全化进天色的整组不画 */
const CHUNK_M = 12_000
/** builtM 要盖住 city-building.ts 里树长出来的范围：细楼的一半 */
const TREE = { chunkM: 2100, least: 300, seenM: 1100, builtM: 1500 } as const
/** 桥墩一组多大、镜头多近才画 */
const PIER = { chunkM: 5000, seenM: 3600, fromM: 6000 } as const
/** 照自己资料立的柱子又细又密，分得碎一些，远了就不画 */
const THIN_PIER = { chunkM: 800, seenM: 1500 } as const
/** 大桥上的车自己编号，不占街道和道路的 */
const BRIDGE_CARS_ID = 90_000, DECK_CARS_ID = 91_000
/** 比这还远，远处的楼已经全化成底色，不必再画 */
const MASS_GONE_M = 60_000
/** 搭建时备细楼，一步最多用多少毫秒 */
const WARM_MS = 6
/** 开着车时备真楼，一帧最多用多少毫秒 */
const REAL_MS = 1.5, /** 一格真楼最迟多久摆上，见 pace.ts */ REAL_DUE_MS = 1000
/** 真实街道：离目标这么近的先读好；目标挪这么远再问一次 */
const STREETS = { wantM: 1400, moveM: 60, /** 真楼画到这么远，再远换回示意的 */ realM: 1400 } as const
/** 高到这里的地标周围当作高楼区 */
const SKYLINE_M = 300
/** 列车上方的高架路面往两边揭这么宽：斜着看下去，整幅路面都要让开 */
const COVER_M = 34
/** 地标剖开多少：车两边至少留这么宽；镜头那一侧剖到镜头背后，镜头偏出去算到 eyeM 为止。从比车顶净空低这么多的地方剖起，正好在站台面以上。镜头退到这么远，屋顶合拢 */
const SECTION = { sideM: 14, eyeK: 1.3, eyeM: 45, downM: 3.2, fromM: 150, goneM: 420 } as const
/** 剖面往两边各多宽。lateralM 是镜头偏在列车哪一侧多远 */
const sectionWidths = (lateralM: number, distanceM: number): readonly [number, number] => {
  const k = 1 - smooth(SECTION.fromM, SECTION.goneM, distanceM), side = (m: number) => k * (SECTION.sideM + SECTION.eyeK * Math.max(0, Math.min(SECTION.eyeM, m)))
  return [side(lateralM), side(-lateralM)]
}
/** 揭桥面的三点和镜头定下以后，照着算地标剖到哪里 */
export function openSection({ cover: { value: [head, middle] }, coverM: { value: cover }, eyeAt: { value: eye }, sightM }: CityUniforms, distanceM: number, open: number): void {
  if (!head || !middle || cover.y === 0) { sightM.value.set(0, 0, 0); return }
  const dx = middle.x - head.x, dz = middle.y - head.y, [left, right] = sectionWidths((dx * (eye.z - middle.y) - dz * (eye.x - middle.x)) / Math.max(1, Math.hypot(dx, dz)), distanceM)
  sightM.value.set(cover.x - SECTION.downM, left * open, right * open)
}
/** 晴天的天色 */
const DAY = { horizon: rgb(PALETTE.horizon), zenith: rgb(PALETTE.sky) }
const DECK_M = 9, DECK = { halfM: 6.5, lanes: 3 } as const
/** 快速路一幅的半宽。资料里每条线是单向一幅 */
const CARRIAGE_M = 6.5
/** 国铁股道画到镜头多远。再远一股道不到一个像素 */
const RAIL_SEEN_M = 2600
/** 镜头比这远，桥面只剩一两个像素，换成贴地的一条线 */
const DECK_SEEN_M = 9000
/** 路堑只剩两三个像素宽，槽壁和轨道认不出来，只留那条深色带 */
const CUT_SEEN_M = 1800
/** 镜头升到这么高，地标的细处都不到一个像素，换成省的一份 */
const HIGH_SIGHT_M = 3000
const ORDER = { sky: -100, hole: -95, ground: -90, parcel: -86, area: -80, edge: -79.5, water: -79.4, street: -78, road: -77, shade: -72, shadow: -70, contact: -69, groundDepth: -60, raised: 1 } as const

/** 什么也看不见的范围：坐在隧道里时用 */
/** 树不进这几样 */
const WET: ReadonlySet<Cover> = new Set(['sea', 'landmark', 'water'])
const NOWHERE: Sight = { exact: [[0, 0, 0, -1]], ample: [[0, 0, 0, -1]] }


export function createCity({ network, city, corridor: mapped, streets: tiles = null, decks = null, piers: pierPlan = null, rise }: CityData): City {
  // 新地标占的地方当作水面登记进遮罩：楼、树和街道本来就不往水里放。画的时候只画真的湖
  const corridor: ShanghaiCorridor = { ...mapped, water: [...mapped.water, ...sightGrounds()] }
  const hasOpenCuts = rise !== undefined && keepsCutsOpen(), group = new Group(), uniforms = createCityUniforms(), owned: { dispose(): void }[] = []
  group.visible = false
  const own = <T extends { dispose(): void }>(item: T): T => { owned.push(item); return item }
  const box = own(boxGeometry()), facing = own(facingBoxGeometry()), hull = own(hullGeometry()), quad = own(quadGeometry())
  /** 桥墩画本体和墙脚的暗部。远处的楼画本体和压平的影子，小得只剩一种颜色时只画轮廓 */
  const pierLooks: Look[] = [{ base: box, material: own(boxMaterial(uniforms, 'pier')), order: 0 }, { base: quad, material: own(contactMaterial(uniforms, 'pier')), order: ORDER.contact }]
  const farBody = own(boxMaterial(uniforms, 'far')), farLooks: Look[] = [{ base: facing, material: farBody, order: 0 }, { base: facing, material: own(shadowMaterial(uniforms, 'far')), order: ORDER.shadow }]
  function add(geometry: BufferGeometry, material: Material, order = 0): Mesh {
    const mesh = new Mesh(own(geometry), material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    return mesh
  }
  const herdOf = (looks: readonly Look[], tiny: readonly Look[] = []): Herd => {
    const herd = createHerd(looks, uniforms.sun?.value as Vector3, tiny) // createCityUniforms 里总有
    for (const mesh of herd.meshes) { own(mesh.geometry); group.add(mesh) }
    return herd
  }
  /** 每类只有一群，分批加进来，一次画完 */
  const herds = { far: herdOf(farLooks, [{ base: hull, material: farBody, order: 0 }]), pier: herdOf(pierLooks) }
  /** 细楼：示意的、有资料的都归它画 */
  const buildings = own(createBuildings(uniforms, uniforms.sun?.value as Vector3, ORDER))
  for (const mesh of buildings.meshes) group.add(mesh)
  /** 树、灌木和小件，近看远看都归它。地面也用它的细纹理和「哪里有真实水面」那张小图 */
  const green = own(createGreen(uniforms, uniforms.sun?.value as Vector3, quad)), real = createRealMap(), earth: CityUniforms = { ...uniforms, ...green.uniforms, realMap: { value: real.texture }, toneMap: { value: real.tone } }
  for (const mesh of green.meshes) group.add(mesh)
  /** 整张的大网格，只画看得见的部分 */
  const sheets: Cropped[] = []
  const addSheet = (geometry: BufferGeometry, material: Material, order = 0): Mesh => { const mesh = add(geometry, material, order); sheets.push(cropped(mesh)); return mesh }

  /** 水、湿地和树林里的示意楼一开始就不要。只让位不够：真楼画不到的远处，让开的示意楼会换回来 */
  const isBuiltUp = ({ x, z }: Flat): boolean => !tiles?.isBare(x, z)
  function addMany(blocks: readonly Block[], role: Role): Lot {
    if (role === 'mapped') return buildings.add(blocks, true)
    if (role === 'near') return buildings.add(blocks.filter(isBuiltUp))
    if (role === 'tree') return green.plant(blocks)
    const at = new Float32Array(blocks.length * 4), size = new Float32Array(blocks.length * 4)
    blocks.forEach(({ x, z, eastWestM, northSouthM, heightM, baseM, deckM, asideM = 0, turnRad, tone, kind }, i) => {
      at.set([x, z, baseM, turnRad], i * 4)
      // 桥墩不分种类：记桥面多高，往上取，免得桥面揭了墩还在；小数照旧是色调
      size.set([eastWestM, heightM, northSouthM, role === 'pier' ? pierCode(deckM ?? baseM + heightM, asideM, tone) : blockCode(kind, tone)], i * 4)
    })
    return herds[role].add(at, size)
  }
  const dropMany = (lot: Lot, role: Role): void => { (role === 'near' || role === 'mapped' ? buildings : role === 'tree' ? green : herds[role]).drop(lot) }
  /** 按大格子分组再加，离得远的整组不画。不到 least 份的并进旁边够多的一格：几十棵树不值得单独画两遍 */
  function addChunks(list: readonly Block[], role: Role, chunkM: number, least = 0): Lot[] {
    const chunks = new Map<string, Block[]>()
    for (const block of list) {
      const key = `${Math.floor(block.x / chunkM)},${Math.floor(block.z / chunkM)}`, chunk = chunks.get(key)
      if (chunk) chunk.push(block)
      else chunks.set(key, [block])
    }
    for (const [key, chunk] of [...chunks].filter(([, own]) => own.length < least)) {
      const [col = 0, row = 0] = key.split(',').map(Number), beside = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx = 0, dz = 0]) => chunks.get(`${col + dx},${row + dz}`)).find((own) => own && own.length >= least)
      if (!beside) continue
      for (const block of chunk) beside.push(block)
      chunks.delete(key)
    }
    return [...chunks.values()].map((chunk) => addMany(chunk, role))
  }
  let parcelHerd: Herd | null = null
  function addParcels(parcels: readonly Parcel[]): void {
    const at = new Float32Array(parcels.flatMap(({ x, z, turnRad }) => [x, z, 0, turnRad])), size = new Float32Array(parcels.flatMap(({ eastWestM, northSouthM, use, tone }) => [eastWestM, 1, northSouthM, parcelCode(use, tone)]))
    parcelHerd = herdOf([{ base: quad, material: own(parcelMaterial(earth)), order: ORDER.parcel }])
    parcelHerd.add(at, size)
  }

  const bridge = riverBridgeOf(createShanghaiRoutes(network)), bridgeDetail: Mesh[] = [], cableMeshes: Mesh[] = []
  let sights: SightLayer | null = null, shownFromM = 0, sectionOpen = 0
  const { geometry: landmarkGeometry, places, pen: landmarkPen } = buildLandmarks(city.landmarks, (pen) => { drawSpans(pen); return [...drawSights(pen), ...drawBridges(pen)] })
  /** 轨道桥的桥面和桥下的影子，头一档是平常看的，往后越来越简 */
  const deckLevels: { readonly fromM: number; readonly meshes: readonly Mesh[] }[] = []
  let makeHighDeck: ((level: typeof HIGH_DECKS[number]) => Mesh[]) | null = null
  const trees: Lot[] = [], pierBlocks: Block[] = [], vergeLines: Ribbon[] = [], railLines: (readonly Point[])[] = [], piers: Lot[] = [], masses: Lot[] = [], raisedMeshes: Mesh[] = [], nearDecks: Mesh[] = [], farDecks: Mesh[] = [], cutMeshes: Mesh[] = [], nearSights: Mesh[] = [], highSights: Mesh[] = []
  const stationNames = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const stops = network.routes.flatMap(({ stops: list, tracks }) => stopSpots(network, tracks, list.map(({ m }) => m)).map((spot, i) => ({ ...spot, name: stationNames.get(list[i]?.station ?? '') ?? '' })))
  const overs = oversOf(rise?.overs)
  /** 高架路编号从这里起，种子不和街道的重 */
  const decksOf = (lines: readonly (readonly RoadDeckPoint[])[]) => (deckLines = deckStreets(lines, DECK_CARS_ID))
  /** 会挡住列车的桥，公路和轨道都算 */
  let overhead: ReturnType<typeof createLineMap> | null = null
  let deckLines: readonly DeckLine[] = [], blocks: Blocks | null = null, heights: TrackHeights | null = null
  /** 现在摆着的细楼和它们院子里的树，各记自己的中心 */
  interface Placed { readonly at: Flat; readonly role: Role; readonly lot: Lot }
  let detail: Placed | null = null, garden: Placed | null = null, streets3d: StreetLayer | null = null, greenery: Greenery | null = null, streetView: StreetLayer | null = null, nearRail: NearRail | null = null
  /** 真的街道画全了的地方，示意的树、地块都让开 */
  const isSketch = ({ x, z }: Flat): boolean => !(tiles?.covers(x, z) ?? false)

  function* steps(): Generator<Pause | void> {
    buildings.paintSigns()
    yield
    const sky = add(new IcosahedronGeometry(1, 2), own(skyMaterial(earth)), ORDER.sky)
    sky.frustumCulled = false
    // 楼影记好以后一次压暗
    add(quad.clone(), own(shadeLayMaterial(uniforms)), ORDER.shadow + 0.2).frustumCulled = false
    const coast = createSeaMask(), { width, height, data } = seaPixels(coast, EXTENT, SEA_PX)
    yield
    const sea = own(new DataTexture(data, width, height, RedFormat))
    sea.minFilter = sea.magFilter = LinearFilter
    sea.needsUpdate = true
    // 只用两个大三角形，显卡算出来的深度在近处能差几分米，低路基上的轨枕会被地面盖住。城区切成一格一格
    const edges = [-GROUND_HALF_M, ...Array.from({ length: 13 }, (_, i) => (i - 6) * GROUND_CELL_M), GROUND_HALF_M], cells = edges.slice(1).map((to, i) => [edges[i] ?? to, to] as const)
    const plane = areaGeometry(cells.flatMap(([west, east]) => cells.map(([north, south]) => ({ outer: [{ x: west, z: north }, { x: east, z: north }, { x: east, z: south }, { x: west, z: south }], color: [1, 1, 1] as const }))))
    add(plane, own(groundMaterial(earth, sea, new Vector4(EXTENT.westM, EXTENT.northM, EXTENT.eastM - EXTENT.westM, EXTENT.southM - EXTENT.northM))), ORDER.ground)
    add(plane, own(groundDepthMaterial(uniforms)), ORDER.groundDepth)
    yield
    const foot = (skin: 'lawn' | 'apron', moreM: number): Plot[] => (isShanghai() ? [] : sightFeet(moreM).map((ring) => ({ kind: 'grass', skin, ring })))
    const plots: Plot[] = [
      ...foot('lawn', FOOT.sightM + FOOT.greenM), ...foot('apron', FOOT.sightM),
      ...[...city.parks, ...corridor.parks].map(({ points, holes = [] }): Plot => ({ kind: 'park', ring: pathPoints(points), holes: holes.map(pathPoints) })),
      ...mapped.water.map(({ points }): Plot => ({ kind: 'water', ring: pathPoints(points) })),
      ...lakeSurfaces(rgb(PALETTE.river)).map(({ outer, holes }): Plot => ({ kind: 'water', ring: outer, holes })),
    ]
    // 江面画到入海口为止，伸进海里的一截去掉
    const rivers = city.rivers.map(({ id, points, widthM }) => ({ id, points: resample(pathPoints(points), 120, between).filter((p) => !coast.isSea(p.x, p.z)), halfM: (widthM.value ?? 40) / 2 }))
    yield
    const streets = corridor.roads.filter(({ structure }) => structure !== 'underground'), roads = city.expressways.filter(({ structure }) => structure !== 'underground')
    // 全城的街道和远处的楼交给后台线程，主线程接着搭别的
    const order = {
      network, city, corridor, stops, quarters: quartersAt(stops), facts: cityNow(), guides: [...rivers, ...roads.map(({ points }) => ({ points: pathPoints(points) }))].map(({ points }) => points),
      cores: city.landmarks.flatMap(({ at, heightM }) => (at && (heightM.value ?? 0) >= SKYLINE_M ? [{ x: at[0] / 100, z: -at[1] / 100 }] : [])).concat(sightCores(SKYLINE_M)),
    }, baking = own(startFarBake(order))
    addSheet(ribbonGeometry(streets.map(({ points, roadClass }): Ribbon => ({ points: pathPoints(points), halfM: streetHalfM(roadClass) * 0.8, color: rgb(PALETTE.street) }))), own(roadMaterial(uniforms, { leastPx: 0.8 })), ORDER.street)
    const lineOf = (isRaised: boolean) => ribbonGeometry(roads.filter(({ structure }) => (structure === 'elevated') === isRaised).map(({ points }): Ribbon => ({ points: pathPoints(points), halfM: CARRIAGE_M, color: rgb(PALETTE.road) }))), paving = own(roadMaterial(uniforms, { leastPx: 1.1 }))
    addSheet(lineOf(false), paving, ORDER.road)
    farDecks.push(addSheet(lineOf(true), paving, ORDER.road))
    yield
    const skins = own(sightMaterial(uniforms))
    nearSights.push(addSheet(landmarkGeometry, skins)); highSights.push(addSheet(landmarkPen.buildHigh(landmarkGeometry), skins))
    yield
    // 地标的影子要写深度，排在所有贴地的层（最后是路灯的光斑 -68）之后，地面补深度之前
    sights = own(createSightLayer(uniforms, places, shadowAreas(landmarkPen, 0, uniforms.sun?.value as Vector3), { paving: ORDER.street - 0.5, shadow: ORDER.contact + 1.5 })) // createCityUniforms 里总有 sun
    group.add(...sights.objects)
    yield
    heights = yield* trackHeights(network, rise)
    yield
    if (rise && hasOpenCuts) {
      digCuts(heights, rise)
      yield
    }
    yield* raiseBridges(decksOf([...decks ?? rampedDecks(roads.filter(({ structure }) => structure === 'elevated').map(({ points }) => pathPoints(points)), DECK_M).map((line) => line.map((p) => ({ ...p, ...DECK }))), ...overs.map(({ points }) => points)]), levelled(openTracks(network, heights, undefined, (line) => trackLooksOf(line).gaugeM)), own(solidMaterial(uniforms, true)))
    addSheet(ribbonGeometry(edgeRibbons({ verges: vergeLines, rivers })), own(edgeMaterial(earth)), ORDER.edge)
    // 上海的江河资料只有中线：窄的一条（苏州河）远看也描，黄浦江本来就够宽
    const shores = [...riverShores(), ...rivers.filter(({ halfM }) => halfM * 2 < SHORE_LINE.fullM * 3).map(({ points }) => points)]
    if (shores.length > 0) farDecks.push(addSheet(ribbonGeometry(shores.map((points): Ribbon => ({ points, halfM: 0, color: [1, 1, 1] }))), own(shoreMaterial(earth)), ORDER.water + 0.05))
    yield
    const mask = createCityMask(city, corridor, network)
    const onTrack = yield* tracksOf(network, heights)
    isClear = clearOf(mask, onTrack)
    yield
    const surveyed = mappedBlocks(corridor, mask, streets.map(({ points }) => pathPoints(points)))
    masses.push(addMany(surveyed, 'mapped'))
    while (!buildings.warm(WARM_MS)) yield
    // 沿途街道先定下来，示意街区和它们院子里的树给街道让地方
    const plan = yield* createStreetPlan({ network, city, corridor }, yield* baking.streets()), beside = besideOf(mask, plan)
    const huangpu = rivers.find(({ id }) => id === 'huangpu'), crossings = createCityMask({ ...city, rivers: [], parks: [] }, { ...corridor, parks: [], water: [] }, network)
    const traffic = roadTraffic([], roads.filter(({ structure }) => structure !== 'elevated').map(({ points }) => pathPoints(points)), corridor, Math.max(...plan.streets.map(({ id }) => id)) + 1)
    const rails = heights ? lowTracks(network, heights) : [], railRoom = createTrackRoom(rails)
    // 画在街区上面的水，见上面的 plots
    const lakes = createCityMask({ ...city, coast: [], rivers: [], expressways: [], parks: [], landmarks: [] }, { ...corridor, roads: [], parks: [], water: [...mapped.water, ...lakeAreas()] }, { tracks: [] }), isInLake = (x: number, z: number): boolean => lakes.coverAt(x, z) === 'water'
    streets3d = createStreets({
      // 示意街道的行道树跟着街道走，真实车道不赶它
      plan, uniforms, tiles, isInLake, addBlocks: (list, role) => (role === 'tree' ? green.plant(list, true) : addMany(list, role)), dropBlocks: dropMany, barges: huangpu ? mooredBarges(huangpu, mask, crossings) : [],
      roads: [...bridgeTraffic(bridge.roads, BRIDGE_CARS_ID), ...traffic, ...deckLines.filter(isDriven)], decks: deckLines, rails, ...laidRoofs(network, heights ? rise : undefined), overs,
    })
    group.add(streets3d.group)
    yield
    if (tiles && heights) { const open = openTracks(network, heights); nearRail = createNearRail({ tiles, uniforms, coverAt: metroCover(open), besideAt: metroBeside(open), metro: metroRoom(openTracks(network, heights, METRO_LOW_M, undefined, !BUILT)), isShown: isClear }); group.add(nearRail.mesh) }
    yield
    trees.push(...addChunks((yield* plantTrees({ city, corridor, rivers, mask, real: surveyed })).filter(isSketch), 'tree', TREE.chunkM, TREE.least))
    yield
    blocks = blocksOf(order, beside)
    // 目录里写着画全了的片区，先让出来，不等格子读到
    if (tiles) buildings.yieldTo(takenBy(tiles, []), [-Infinity, -Infinity, Infinity, Infinity])
    // 后台算的不占步数，进度照算
    const doneAfter = done + blocks.rowCount, { far, parcels } = yield* baking.rows(blocks)
    done = Math.max(done, doneAfter)
    addParcels(parcels.filter(isSketch))
    const { nearCells } = blocks, solidOnly = createCityMask({ ...city, rivers: [], parks: [], expressways: roads }, { ...corridor, roads: [], parks: [], water: treelessAreas() }, network), barred: readonly Cover[] = ['sea', 'river', 'water', 'landmark', 'road']
    // 上海的树照画出来的桥边、站台和站房让，别的城照旧按遮罩整条让
    const deckAwayM = awayFromDecks(deckLines), spareM = (x: number, z: number, mostM: number): number => (railRoom.touches({ x, z }, 0.5) || WET.has(solidOnly.coverAt(x, z, 4.5)) ? 0 : Math.min(onTrack.awayM(x, z, mostM), deckAwayM({ x, z }, mostM)))
    const offTrack = createCityMask(city, corridor, { tracks: [] })
    greenery = createGreenery({
      green, tiles, mask: { ...solidOnly, isInLake, ...(isShanghai() && { spareM, isInBore: onTrack.isInBore }), isOnRail: (x, z, marginM) => (railRoom.walk ?? railRoom).touches({ x, z }, marginM), coverAt: (x, z, marginM = 0) => (railRoom.touches({ x, z }, marginM) || overs.some(({ lift }) => lift({ x, z }) > 0.5) ? 'track' : solidOnly.coverAt(x, z, marginM)) }, cellsNear: nearCells, trails: createTrails({ rivers, bridges: railLines, piers: HERE?.bridges ? [] : pierBlocks }), fixed: plots, material: own(plotMaterial(earth)), orders: [ORDER.area, ORDER.water],
      isOpen: (x, z, reachM) => beside.coverAt(x, z, reachM) === 'open',
      // 江边和桥下本来就挨着江、挨着轨道，只让开街面和水
      isBeside: (x, z) => !barred.includes(offTrack.coverAt(x, z, 0)) && !plan.touches(x, z, 0.3),
    }, real)
    group.add(...greenery.sheets)
    // 街景铺好了，指路上和草木都摆好了；只等路的话，截图里会少几样小件
    const paved = streets3d, planted = greenery
    streetView = Object.create(paved, { isSettled: { get: () => paved.isSettled && planted.isAtRest } }) as StreetLayer // 其余照原样转给街道层
    yield
    masses.push(...addChunks(far.filter(isBuiltUp), 'far', CHUNK_M))
    yield
    // 树的贴图在后台算着，放在最后取，多半已经好了
    yield* green.build()
  }
  const between = (a: Flat, b: Flat, t: number): Flat => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })

  /** 常开的露天路堑：洞、槽和远处的一条深色带 */
  function digCuts(at: TrackHeights, by: TrackRise): void {
    const runs = cutRuns(network, at, by)
    if (runs.length === 0) return
    cutMeshes.push(addSheet(holeGeometry(runs), own(holeMaterial(uniforms)), ORDER.hole), addSheet(trenchGeometry(runs), own(trenchMaterial(uniforms))))
    addSheet(ribbonGeometry(cutRibbons(runs, rgb(PALETTE.cut))), own(roadMaterial(uniforms, { leastPx: 1.4 })), ORDER.road + 0.9)
  }

  /** 高架路和轨道桥：桥面、路面、墩子、地上的影子和绿化带 */
  function* raiseBridges(raised: readonly DeckLine[], tracks: ReturnType<typeof openTracks>, solid: Material): Generator<void> {
    const color: Rgb = rgb(PALETTE.deck), railBridges = bridgeRuns(tracks), sun = uniforms.sun?.value as Vector3 // createCityUniforms 里总有
    const ramps = bridgeRamps(bridge), { frame, detail } = bridgeGeometry(bridge), steel = own(solidMaterial(uniforms))
    const thin = (lines: readonly (readonly Point[])[]) => lines.map((line) => thinned(line))
    // 引道先只给上海画：没有自己楼房样子的城就是上海，别的城照旧
    const ownRails = yield* ownBridges(tracks, thinned, HERE?.bridges && heights ? openTracks(network, heights, METRO_LOW_M) : []), rails = ownRails?.decks ?? [...metroDecks(thin(railBridges), color), ...(BUILT ? [] : metroRamps(tracks, color, wetSpots(network, rise?.waters ?? [])))], allDecks = [...rails, ...ramps.decks]
    yield // 桥面是最重的一样，自己占一步
    const deckSheet = (list: readonly Deck[], isFromAbove = false): Mesh => addSheet(withLanes(deckGeometry(list, isFromAbove), list, rails.length), solid)
    const deck = deckSheet(allDecks)
    yield
    nearDecks.push(addSheet(deckBodies(raised), own(deckMaterial(uniforms))))
    addSheet(ribbonGeometry(bridgeRoads(bridge, rgb(PALETTE.road))), own(roadMaterial(uniforms, { leastPx: 0, isRaised: true })), ORDER.raised)
    // 主桥不揭开：列车从侧面就看得见
    raisedMeshes.push(add(deckGeometry(bridgeDecks(bridge)), steel), addSheet(ownRails?.trusses ?? frame, steel))
    const cables = new Pen()
    drawCables(cables)
    drawSpanCables(cables)
    bridgeDetail.push(addSheet(detail, steel))
    cableMeshes.push(addSheet(cables.build(), steel))
    yield
    // 桥下种树是上海的做法，别的城底下就是街
    vergeLines.push(...verges(thin(tracks)).filter(({ color: [, under] }) => !ownRails || under === 0))
    if (!ownRails) railLines.push(...railBridges)
    overhead = createLineMap<Point>([...deckLines.map(({ points }) => points), ...railBridges])
    // 过江大桥几条桥面并排又高，各投一片影子会叠成一大块黑，只留股道的
    const shades = [...raised.filter(({ points }) => !points.some(isHeld)).flatMap(({ points }) => bridgeShades(thin(bridgeRuns([points])), points[0]?.halfM ?? DECK.halfM, sun)), ...bridgeShades(thin(railBridges), 4, sun)], dark = own(bridgeShadeMaterial(uniforms))
    const shadeSheet = (list: readonly Ribbon[]): Mesh => addSheet(ribbonGeometry(list), dark, ORDER.shade)
    deckLevels.push({ fromM: 0, meshes: [deck, shadeSheet(shades)] })
    // 高处用的几档到镜头真升上去才搭，进场不等它
    makeHighDeck = (level) => [deckSheet(coarse(allDecks, level), true), shadeSheet(shades.map((shade) => ({ ...shade, points: simplified(shade.points.map(({ x, z }) => ({ x, y: 0, z })), level.offM) })))]
    yield
    pierBlocks.push(...ownRails?.piers ?? standFar(piersAlong(railBridges, { topM: 2, wideM: 2.4, thickM: 1.8, isEach: pierPlan?.isEach ?? false }), pierPlan).filter((pier) => !bridge.carries(pier)), ...piersAlong(bridgeRuns(ramps.piersOn), { topM: 1.2, wideM: 3.4, thickM: 1.6 }), ...(yield* deckPiers(raised, tracks, stops, pierPlan?.road)).filter((pier) => !isUnderSpan(pier) && !isHeld(pier) && !isGap(pier)))
    piers.push(...addChunks(pierBlocks, 'pier', (HERE?.bridges ? THIN_PIER : PIER).chunkM))
    yield
  }
  /** 海陆只看岸线，不必等整张遮罩 */
  const createSeaMask = () => createCityMask({ ...city, rivers: [], expressways: [], parks: [], landmarks: [] }, { ...corridor, roads: [], parks: [], water: [] }, { tracks: [] })

  const work = steps()
  let done = 0, isBuilt = false, isDisposed = false, wantedAt: Flat | null = null
  const STEPS = 1480

  /** 换掉旧的一批；还在原处附近就留着 */
  function replace(old: Placed | null, focus: Flat, list: (at: Flat) => readonly Block[], role: Role): Placed | null {
    if (old && Math.max(Math.abs(focus.x - old.at.x), Math.abs(focus.z - old.at.z)) < DETAIL.moveM * 0.75) return old
    if (old) dropMany(old.lot, old.role)
    // 对齐到固定格点：从哪边走过来，同一处总是同一批
    const at = { x: Math.round(focus.x / DETAIL.moveM) * DETAIL.moveM, z: Math.round(focus.z / DETAIL.moveM) * DETAIL.moveM }
    return { at, role, lot: addMany(list(at), role) }
  }
  /** 已经读好的真实街道里的楼，按格子摆上、撤下。同一处的示意楼跟着让开 */
  const realHomes = new Map<StreetTile, Lot>()
  let tilesUsed = '', loading: StreetTile | null = null, hasMore = false, isWanting = false, isHidden = true, isClear: ReturnType<typeof clearOf> | undefined
  type Taken = ReturnType<typeof takenBy>
  let giving: { readonly by: Taken; readonly work: Generator<void> } | null = null
  const takenNow = (source: StreetTiles): Taken => takenBy(source, [...realHomes.keys()].filter((own) => own !== loading))
  function* giveWay(tile: StreetTile, by: Taken): Generator<void> { yield* markSteps(tile); yield* buildings.weigh(by, tile.box) }
  const catchUp = createCatchUp(), pace = createPace()
  let loadingMs = 0
  /** isBehind：跳过来以后还没到齐，一幅摆上一格，不分步 */
  function arrangeReal(source: StreetTiles, focus: Flat, workMs: number | undefined, isBehind: boolean): void {
    const awayM = ({ box: [west, north, east, south] }: StreetTile) => Math.hypot(Math.max(west - focus.x, focus.x - east, 0), Math.max(north - focus.z, focus.z - south, 0))
    // 近的先备
    const here = [...source.near(focus.x, focus.z, STREETS.wantM)].sort((a, b) => awayM(a) - awayM(b)), settle = (tile: StreetTile, by = takenNow(source)) => { buildings.yieldTo(by, tile.box); giving = null; tilesUsed = [...realHomes.keys()].filter((own) => own !== loading).map(({ key }) => key).join(' ') }
    for (const [tile, lot] of realHomes) if (!here.includes(tile)) { buildings.drop(lot); realHomes.delete(tile); if (loading === tile) loading = null; settle(tile) }
    // 一次备一格，分几帧做；备好了真楼才出来，示意的同一帧让开
    if (!loading) { loading = here.find((tile) => !realHomes.has(tile)) ?? null; loadingMs = performance.now() }
    hasMore = loading !== null
    if (!loading) return
    const tile = loading, lot = realHomes.get(tile) ?? buildings.addReal(tile.buildings, { isClear, facesStreet: frontsOf(tile.roads) })
    realHomes.set(tile, lot)
    const fromMs = performance.now(), mostMs = workMs ?? (isBehind ? Infinity : pace.give(REAL_MS, REAL_DUE_MS, loadingMs))
    if (!buildings.warm(mostMs, lot)) { pace.took(fromMs); return }
    // 换上的那一帧只换，哪些示意楼要让开先判好
    if (!giving) { const by = takenBy(source, [...realHomes.keys()]); giving = { by, work: giveWay(tile, by) } }
    const { by, work } = giving
    while (!work.next().done) if (!isBehind && performance.now() - fromMs > mostMs) { pace.took(fromMs); return }
    pace.took(fromMs)
    lot.isShown = true
    loading = null
    settle(tile, by)
  }
  const checked = new Set<string>()
  function restore(source: StreetTiles, { x, z }: Flat): void {
    giving = null // 又读到几格，判过的不作数
    const read = new Set(source.near(x, z, STREETS.wantM).map(({ box }) => box.join())), index = (m: number) => Math.floor(m / TILE_M)
    for (let i = index(x - STREETS.wantM); i <= index(x + STREETS.wantM); i++) for (let j = index(z - STREETS.wantM); j <= index(z + STREETS.wantM); j++) {
      const box = [i * TILE_M, j * TILE_M, (i + 1) * TILE_M, (j + 1) * TILE_M] as const, key = box.join()
      if (read.has(key) || checked.has(key)) continue
      checked.add(key)
      buildings.yieldTo(takenNow(source), box)
    }
  }
  function wantTiles(focus: Flat): void {
    if (!tiles || (wantedAt && Math.hypot(focus.x - wantedAt.x, focus.z - wantedAt.z) < STREETS.moveM)) return
    wantedAt = { x: focus.x, z: focus.z }
    isWanting = true
    const own = wantedAt
    void tiles.want(focus.x, focus.z, STREETS.wantM).finally(() => {
      if (own === wantedAt) isWanting = false
      // 读不到的格子 covers 会改口说没画全，那里的示意楼要请回来
      if (!isDisposed) restore(tiles, own)
    })
  }
  function* arrange(focus: Flat): Generator<void> {
    if (!blocks) return
    const { nearCells, nearTrees } = blocks, before = detail
    detail = replace(detail, focus, (at) => nearCells(at.x, at.z, DETAIL.builtM).flatMap((cell) => cell.blocks), 'near')
    yield
    // 楼和树错开一帧换，免得一帧里做两样
    if (detail === before || !garden) garden = replace(garden, focus, (at) => nearTrees(at.x, at.z, TREE.builtM).filter(isSketch), 'tree')
  }

  /** 一帧里要换的几样，一样一停 */
  function* parts({ focus, eye, distanceM, pxPerRad, timeS = 0, isBuried = false, sight = null, workMs }: Omit<CityView, 'sight'> & { readonly sight?: Sight | null }): Generator<void> {
    shownFromM = distanceM
    if (!isBuilt || isDisposed) return
    const nearness = 1 - smooth(DETAIL.fromM, DETAIL.goneM, distanceM), reachM = DETAIL.reachM * nearness
    isHidden = isBuried || reachM === 0
    uniforms.focusAt.value.set(focus.x, focus.y, focus.z)
    uniforms.eyeAt.value.set(eye.x, eye.y, eye.z)
    // 剖开哪一截先定好了，地标剖多宽还要看镜头在哪里，镜头定下再算一遍
    openSection(uniforms, shownFromM, sectionOpen)
    uniforms.hazeM.value.set(distanceM * 1.2 + 700, distanceM * 3.4 + 9000)
    uniforms.reachM.value = reachM
    uniforms.pxPerRad.value = pxPerRad
    applyDaylight(uniforms, DAY)
    pace.begin()
    const isBehind = catchUp.isBehind(focus, !isWanting && wantedAt !== null && Math.hypot(focus.x - wantedAt.x, focus.z - wantedAt.z) < STREETS.moveM, !isHidden && !hasMore)
    // 国铁的站台、雨棚最大，空着最显眼，先算
    if (nearRail) {
      nearRail.mesh.visible = !isBuried && distanceM < RAIL_SEEN_M
      if (nearRail.mesh.visible) nearRail.update(focus, workMs !== undefined || isBehind, pace)
      yield
    }
    if (streets3d) {
      streets3d.group.visible = !isBuried
      if (!isBuried) streets3d.update({ focus, distanceM, timeS, sight, pace, isBehind, ...(workMs !== undefined && { workMs }) })
      yield
    }
    if (reachM > 0) yield* arrange(focus)
    if (reachM > 0) wantTiles(focus)
    if (tiles && reachM > 0 && !isBuried) {
      const startMs = performance.now()
      if (workMs === undefined && pace.isFull) hasMore = true
      else do arrangeReal(tiles, focus, workMs, isBehind); while (workMs !== undefined && hasMore && performance.now() - startMs < workMs)
    }
    for (const placed of [detail, garden]) if (placed) placed.lot.isShown = reachM > 0
    for (const mesh of raisedMeshes) mesh.visible = distanceM < MASS_GONE_M
    const next = HIGH_DECKS[deckLevels.length - 1]
    if (next && makeHighDeck && eye.y >= next.fromM) deckLevels.push({ fromM: next.fromM, meshes: makeHighDeck(next) })
    const level = deckLevels.filter(({ fromM }) => eye.y >= fromM).at(-1) ?? deckLevels[0]
    for (const own of deckLevels) for (const mesh of own.meshes) mesh.visible = own === level && distanceM < MASS_GONE_M
    for (const mesh of nearDecks) mesh.visible = distanceM < DECK_SEEN_M
    for (const mesh of cutMeshes) mesh.visible = distanceM < CUT_SEEN_M
    for (const mesh of farDecks) mesh.visible = distanceM >= DECK_SEEN_M
    for (const mesh of nearSights) mesh.visible = eye.y < HIGH_SIGHT_M
    for (const mesh of highSights) mesh.visible = eye.y >= HIGH_SIGHT_M
    const show = (batches: readonly Lot[], seenM: number) => { for (const lot of batches) lot.isShown = seenM > 0 && lot.awayM(focus) < seenM }
    // 全化进天色里的不画。雾从镜头算起，离目标再加一个镜头距离
    show(masses, distanceM < MASS_GONE_M ? uniforms.hazeM.value.y + distanceM : 0)
    show(trees, TREE.seenM * nearness)
    for (const mesh of bridgeDetail) mesh.visible = distanceM < PIER.fromM
    // 细索隔几公里就不到一个像素，离桥远时不占一次绘制
    for (const mesh of cableMeshes) mesh.visible = distanceM < PIER.fromM && toBridgeM(focus) < distanceM * 1.2 + 2000
    show(piers, distanceM < PIER.fromM ? (HERE?.bridges ? THIN_PIER : PIER).seenM : 0)
    // 着色器里此消彼长，缩成零的不必交出去。范围与 city-building.ts 的 GROW 一致
    const shrunk: Partial<Record<BoxRole, Shrunk>> = reachM > 1 ? { far: { focus, withinM: reachM * 0.8 } } : {}
    for (const [role, herd] of Object.entries(herds)) herd.crop(sight, shrunk[role as BoxRole], { eye, pxPerRad })
    // 坐在隧道里看不见地面上的楼
    yield
    if (isBuried) buildings.hide()
    else buildings.crop({ focus, eye, reachM, realM: realHomes.size > 0 ? STREETS.realM * nearness : 0, sight })
    yield
    green.update({ timeS, sight, shrunk: { focus, beyondM: reachM * 0.42 } })
    greenery?.update({ focus, eye, isNear: reachM > 0 && !isBuried, sight, ...(workMs !== undefined && { workMs }) })
    yield
    parcelHerd?.crop(sight)
    for (const sheet of sheets) if (sheet.mesh.visible) sheet.crop(sight)
    sights?.update(eye, distanceM, isBuried ? NOWHERE : sight)
  }

  return {
    group, uniforms, places, bridge, buildings,
    realTiles: () => realHomes.size - (loading ? 1 : 0),
    get tilesUsed() { return tilesUsed },
    get heights() { return heights },
    keepsCutsOpen: hasOpenCuts,
    get progress() { return isBuilt ? 1 : Math.min(0.99, done / STEPS) },
    build(budgetMs) {
      if (isBuilt || isDisposed) return true
      const startMs = performance.now()
      do {
        done++
        const step = work.next()
        if (step.done) {
          isBuilt = group.visible = true
          return true
        }
        if (step.value === 'wait') return false
      } while (performance.now() - startMs < budgetMs)
      return false
    },
    streets: () => streetView,
    greens: () => greenery,
    mainRailNote: () => (nearRail?.mesh.visible ? nearRail.noteAt({ x: uniforms.focusAt.value.x, z: uniforms.focusAt.value.z }) : null),
    update(view) { for (const _ of parts(view)); },
    prepare: parts,
    get isSettled() { return !tiles || !streetView || isHidden || (streetView.isSettled && !hasMore && !isWanting && greenery?.isSettled === true) },
    foresee(focus, budgetMs) {
      if (!isBuilt || isDisposed || uniforms.reachM.value > 0) return true
      wantTiles(focus)
      const before = [detail, garden]
      for (const _ of arrange(focus));
      if (detail !== before[0] || garden !== before[1]) {
        for (const placed of [detail, garden]) if (placed) placed.lot.isShown = false
        return false
      }
      return !detail || buildings.warm(budgetMs, detail.lot, { ...focus, y: 0 })
    },
    setSlot(points, open) {
      const { slot, slotBox } = uniforms
      let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity
      slot.value.forEach((spot, i) => {
        const p = points[Math.round(i / (SLOT_POINTS - 1) * (points.length - 1))]
        const halfM = p ? p.halfM * open : 0
        spot.set(p?.x ?? 0, p?.z ?? 0, halfM, p?.heading ?? 0)
        uniforms.slotTracks.value[i]?.set(p?.tracks?.[0] ?? 0, p?.tracks?.[1] ?? 0, p?.tracks?.[2] ?? 0)
        uniforms.slotDug.value[i] = p?.isCut ? 0 : 1
        uniforms.slotRailM.value[i] = p?.railM ?? 0
        uniforms.slotWide.value[i] = p?.wideM ?? 0
        if (!p || halfM === 0) return
        west = Math.min(west, p.x); east = Math.max(east, p.x); north = Math.min(north, p.z); south = Math.max(south, p.z)
      })
      if (west > east) slotBox.value.set(1, 1, -1, -1)
      else slotBox.value.set(west - 60, north - 60, east + 60, south + 60)
      sortSlot(uniforms)
    },
    slot: () => uniforms.slot.value.map(({ x, y, z }) => ({ x, z: y, halfM: z })),
    setCover(points, aboveM = 0, open = 1, awayM = 0) {
      uniforms.coverM.value.set(aboveM, points && !points.some(bridge.takes) ? COVER_M * open * coverShare(points, overhead, aboveM, awayM) || -1 : 0) // 过江桥和它的匝道不揭开，不然公路缺一段。-1 是只有桥面合着，地标照剖
      points?.forEach(({ x, z }, i) => uniforms.cover.value[i]?.set(x, z))
      sectionOpen = open
      openSection(uniforms, shownFromM, open)
    },
    detailAt: () => detail?.at ?? null,
    dispose() {
      if (isDisposed) return
      isDisposed = true
      streets3d?.dispose()
      nearRail?.dispose()
      nearRail = null
      greenery?.dispose()
      greenery = null
      streets3d = null
      streetView = null
      group.removeFromParent()
      group.clear()
      for (const item of owned) item.dispose()
      owned.length = 0
      realHomes.clear()
      masses.length = trees.length = piers.length = 0
      detail = garden = null
    },
  }
}

/** 平桥、平交道口盖住轨道的几截，照圆顺后的线摆。哪几截、多宽都照 city-heights.ts */
function laidRoofs(network: Rails, rise?: TrackRise): { readonly roofs: Roof[]; readonly gates: Roof[] } {
  const laid = laidTracks(network), roofAt = (track: number, fromM: number, toM: number): Roof => {
    const line = laid(track), spot = (m: number): Flat => { const { x, z } = spotOn(line, m); return { x, z } }
    return { a: spot(fromM), b: spot(toM), via: line.at.filter((m) => m > fromM + 1 && m < toM - 1).map(spot) }
  }
  return { roofs: (rise?.lids ?? []).map((lid) => roofAt(...lid)), gates: (rise?.gates ?? []).map(([track, atM, halfM, walkM]) => roofAt(track, atM - halfM - walkM - 1.5, atM + halfM + walkM + 1.5)) }
}

/** 各站在哪里：沿交路的轨道按里程找。只用来定街区疏密 */
function stopSpots(network: Rails, own: readonly number[], stopsM: readonly number[]): Flat[] {
  const laid = laidTracks(network, 'far'), out: Flat[] = []
  let fromM = 0, next = 0
  for (const index of own) {
    laid(index).points.forEach((p, i) => { while (next < stopsM.length && fromM + (laid(index).at[i] ?? 0) >= (stopsM[next] ?? Infinity) - 1) { out.push(p); next++ } })
    fromM += laid(index).at.at(-1) ?? 0
  }
  return out
}
