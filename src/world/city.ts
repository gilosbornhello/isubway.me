import { DataTexture, Group, IcosahedronGeometry, LinearFilter, Mesh, RedFormat, Vector3, Vector4, type BufferGeometry, type Material } from 'three'
import { riverBridgeOf, type RiverBridge } from '../line/river-bridge.ts'
import type { PierPlan } from '../line/pier-plan.ts'
import type { TrackRise } from '../line/track-rise.ts'
import type { RoadDeckPoint } from '../line/road-decks.ts'
import { pathPoints } from '../line/shanghai-city.ts'
import { createCityMask, streetHalfM, type CityMask, type Cover } from '../line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../line/shanghai-route.ts'
import type { MetroNetwork, ShanghaiCity, ShanghaiCorridor } from '../line/shanghai-schema.ts'
import type { StreetTile, StreetTiles } from '../line/street-tiles.ts'
import { createBuildings, type BuildingHerd } from './building-herd.ts'
import { frontsOf } from './building-fronts.ts'
import { clearOf, takenBy } from './building-yield.ts'
import { createBlocks, mappedBlocks, type Block, type Parcel } from './city-blocks.ts'
import { blockCode, pierCode, boxMaterial, contactMaterial, shadowMaterial, type BoxRole } from './city-building.ts'
import { bridgeDecks, bridgeGeometry, bridgeRamps, bridgeRoads } from './city-bridge.ts'
import { createAreas, quartersAt } from './city-districts-areas.ts'
import { areaGeometry, boxGeometry, deckGeometry, quadGeometry, rampedDecks, resample, ribbonGeometry, seaPixels, type Flat, type Point, type Rgb, type Ribbon } from './city-geometry.ts'
import { bridgeShadeMaterial, groundDepthMaterial, parcelCode, roadMaterial, shadeLayMaterial } from './city-ground.ts'
import { createNearRail, metroCover, type NearRail } from './main-rail-near.ts'
import { createTrackHeights, type TrackHeights } from './city-heights.ts'
import { buildLandmarks, type LandmarkPlace } from './city-landmarks.ts'
import { Pen } from './city-landmarks-pen.ts'
import { createCityUniforms, PALETTE, rgb, SLOT_POINTS, solidMaterial, type CityUniforms } from './city-material.ts'
import { applyDaylight } from './green-daylight.ts'
import { edgeMaterial, edgeRibbons, groundMaterial, parcelMaterial, plotMaterial, type Plot } from './green-ground.ts'
import { createGreen } from './green-layer.ts'
import { createTrails } from './green-yards.ts'
import { skyMaterial } from './green-sky.ts'
import { createGreenery, createRealMap, type Greenery } from './greenery.ts'
import { drawBridges, drawCables } from './city-sights-bridges.ts'
import { isUnderSpan, lakeSurfaces, sightCores, sightGrounds, sightYards, toBridgeM } from './city-sights-data.ts'
import { createSightLayer, shadowAreas, type SightLayer } from './sight-layer.ts'
import { sightMaterial } from './sight-skin.ts'
import { createHerd, cropped, type Cropped, type Herd, type Look, type Lot, type Shrunk, type Sight } from './city-sight.ts'
import { drawSights } from './city-sights.ts'
import { sortSlot } from './city-slot.ts'
import { createStreetPlan } from './city-street-plan.ts'
import { bridgeTraffic, deckStreets, isDriven, mooredBarges, roadTraffic } from './city-street-traffic.ts'
import { createStreets, type StreetLayer } from './city-streets.ts'
import { standPier } from './street-piers.ts'
import { ownBridges } from './bridge-style.ts'
import { HERE } from './city-style.ts'
import { deckBodies, deckMaterial, deckPiers, type DeckLine } from './street-deck.ts'
import { plantTrees } from './city-trees.ts'
import { createTrackRoom, lowTracks } from './street-clear.ts'
import { bridgeRuns, bridgeShades, levelled, metroDecks, openTracks, piersAlong, thinned, verges, withLanes } from './city-viaducts.ts'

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
}
/** 剖口上的一道横线，半宽 0 是不挖。由 exterior-path.ts 的 slotAlong 按埋深算 */
export interface SlotPoint extends Flat { readonly halfM: number; readonly heading: number; readonly tracks?: readonly number[] }
export interface City {
  readonly group: Group
  /** 车外近景用同一套光和雾 */
  readonly uniforms: CityUniforms
  readonly places: readonly LandmarkPlace[]
  /** 5 号线过江的闵浦二桥 */
  readonly bridge: RiverBridge
  /** 轨道画在多高。搭好之前为 null */
  readonly heights: TrackHeights | null
  /** 接着搭，最多用这么多毫秒；0 就只做一步。搭完返回 true */
  build(budgetMs: number): boolean
  /** 0 至 1 */
  readonly progress: number
  update(view: CityView): void
  /** 沿轨道揭开地面。open 是 0 至 1，0 合上 */
  setSlot(points: readonly SlotPoint[], open: number): void
  slot(): { readonly x: number; readonly z: number; readonly halfM: number }[]
  /** 列车前、中、后三点以上的高架路面剖开，从 aboveM 高算起，open 是 0 至 1。null 是照常画 */
  setCover(points: readonly [Flat, Flat, Flat] | null, aboveM?: number, open?: number): void
  /** 细楼现在以哪里为中心，没有为 null */
  detailAt(): Flat | null
  /** 沿途街景。搭好之前为 null */
  streets(): StreetLayer | null
  /** 真实街道已经摆上了几格 */
  realTiles(): number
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
const REAL_MS = 1.5
/** 真实街道：离目标这么近的先读好；目标挪这么远再问一次 */
const STREETS = { wantM: 1400, moveM: 60, /** 真楼画到这么远，再远换回示意的 */ realM: 1000 } as const
/** 高到这里的地标周围当作高楼区 */
const SKYLINE_M = 300
/** 列车上方的高架路面往两边揭这么宽：斜着看下去，整幅路面都要让开 */
const COVER_M = 34
/** 地标剖开多少：车两边至少留这么宽；镜头那一侧剖到镜头背后，镜头偏出去算到 eyeM 为止。从比车顶净空低这么多的地方剖起，正好在站台面以上。镜头退到这么远，屋顶合拢 */
const SECTION = { sideM: 14, eyeK: 1.3, eyeM: 45, downM: 3.2, fromM: 150, goneM: 420 } as const
/** 剖面往两边各多宽。lateralM 是镜头偏在列车哪一侧多远 */
const sectionWidths = (lateralM: number, distanceM: number): readonly [number, number] => {
  const k = 1 - smoothstep(SECTION.fromM, SECTION.goneM, distanceM), side = (m: number) => k * (SECTION.sideM + SECTION.eyeK * Math.max(0, Math.min(SECTION.eyeM, m)))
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
/** 镜头升到这么高，地标的细处都不到一个像素，换成省的一份 */
const HIGH_SIGHT_M = 3000
const ORDER = { sky: -100, ground: -90, parcel: -86, area: -80, edge: -79.5, water: -79.4, street: -78, road: -77, shade: -72, shadow: -70, contact: -69, groundDepth: -60, raised: 1 } as const

/** 什么也看不见的范围：坐在隧道里时用 */
const NOWHERE: Sight = { exact: [[0, 0, 0, -1]], ample: [[0, 0, 0, -1]] }

const smoothstep = (from: number, to: number, value: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t) }

export function createCity({ network, city, corridor: mapped, streets: tiles = null, decks = null, piers: pierPlan = null, rise }: CityData): City {
  // 新地标占的地方当作水面登记进遮罩：楼、树和街道本来就不往水里放。画的时候只画真的湖
  const corridor: ShanghaiCorridor = { ...mapped, water: [...mapped.water, ...sightGrounds()] }
  const group = new Group(), uniforms = createCityUniforms(), owned: { dispose(): void }[] = []
  group.visible = false
  const own = <T extends { dispose(): void }>(item: T): T => { owned.push(item); return item }
  const box = own(boxGeometry()), quad = own(quadGeometry())
  /** 每类画哪几层：本体、压平的影子、墙脚的暗部 */
  const looksOf = (role: BoxRole): Look[] => [
    { base: box, material: own(boxMaterial(uniforms, role)), order: 0 },
    ...(role === 'pier' ? [] : [{ base: box, material: own(shadowMaterial(uniforms, role)), order: ORDER.shadow }]),
    ...(role === 'far' ? [] : [{ base: quad, material: own(contactMaterial(uniforms, role)), order: ORDER.contact }]),
  ]
  function add(geometry: BufferGeometry, material: Material, order = 0): Mesh {
    const mesh = new Mesh(own(geometry), material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    return mesh
  }
  const herdOf = (looks: readonly Look[]): Herd => {
    const herd = createHerd(looks, uniforms.sun?.value as Vector3) // createCityUniforms 里总有
    for (const mesh of herd.meshes) { own(mesh.geometry); group.add(mesh) }
    return herd
  }
  /** 每类只有一群，分批加进来，一次画完 */
  const herds = { far: herdOf(looksOf('far')), pier: herdOf(looksOf('pier')) }
  /** 细楼：示意的、有资料的都归它画 */
  const buildings = own(createBuildings(uniforms, uniforms.sun?.value as Vector3, ORDER))
  for (const mesh of buildings.meshes) group.add(mesh)
  /** 树、灌木和小件，近看远看都归它。地面也用它的细纹理和「哪里有真实水面」那张小图 */
  const green = own(createGreen(uniforms, uniforms.sun?.value as Vector3, quad)), real = createRealMap(), earth: CityUniforms = { ...uniforms, ...green.uniforms, realMap: { value: real.texture } }
  for (const mesh of green.meshes) group.add(mesh)
  /** 整张的大网格，只画看得见的部分 */
  const sheets: Cropped[] = []
  const addSheet = (geometry: BufferGeometry, material: Material, order = 0): Mesh => { const mesh = add(geometry, material, order); sheets.push(cropped(mesh)); return mesh }

  function addMany(blocks: readonly Block[], role: Role): Lot {
    if (role === 'near' || role === 'mapped') return buildings.add(blocks, role === 'mapped')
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
  let sights: SightLayer | null = null, shownFromM = 0
  const { geometry: landmarkGeometry, places, pen: landmarkPen } = buildLandmarks(city.landmarks, (pen) => [...drawSights(pen), ...drawBridges(pen)])
  const trees: Lot[] = [], pierBlocks: Block[] = [], vergeLines: Ribbon[] = [], railLines: (readonly Point[])[] = [], piers: Lot[] = [], masses: Lot[] = [], raisedMeshes: Mesh[] = [], nearDecks: Mesh[] = [], farDecks: Mesh[] = [], nearSights: Mesh[] = [], highSights: Mesh[] = []
  const stationNames = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const stops = network.routes.flatMap(({ stops: list, tracks }) => stopSpots(network, tracks, list.map(({ m }) => m)).map((spot, i) => ({ ...spot, name: stationNames.get(list[i]?.station ?? '') ?? '' })))
  /** 高架路编号从这里起，种子不和街道的重 */
  const decksOf = (lines: readonly (readonly RoadDeckPoint[])[]) => (deckLines = deckStreets(lines, DECK_CARS_ID))
  let deckLines: readonly DeckLine[] = [], blocks: ReturnType<typeof createBlocks> | null = null, heights: TrackHeights | null = null
  /** 现在摆着的细楼和它们院子里的树，各记自己的中心 */
  interface Placed { readonly at: Flat; readonly role: Role; readonly lot: Lot }
  let detail: Placed | null = null, garden: Placed | null = null, streets3d: StreetLayer | null = null, greenery: Greenery | null = null, streetView: StreetLayer | null = null, nearRail: NearRail | null = null
  /** 真的街道画全了的地方，示意的树、地块都让开 */
  const isSketch = ({ x, z }: Flat): boolean => !(tiles?.covers(x, z) ?? false)

  function* steps(): Generator<void> {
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
    const plots: Plot[] = [
      ...[...city.parks, ...corridor.parks].map(({ points, holes = [] }): Plot => ({ kind: 'park', ring: pathPoints(points), holes: holes.map(pathPoints) })),
      ...mapped.water.map(({ points }): Plot => ({ kind: 'water', ring: pathPoints(points) })),
      ...lakeSurfaces(rgb(PALETTE.river)).map(({ outer, holes }): Plot => ({ kind: 'water', ring: outer, holes })),
    ]
    // 江面画到入海口为止，伸进海里的一截去掉
    const rivers = city.rivers.map(({ id, points, widthM }) => ({ id, points: resample(pathPoints(points), 120, between).filter((p) => !coast.isSea(p.x, p.z)), halfM: (widthM.value ?? 40) / 2 }))
    yield
    const streets = corridor.roads.filter(({ structure }) => structure !== 'underground'), roads = city.expressways.filter(({ structure }) => structure !== 'underground')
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
    heights = createTrackHeights(network, rise)
    yield
    yield* raiseBridges(decksOf(decks ?? rampedDecks(roads.filter(({ structure }) => structure === 'elevated').map(({ points }) => pathPoints(points)), DECK_M).map((line) => line.map((p) => ({ ...p, ...DECK })))), levelled(openTracks(network, heights)), own(solidMaterial(uniforms, true)))
    addSheet(ribbonGeometry(edgeRibbons({ verges: vergeLines, rivers })), own(edgeMaterial(earth)), ORDER.edge)
    yield
    yield* green.build()
    const mask = createCityMask(city, corridor, network)
    isClear = clearOf(mask)
    yield
    const surveyed = mappedBlocks(corridor, mask, streets.map(({ points }) => pathPoints(points)))
    masses.push(addMany(surveyed, 'mapped'))
    while (!buildings.warm(WARM_MS)) yield
    // 沿途街道先定下来，示意街区和它们院子里的树给街道让地方
    const plan = yield* createStreetPlan({ network, city, corridor }), beside: CityMask = { ...mask, coverAt: (x, z, marginM = 0) => { const own = mask.coverAt(x, z, marginM); return own === 'open' && plan.reserves(x, z, marginM) ? 'road' : own } }
    const huangpu = rivers.find(({ id }) => id === 'huangpu'), crossings = createCityMask({ ...city, rivers: [], parks: [] }, { ...corridor, parks: [], water: [] }, network)
    const traffic = roadTraffic([], roads.filter(({ structure }) => structure !== 'elevated').map(({ points }) => pathPoints(points)), corridor, Math.max(...plan.streets.map(({ id }) => id)) + 1)
    const rails = heights ? lowTracks(network, heights) : [], railRoom = createTrackRoom(rails)
    streets3d = createStreets({
      // 示意街道的行道树跟着街道走，真实车道不赶它
      plan, uniforms, tiles, addBlocks: (list, role) => (role === 'tree' ? green.plant(list, true) : addMany(list, role)), dropBlocks: dropMany, barges: huangpu ? mooredBarges(huangpu, mask, crossings) : [],
      roads: [...bridgeTraffic(bridge.roads, BRIDGE_CARS_ID), ...traffic, ...deckLines.filter(isDriven)], decks: deckLines, rails,
    })
    group.add(streets3d.group)
    if (tiles && heights) { nearRail = createNearRail({ tiles, uniforms, coverAt: metroCover(openTracks(network, heights)), isShown: isClear }); group.add(nearRail.mesh) }
    yield
    trees.push(...addChunks((yield* plantTrees({ city, corridor, rivers, mask, real: surveyed })).filter(isSketch), 'tree', TREE.chunkM, TREE.least))
    yield
    blocks = createBlocks({
      mask: beside, stops, areas: createAreas(quartersAt(stops)), guides: [...rivers, ...roads.map(({ points }) => ({ points: pathPoints(points) }))].map(({ points }) => points),
      cores: city.landmarks.flatMap(({ at, heightM }) => (at && (heightM.value ?? 0) >= SKYLINE_M ? [{ x: at[0] / 100, z: -at[1] / 100 }] : [])).concat(sightCores(SKYLINE_M)),
    })
    const far: Block[] = [], parcels: Parcel[] = []
    for (let row = 0; row < blocks.rowCount; row++) {
      far.push(...blocks.farRow(row))
      parcels.push(...blocks.parcelRow(row))
      yield
    }
    addParcels(parcels.filter(isSketch))
    const { nearCells } = blocks, solidOnly = createCityMask({ ...city, rivers: [], parks: [], expressways: roads }, { ...corridor, roads: [], parks: [], water: sightYards() }, network), barred: readonly Cover[] = ['sea', 'river', 'water', 'landmark', 'road']
    const offTrack = createCityMask(city, corridor, { tracks: [] })
    greenery = createGreenery({
      green, tiles, mask: { ...solidOnly, coverAt: (x, z, marginM = 0) => (railRoom.touches({ x, z }, marginM) ? 'track' : solidOnly.coverAt(x, z, marginM)) }, cellsNear: nearCells, trails: createTrails({ rivers, bridges: railLines, piers: HERE?.bridges ? [] : pierBlocks }), fixed: plots, material: own(plotMaterial(earth)), orders: [ORDER.area, ORDER.water],
      isOpen: (x, z, reachM) => beside.coverAt(x, z, reachM) === 'open',
      // 江边和桥下本来就挨着江、挨着轨道，只让开街面和水
      isBeside: (x, z) => !barred.includes(offTrack.coverAt(x, z, 0)) && !plan.touches(x, z, 0.3),
    }, real)
    group.add(...greenery.sheets)
    // 街景铺好了，指路上和草木都摆好了；只等路的话，截图里会少几样小件
    const paved = streets3d, planted = greenery
    streetView = Object.create(paved, { isSettled: { get: () => paved.isSettled && planted.isAtRest } }) as StreetLayer // 其余照原样转给街道层
    yield
    masses.push(...addChunks(far, 'far', CHUNK_M))
  }
  const between = (a: Flat, b: Flat, t: number): Flat => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })

  /** 高架路和轨道桥：桥面、路面、墩子、地上的影子和绿化带 */
  function* raiseBridges(raised: readonly DeckLine[], tracks: ReturnType<typeof openTracks>, solid: Material): Generator<void> {
    const color: Rgb = rgb(PALETTE.deck), railBridges = bridgeRuns(tracks), sun = uniforms.sun?.value as Vector3 // createCityUniforms 里总有
    const ramps = bridgeRamps(bridge), { frame, detail } = bridgeGeometry(bridge), steel = own(solidMaterial(uniforms))
    const thin = (lines: readonly (readonly Point[])[]) => lines.map((line) => thinned(line))
    const ownRails = yield* ownBridges(railBridges, thinned), rails = ownRails?.decks ?? metroDecks(thin(railBridges), color), allDecks = [...rails, ...ramps.decks]
    raisedMeshes.push(addSheet(withLanes(deckGeometry(allDecks), allDecks, rails.length), solid))
    nearDecks.push(addSheet(deckBodies(raised), own(deckMaterial(uniforms))))
    addSheet(ribbonGeometry(bridgeRoads(bridge, rgb(PALETTE.road))), own(roadMaterial(uniforms, { leastPx: 0, isRaised: true })), ORDER.raised)
    // 主桥不揭开：列车从侧面就看得见
    raisedMeshes.push(add(deckGeometry(bridgeDecks(bridge)), steel), addSheet(ownRails?.trusses ?? frame, steel))
    const cables = new Pen()
    drawCables(cables)
    bridgeDetail.push(addSheet(detail, steel))
    cableMeshes.push(addSheet(cables.build(), steel))
    yield
    // 桥下种树是上海的做法，别的城底下就是街
    vergeLines.push(...verges(thin(tracks)).filter(({ color: [, under] }) => !ownRails || under === 0))
    if (!ownRails) railLines.push(...railBridges)
    raisedMeshes.push(addSheet(ribbonGeometry([...raised.flatMap(({ points }) => bridgeShades(thin(bridgeRuns([points])), points[0]?.halfM ?? DECK.halfM, sun)), ...bridgeShades(thin(railBridges), 4, sun)]), own(bridgeShadeMaterial(uniforms)), ORDER.shade))
    yield
    pierBlocks.push(...ownRails?.piers ?? piersAlong(railBridges, { topM: 2, wideM: 2.4, thickM: 1.8 }).flatMap((pier, i) => { const spot = pierPlan?.far.get(i); return spot ? standPier(pier, spot) : spot === null ? [] : [pier] }).filter((pier) => !bridge.carries(pier)), ...piersAlong(bridgeRuns(ramps.piersOn), { topM: 1.2, wideM: 3.4, thickM: 1.6 }), ...(yield* deckPiers(raised, tracks, stops)).filter((pier) => !isUnderSpan(pier)))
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
  let loading: StreetTile | null = null, isClear: ReturnType<typeof clearOf> | undefined
  function arrangeReal(source: StreetTiles, focus: Flat): void {
    const awayM = ({ box: [west, north, east, south] }: StreetTile) => Math.hypot(Math.max(west - focus.x, focus.x - east, 0), Math.max(north - focus.z, focus.z - south, 0))
    // 近的先备
    const here = [...source.near(focus.x, focus.z, STREETS.wantM)].sort((a, b) => awayM(a) - awayM(b)), settle = (tile: StreetTile) => { buildings.yieldTo(takenBy(source, [...realHomes.keys()].filter((own) => own !== loading)), tile.box) }
    for (const [tile, lot] of realHomes) if (!here.includes(tile)) { buildings.drop(lot); realHomes.delete(tile); if (loading === tile) loading = null; settle(tile) }
    // 一次备一格，分几帧做；备好了真楼才出来，示意的同一帧让开
    loading ??= here.find((tile) => !realHomes.has(tile)) ?? null
    if (!loading) return
    const tile = loading, lot = realHomes.get(tile) ?? buildings.addReal(tile.buildings, { isClear, facesStreet: frontsOf(tile.roads) })
    realHomes.set(tile, lot)
    if (!buildings.warm(REAL_MS, lot)) return
    lot.isShown = true
    loading = null
    settle(tile)
  }
  function arrange(focus: Flat): void {
    if (!blocks) return
    const { nearCells, nearTrees } = blocks, before = detail
    detail = replace(detail, focus, (at) => nearCells(at.x, at.z, DETAIL.builtM).flatMap((cell) => cell.blocks), 'near')
    // 楼和树错开一帧换，免得一帧里做两样
    if (detail === before || !garden) garden = replace(garden, focus, (at) => nearTrees(at.x, at.z, TREE.builtM).filter(isSketch), 'tree')
  }

  return {
    group, uniforms, places, bridge, buildings,
    realTiles: () => realHomes.size - (loading ? 1 : 0),
    get heights() { return heights },
    get progress() { return isBuilt ? 1 : Math.min(0.99, done / STEPS) },
    build(budgetMs) {
      if (isBuilt || isDisposed) return true
      const startMs = performance.now()
      do {
        done++
        if (work.next().done) {
          isBuilt = group.visible = true
          return true
        }
      } while (performance.now() - startMs < budgetMs)
      return false
    },
    streets: () => streetView,
    greens: () => greenery,
    mainRailNote: () => (nearRail?.mesh.visible ? nearRail.noteAt({ x: uniforms.focusAt.value.x, z: uniforms.focusAt.value.z }) : null),
    update({ focus, eye, distanceM, pxPerRad, timeS = 0, isBuried = false, sight = null }) {
      shownFromM = distanceM
      if (!isBuilt || isDisposed) return
      const nearness = 1 - smoothstep(DETAIL.fromM, DETAIL.goneM, distanceM), reachM = DETAIL.reachM * nearness
      uniforms.focusAt.value.set(focus.x, focus.y, focus.z)
      uniforms.eyeAt.value.set(eye.x, eye.y, eye.z)
      uniforms.hazeM.value.set(distanceM * 1.2 + 700, distanceM * 3.4 + 9000)
      uniforms.reachM.value = reachM
      uniforms.pxPerRad.value = pxPerRad
      applyDaylight(uniforms, DAY)
      if (streets3d) {
        streets3d.group.visible = !isBuried
        if (!isBuried) streets3d.update({ focus, distanceM, timeS, sight })
      }
      if (nearRail) {
        nearRail.mesh.visible = !isBuried && distanceM < RAIL_SEEN_M
        if (nearRail.mesh.visible) nearRail.update(focus)
      }
      if (reachM > 0) arrange(focus)
      if (tiles && reachM > 0 && !(wantedAt && Math.hypot(focus.x - wantedAt.x, focus.z - wantedAt.z) < STREETS.moveM)) {
        wantedAt = { x: focus.x, z: focus.z }
        void tiles.want(focus.x, focus.z, STREETS.wantM)
      }
      if (tiles && reachM > 0 && !isBuried) arrangeReal(tiles, focus)
      for (const placed of [detail, garden]) if (placed) placed.lot.isShown = reachM > 0
      for (const mesh of raisedMeshes) mesh.visible = distanceM < MASS_GONE_M
      for (const mesh of nearDecks) mesh.visible = distanceM < DECK_SEEN_M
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
      for (const [role, herd] of Object.entries(herds)) herd.crop(sight, shrunk[role as BoxRole])
      // 坐在隧道里看不见地面上的楼
      if (isBuried) buildings.hide()
      else buildings.crop({ focus, eye, reachM, realM: realHomes.size > 0 ? STREETS.realM * nearness : 0, sight })
      green.update({ timeS, sight, shrunk: { focus, beyondM: reachM * 0.42 } })
      greenery?.update({ focus, eye, isNear: reachM > 0 && !isBuried, sight })
      parcelHerd?.crop(sight)
      for (const sheet of sheets) if (sheet.mesh.visible) sheet.crop(sight)
      sights?.update(eye, distanceM, isBuried ? NOWHERE : sight)
    },
    setSlot(points, open) {
      const { slot, slotBox } = uniforms
      let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity
      slot.value.forEach((spot, i) => {
        const p = points[Math.round(i / (SLOT_POINTS - 1) * (points.length - 1))]
        const halfM = p ? p.halfM * open : 0
        spot.set(p?.x ?? 0, p?.z ?? 0, halfM, p?.heading ?? 0)
        uniforms.slotTracks.value[i]?.set(p?.tracks?.[0] ?? 0, p?.tracks?.[1] ?? 0, p?.tracks?.[2] ?? 0)
        if (!p || halfM === 0) return
        west = Math.min(west, p.x); east = Math.max(east, p.x); north = Math.min(north, p.z); south = Math.max(south, p.z)
      })
      if (west > east) slotBox.value.set(1, 1, -1, -1)
      else slotBox.value.set(west - 60, north - 60, east + 60, south + 60)
      sortSlot(uniforms)
    },
    slot: () => uniforms.slot.value.map(({ x, y, z }) => ({ x, z: y, halfM: z })),
    setCover(points, aboveM = 0, open = 1) {
      uniforms.coverM.value.set(aboveM, points && !points.some(bridge.takes) ? COVER_M * open : 0) // 过江桥和它的匝道不揭开，不然公路缺一段
      points?.forEach(({ x, z }, i) => uniforms.cover.value[i]?.set(x, z))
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

/** 各站在哪里：沿交路的轨道按里程找。只用来定街区疏密 */
function stopSpots({ tracks }: Pick<MetroNetwork, 'tracks'>, own: readonly number[], stopsM: readonly number[]): Flat[] {
  const line = own.flatMap((i) => pathPoints(tracks[i]?.points ?? [])), out: Flat[] = []
  let m = 0, next = 0
  line.forEach((p, i) => {
    const q = line[i - 1]
    if (q) m += Math.hypot(p.x - q.x, p.z - q.z)
    while (next < stopsM.length && m >= (stopsM[next] ?? Infinity) - 1) { out.push(p); next++ }
  })
  return out
}
