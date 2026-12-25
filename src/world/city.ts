import { DataTexture, Group, IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, OctahedronGeometry, RedFormat, Sphere, Vector3, Vector4, type BufferGeometry, type Material } from 'three'
import { createRiverBridge, type RiverBridge } from '../line/river-bridge.ts'
import { pathPoints } from '../line/shanghai-city.ts'
import { createCityMask, streetHalfM, type CityMask } from '../line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../line/shanghai-schema.ts'
import { createBlocks, mappedBlocks, type Block, type Parcel } from './city-blocks.ts'
import { blockCode, boxMaterial, contactMaterial, shadowMaterial, type BoxRole } from './city-building.ts'
import { bridgeDecks, bridgeGeometry, bridgeRamps, bridgeRoads } from './city-bridge.ts'
import { createAreas, quartersAt } from './city-districts-areas.ts'
import { areaGeometry, boxGeometry, deckGeometry, quadGeometry, rampedDecks, resample, ribbonGeometry, seaPixels, treeGeometry, type Flat, type Point, type Rgb, type Ribbon } from './city-geometry.ts'
import { BANK_M, bankMaterial, bridgeShadeMaterial, groundDepthMaterial, groundMaterial, parcelCode, parcelMaterial, parkMaterial, roadMaterial, vergeMaterial, waterMaterial } from './city-ground.ts'
import { createTrackHeights, type TrackHeights } from './city-heights.ts'
import { buildLandmarks, type LandmarkPlace } from './city-landmarks.ts'
import { Pen } from './city-landmarks-pen.ts'
import { areaMaterial, createCityUniforms, PALETTE, rgb, skyMaterial, SLOT_POINTS, solidMaterial, type CityUniforms } from './city-material.ts'
import { drawBridges, drawCables } from './city-sights-bridges.ts'
import { isUnderSpan, lakeSurfaces, sightCores, sightGrounds, toBridgeM } from './city-sights-data.ts'
import { drawSights } from './city-sights.ts'
import { createStreetPlan } from './city-street-plan.ts'
import { bridgeTraffic, mooredBarges, roadTraffic } from './city-street-traffic.ts'
import { createStreets, type StreetLayer } from './city-streets.ts'
import { plantTrees } from './city-trees.ts'
import { bridgeRuns, bridgeShades, levelled, metroDecks, openTracks, piersAlong, thinned, verges } from './city-viaducts.ts'

// 城市静态部分的总装：地面、水、绿地、道路、楼、树和地标。路面高度为 0，坐标 x 东、z 南。
// 搭建分成很多小步，由调用方每帧给几毫秒，正在开的车不会顿住。

export interface CityData { readonly network: ShanghaiNetwork; readonly city: ShanghaiCity; readonly corridor: ShanghaiCorridor }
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
}
/** 剖口上的一道横线，半宽 0 是不挖。由 exterior-path.ts 的 slotAlong 按埋深算 */
export interface SlotPoint extends Flat { readonly halfM: number; readonly heading: number }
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
  /** 列车前、中、后三点以上的高架路面不画，从 aboveM 高算起。null 是照常画 */
  setCover(points: readonly [Flat, Flat, Flat] | null, aboveM?: number): void
  /** 细楼现在以哪里为中心，没有为 null */
  detailAt(): Flat | null
  /** 沿途街景。搭好之前为 null */
  streets(): StreetLayer | null
  dispose(): void
}

/** 岸线资料往北只到这里附近，再远的照最后一行延伸，不露出一条直边 */
const EXTENT = { westM: -70_000, eastM: 110_000, northM: -43_700, southM: 90_000 } as const
const GROUND_HALF_M = 260_000
const SEA_PX = 2048
/** 细楼画到这么远，重排的距离要小于两者之差 */
const DETAIL = { reachM: 2000, builtM: 2450, moveM: 400, fromM: 3200, goneM: 7000 } as const
/** 远处的楼按这么大一片一组，视野外的整组不画 */
const CHUNK_M = 12_000
/** builtM 要盖住 city-building.ts 里树长出来的范围：细楼的一半 */
const TREE = { chunkM: 2100, least: 300, seenM: 1100, builtM: 1500 } as const
/** 桥墩一组多大、镜头多近才画 */
const PIER = { chunkM: 5000, seenM: 3600, fromM: 6000 } as const
/** 大桥上的车自己编号，不占街道和道路的 */
const BRIDGE_CARS_ID = 90_000
/** 比这还远，远处的楼已经全化成底色，不必再画 */
const MASS_GONE_M = 60_000
/** 高到这里的地标周围当作高楼区 */
const SKYLINE_M = 300
/** 列车上方的高架路面往两边揭这么宽：斜着看下去，整幅路面都要让开 */
const COVER_M = 34
const DECK_M = 9, DECK = { halfM: 12, depthM: 1.8 } as const
const ORDER = { sky: -100, ground: -90, parcel: -86, verge: -84, area: -80, bank: -79.5, water: -79, street: -78, road: -77, shade: -72, shadow: -70, contact: -69, groundDepth: -60, raised: 1 } as const

const smoothstep = (from: number, to: number, value: number) => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t) }

export function createCity({ network, city, corridor: mapped }: CityData): City {
  // 新地标占的地方当作水面登记进遮罩：楼、树和街道本来就不往水里放。画的时候只画真的湖
  const corridor: ShanghaiCorridor = { ...mapped, water: [...mapped.water, ...sightGrounds()] }
  const group = new Group(), uniforms = createCityUniforms(), owned: { dispose(): void }[] = []
  group.visible = false
  const own = <T extends { dispose(): void }>(item: T): T => { owned.push(item); return item }
  const box = own(boxGeometry()), tree = own(treeGeometry()), quad = own(quadGeometry())
  // 树影压平后看不出面数，用八面体
  const treeShade = own(new OctahedronGeometry(0.45, 0).translate(0, 0.55, 0))
  /** 每类画哪几层：本体、压平的影子、墙脚的暗部 */
  const boxes = (role: BoxRole) => [
    { base: role === 'tree' ? tree : box, material: own(boxMaterial(uniforms, role)), order: 0 },
    ...(role === 'pier' ? [] : [{ base: role === 'tree' ? treeShade : box, material: own(shadowMaterial(uniforms, role)), order: ORDER.shadow }]),
    ...(role === 'tree' || role === 'far' ? [] : [{ base: quad, material: own(contactMaterial(uniforms, role)), order: ORDER.contact }]),
  ]
  const looks = { near: boxes('near'), far: boxes('far'), tree: boxes('tree'), mapped: boxes('mapped'), pier: boxes('pier') }

  function add(geometry: BufferGeometry, material: Material, order = 0): Mesh {
    const mesh = new Mesh(own(geometry), material)
    mesh.renderOrder = order
    mesh.matrixAutoUpdate = false
    group.add(mesh)
    return mesh
  }
  interface Batch { readonly meshes: readonly Mesh[]; /** 离这一批占的那块地多远，在里面是 0 */ awayM(from: Flat): number }
  /** 同一个单位形体摆很多份。本体、影子和暗部共用每份的数据 */
  function addMany(blocks: readonly Block[], role: BoxRole): Batch {
    const at = new Float32Array(blocks.length * 4), size = new Float32Array(blocks.length * 4)
    let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
    blocks.forEach(({ x, z, eastWestM, northSouthM, heightM, baseM, turnRad, tone, kind }, i) => {
      at.set([x, z, baseM, turnRad], i * 4)
      size.set([eastWestM, heightM, northSouthM, blockCode(kind, tone)], i * 4)
      west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z)
    })
    const centre = { x: (west + east) / 2, z: (north + south) / 2 }, radiusM = Math.hypot(east - west, south - north) / 2 + 700
    const data = [['at', new InstancedBufferAttribute(at, 4)], ['size', new InstancedBufferAttribute(size, 4)]] as const, shared = new Map<BufferGeometry, BufferGeometry>()
    const meshes = looks[role].map(({ base, material, order }) => {
      const geometry = shared.get(base) ?? spread(base, data, blocks.length, new Sphere(new Vector3(centre.x, 0, centre.z), radiusM))
      if (!shared.has(base)) { shared.set(base, geometry); own(geometry) }
      return add(geometry, material, order)
    })
    return { meshes, awayM: ({ x, z }) => Math.hypot(Math.max(west - x, x - east, 0), Math.max(north - z, z - south, 0)) }
  }
  /** 按大格子分组再加，视野外的整组不画。不到 least 份的并进旁边够多的一格：几十棵树不值得单独画两遍 */
  function addChunks(list: readonly Block[], role: BoxRole, chunkM: number, least = 0): Batch[] {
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
  function addParcels(parcels: readonly Parcel[]): void {
    const at = new Float32Array(parcels.flatMap(({ x, z, turnRad }) => [x, z, 0, turnRad])), size = new Float32Array(parcels.flatMap(({ eastWestM, northSouthM, use, tone }) => [eastWestM, 1, northSouthM, parcelCode(use, tone)]))
    const mesh = add(spread(quad, [['at', new InstancedBufferAttribute(at, 4)], ['size', new InstancedBufferAttribute(size, 4)]], parcels.length, new Sphere()), own(parcelMaterial(uniforms)), ORDER.parcel)
    mesh.frustumCulled = false
  }

  const bridge = createRiverBridge(createShanghaiRoutes(network)), bridgeDetail: Mesh[] = [], cableMeshes: Mesh[] = []
  const { geometry: landmarkGeometry, places } = buildLandmarks(city.landmarks, (pen) => [...drawSights(pen), ...drawBridges(pen)])
  const trees: Batch[] = [], piers: Batch[] = [], masses: Batch[] = [], raisedMeshes: Mesh[] = []
  const stationNames = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const stops = network.routes.flatMap(({ stops: list, tracks }) => stopSpots(network, tracks, list.map(({ m }) => m)).map((spot, i) => ({ ...spot, name: stationNames.get(list[i]?.station ?? '') ?? '' })))
  let blocks: ReturnType<typeof createBlocks> | null = null, heights: TrackHeights | null = null
  /** 现在摆着的细楼和它们院子里的树，各记自己的中心 */
  interface Placed { readonly at: Flat; readonly meshes: readonly Mesh[] }
  let detail: Placed | null = null, garden: Placed | null = null, streets3d: StreetLayer | null = null

  function* steps(): Generator<void> {
    const sky = add(new IcosahedronGeometry(1, 2), own(skyMaterial(uniforms)), ORDER.sky)
    sky.frustumCulled = false
    const coast = createSeaMask(), { width, height, data } = seaPixels(coast, EXTENT, SEA_PX)
    yield
    const sea = own(new DataTexture(data, width, height, RedFormat))
    sea.minFilter = sea.magFilter = LinearFilter
    sea.needsUpdate = true
    const corner = GROUND_HALF_M
    const plane = areaGeometry([{ outer: [{ x: -corner, z: -corner }, { x: corner, z: -corner }, { x: corner, z: corner }, { x: -corner, z: corner }], color: [1, 1, 1] }])
    add(plane, own(groundMaterial(uniforms, sea, new Vector4(EXTENT.westM, EXTENT.northM, EXTENT.eastM - EXTENT.westM, EXTENT.southM - EXTENT.northM))), ORDER.ground)
    add(plane, own(groundDepthMaterial(uniforms)), ORDER.groundDepth)
    yield
    add(areaGeometry([...city.parks, ...corridor.parks].map(({ points, holes = [] }) => ({ outer: pathPoints(points), holes: holes.map(pathPoints), color: [1, 1, 1] }))), own(parkMaterial(uniforms)), ORDER.area)
    add(areaGeometry([...mapped.water.map(({ points }) => ({ outer: pathPoints(points), color: rgb(PALETTE.river) })), ...lakeSurfaces(rgb(PALETTE.river))]), own(areaMaterial(uniforms)), ORDER.water)
    // 江面画到入海口为止，伸进海里的一截去掉
    const rivers = city.rivers.map(({ id, points, widthM }) => ({ id, points: resample(pathPoints(points), 120, between).filter((p) => !coast.isSea(p.x, p.z)), halfM: (widthM.value ?? 40) / 2, color: rgb(PALETTE.river) }))
    add(ribbonGeometry(rivers.map((river) => ({ ...river, halfM: river.halfM + BANK_M }))), own(bankMaterial(uniforms)), ORDER.bank)
    add(ribbonGeometry(rivers), own(waterMaterial(uniforms)), ORDER.water)
    yield
    const streets = corridor.roads.filter(({ structure }) => structure !== 'underground'), roads = city.expressways.filter(({ structure }) => structure !== 'underground')
    add(ribbonGeometry(streets.map(({ points, roadClass }): Ribbon => ({ points: pathPoints(points), halfM: streetHalfM(roadClass) * 0.8, color: rgb(PALETTE.street) }))), own(roadMaterial(uniforms, { leastPx: 0.8 })), ORDER.street)
    add(ribbonGeometry(roads.map(({ points }): Ribbon => ({ points: pathPoints(points), halfM: 15, color: rgb(PALETTE.road) }))), own(roadMaterial(uniforms, { leastPx: 1.1 })), ORDER.road)
    yield
    const solid = own(solidMaterial(uniforms))
    add(landmarkGeometry, solid)
    yield
    heights = createTrackHeights(network)
    yield
    yield* raiseBridges(roads.filter(({ structure }) => structure === 'elevated').map(({ points }) => pathPoints(points)), levelled(openTracks(network, heights)), own(solidMaterial(uniforms, true)))
    const mask = createCityMask(city, corridor, network)
    yield
    const real = mappedBlocks(corridor, mask, streets.map(({ points }) => pathPoints(points)))
    masses.push(addMany(real, 'mapped'))
    yield
    // 沿途街道先定下来，示意街区和它们院子里的树给街道让地方
    const plan = yield* createStreetPlan({ network, city, corridor }), beside: CityMask = { ...mask, coverAt: (x, z, marginM = 0) => { const own = mask.coverAt(x, z, marginM); return own === 'open' && plan.reserves(x, z, marginM) ? 'road' : own } }
    const huangpu = rivers.find(({ id }) => id === 'huangpu'), crossings = createCityMask({ ...city, rivers: [], parks: [] }, { ...corridor, parks: [], water: [] }, network)
    streets3d = createStreets({
      plan, uniforms, addBlocks: (blocks, role) => addMany(blocks, role).meshes, dropBlocks: dropMeshes, barges: huangpu ? mooredBarges(huangpu, mask, crossings) : [],
      roads: [...bridgeTraffic(bridge.roads, BRIDGE_CARS_ID), ...roadTraffic(rampedDecks(roads.filter(({ structure }) => structure === 'elevated').map(({ points }) => pathPoints(points)), DECK_M), roads.filter(({ structure }) => structure !== 'elevated').map(({ points }) => pathPoints(points)), corridor, Math.max(...plan.streets.map(({ id }) => id)) + 1)],
    })
    group.add(streets3d.group)
    yield
    trees.push(...addChunks(yield* plantTrees({ city, corridor, rivers, mask, real }), 'tree', TREE.chunkM, TREE.least))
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
    addParcels(parcels)
    yield
    masses.push(...addChunks(far, 'far', CHUNK_M))
  }
  const between = (a: Flat, b: Flat, t: number): Flat => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })

  /** 高架路和轨道桥：桥面、路面、墩子、地上的影子和绿化带 */
  function* raiseBridges(raised: readonly (readonly Flat[])[], tracks: ReturnType<typeof openTracks>, solid: Material): Generator<void> {
    const color: Rgb = rgb(PALETTE.deck), decks = rampedDecks(raised, DECK_M), roadBridges = bridgeRuns(decks), railBridges = bridgeRuns(tracks), sun = uniforms.sun?.value as Vector3 // createCityUniforms 里总有
    const ramps = bridgeRamps(bridge), { frame, detail } = bridgeGeometry(bridge), steel = own(solidMaterial(uniforms))
    const thin = (lines: readonly (readonly Point[])[]) => lines.map((line) => thinned(line))
    raisedMeshes.push(add(deckGeometry([...thin(decks).map((points) => ({ points, ...DECK, color })), ...metroDecks(thin(railBridges), color), ...ramps.decks]), solid))
    add(ribbonGeometry([...thin(decks).map((points) => ({ points: points.map((p) => ({ ...p, y: p.y + 0.06 })), halfM: DECK.halfM - 0.5, color: rgb(PALETTE.road) })), ...bridgeRoads(bridge, rgb(PALETTE.road))]), own(roadMaterial(uniforms, { leastPx: 0, isRaised: true })), ORDER.raised)
    // 主桥不揭开：列车从侧面就看得见
    raisedMeshes.push(add(deckGeometry(bridgeDecks(bridge)), steel), add(frame, steel))
    const cables = new Pen()
    drawCables(cables)
    bridgeDetail.push(add(detail, steel))
    cableMeshes.push(add(cables.build(), steel))
    yield
    raisedMeshes.push(
      add(ribbonGeometry(verges(thin(tracks))), own(vergeMaterial(uniforms)), ORDER.verge),
      add(ribbonGeometry([...bridgeShades(thin(roadBridges), DECK.halfM, sun), ...bridgeShades(thin(railBridges), 4, sun)]), own(bridgeShadeMaterial(uniforms)), ORDER.shade),
    )
    yield
    piers.push(...addChunks([...piersAlong(railBridges, { topM: 2, wideM: 2.4, thickM: 1.8 }).filter((pier) => !bridge.carries(pier)), ...piersAlong(bridgeRuns(ramps.piersOn), { topM: 1.2, wideM: 3.4, thickM: 1.6 }), ...piersAlong(roadBridges, { topM: DECK.depthM, wideM: 7, thickM: 2 }).filter((pier) => !isUnderSpan(pier))], 'pier', PIER.chunkM))
    yield
  }
  /** 海陆只看岸线，不必等整张遮罩 */
  const createSeaMask = () => createCityMask({ ...city, rivers: [], expressways: [], parks: [], landmarks: [] }, { ...corridor, roads: [], parks: [], water: [] }, { tracks: [] })

  const work = steps()
  let done = 0, isBuilt = false, isDisposed = false
  const STEPS = 1480

  function dropMeshes(meshes: readonly Mesh[]): void {
    for (const mesh of meshes) {
      group.remove(mesh)
      const index = owned.indexOf(mesh.geometry)
      if (index >= 0) owned.splice(index, 1)
      mesh.geometry.dispose()
    }
  }
  /** 换掉旧的一批；还在原处附近就留着 */
  function replace(old: Placed | null, focus: Flat, list: (at: Flat) => readonly Block[], role: BoxRole): Placed | null {
    if (old && Math.max(Math.abs(focus.x - old.at.x), Math.abs(focus.z - old.at.z)) < DETAIL.moveM * 0.75) return old
    dropMeshes(old?.meshes ?? [])
    // 对齐到固定格点：从哪边走过来，同一处总是同一批
    const at = { x: Math.round(focus.x / DETAIL.moveM) * DETAIL.moveM, z: Math.round(focus.z / DETAIL.moveM) * DETAIL.moveM }
    return { at, meshes: addMany(list(at), role).meshes }
  }
  function arrange(focus: Flat): void {
    if (!blocks) return
    const { nearCells, nearTrees } = blocks, before = detail
    detail = replace(detail, focus, (at) => nearCells(at.x, at.z, DETAIL.builtM).flatMap((cell) => cell.blocks), 'near')
    // 楼和树错开一帧换，免得一帧里做两样
    if (detail === before || !garden) garden = replace(garden, focus, (at) => nearTrees(at.x, at.z, TREE.builtM), 'tree')
  }

  return {
    group, uniforms, places, bridge,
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
    streets: () => streets3d,
    update({ focus, eye, distanceM, pxPerRad, timeS = 0, isBuried = false }) {
      if (!isBuilt || isDisposed) return
      const nearness = 1 - smoothstep(DETAIL.fromM, DETAIL.goneM, distanceM), reachM = DETAIL.reachM * nearness
      uniforms.focusAt.value.set(focus.x, focus.y, focus.z)
      uniforms.eyeAt.value.set(eye.x, eye.y, eye.z)
      uniforms.hazeM.value.set(distanceM * 1.2 + 700, distanceM * 3.4 + 9000)
      uniforms.reachM.value = reachM
      uniforms.pxPerRad.value = pxPerRad
      if (streets3d) {
        streets3d.group.visible = !isBuried
        if (!isBuried) streets3d.update({ focus, distanceM, timeS })
      }
      if (reachM > 0) arrange(focus)
      for (const mesh of [...detail?.meshes ?? [], ...garden?.meshes ?? []]) mesh.visible = reachM > 0
      for (const mesh of raisedMeshes) mesh.visible = distanceM < MASS_GONE_M
      const show =(batches: readonly Batch[], seenM: number) => { for (const { meshes, awayM } of batches) for (const mesh of meshes) mesh.visible = seenM > 0 && awayM(focus) < seenM }
      // 全化进天色里的不画。雾从镜头算起，离目标再加一个镜头距离
      show(masses, distanceM < MASS_GONE_M ? uniforms.hazeM.value.y + distanceM : 0)
      show(trees, TREE.seenM * nearness)
      for (const mesh of bridgeDetail) mesh.visible = distanceM < PIER.fromM
      // 细索隔几公里就不到一个像素，离桥远时不占一次绘制
      for (const mesh of cableMeshes) mesh.visible = distanceM < PIER.fromM && toBridgeM(focus) < distanceM * 1.2 + 2000
      show(piers, distanceM < PIER.fromM ? PIER.seenM : 0)
    },
    setSlot(points, open) {
      const { slot, slotBox } = uniforms
      let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity
      slot.value.forEach((spot, i) => {
        const p = points[Math.round(i / (SLOT_POINTS - 1) * (points.length - 1))]
        const halfM = p ? p.halfM * open : 0
        spot.set(p?.x ?? 0, p?.z ?? 0, halfM, p?.heading ?? 0)
        if (!p || halfM === 0) return
        west = Math.min(west, p.x); east = Math.max(east, p.x); north = Math.min(north, p.z); south = Math.max(south, p.z)
      })
      if (west > east) slotBox.value.set(1, 1, -1, -1)
      else slotBox.value.set(west - 60, north - 60, east + 60, south + 60)
    },
    slot: () => uniforms.slot.value.map(({ x, y, z }) => ({ x, z: y, halfM: z })),
    setCover(points, aboveM = 0) {
      uniforms.coverM.value.set(aboveM, points && !points.some(bridge.takes) ? COVER_M : 0) // 过江桥和它的匝道不揭开，不然公路缺一段
      points?.forEach(({ x, z }, i) => uniforms.cover.value[i]?.set(x, z))
    },
    detailAt: () => detail?.at ?? null,
    dispose() {
      if (isDisposed) return
      isDisposed = true
      streets3d?.dispose()
      streets3d = null
      group.removeFromParent()
      group.clear()
      for (const item of owned) item.dispose()
      owned.length = 0
      masses.length = trees.length = piers.length = 0
      detail = garden = null
    },
  }
}

/** 一个形体加上每份的数据 */
function spread(base: BufferGeometry, data: readonly (readonly [string, InstancedBufferAttribute])[], count: number, bounds: Sphere): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry()
  geometry.setIndex(base.index ?? [...Array(base.getAttribute('position').count).keys()])
  for (const name of ['position', 'normal', 'roof']) if (base.hasAttribute(name)) geometry.setAttribute(name, base.getAttribute(name))
  for (const [name, attribute] of data) geometry.setAttribute(name, attribute)
  geometry.instanceCount = count
  geometry.boundingSphere = bounds
  return geometry
}

/** 各站在哪里：沿交路的轨道按里程找。只用来定街区疏密 */
function stopSpots({ tracks }: Pick<ShanghaiNetwork, 'tracks'>, own: readonly number[], stopsM: readonly number[]): Flat[] {
  const line = own.flatMap((i) => pathPoints(tracks[i]?.points ?? [])), out: Flat[] = []
  let m = 0, next = 0
  line.forEach((p, i) => {
    const q = line[i - 1]
    if (q) m += Math.hypot(p.x - q.x, p.z - q.z)
    while (next < stopsM.length && m >= (stopsM[next] ?? Infinity) - 1) { out.push(p); next++ }
  })
  return out
}
