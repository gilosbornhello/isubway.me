import { CanvasTexture, Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Vector3, type Material, type Object3D } from 'three'
import type { VehicleData } from '../line/load.ts'
import type { Line, Name } from '../line/schema.ts'
import { contains, overlap, sweep, ticks, without, type Outline, type Quad, type Range, type Section, type TrackFrame, type Vec3 } from './frame.ts'
import { CENTRE_HEIGHT_M, finish, FLOOR_TILE_M, INNER_RADIUS_M, scatter, seam, STATION_LAMPS, type Finish, type StationMaterials } from './materials.ts'
import { boundsOf, createSurfaceMesh, drawCap, FLOOR_HEIGHT_M, loft, rectangle, SLAB_HALF_WIDTH_M, type Corner, type Loft, type Pen, type Shape } from './track-mesh.ts'

// 车站。前一半是灰盒：左侧浅色站台、停车横线和文字牌；后一半是正式车站。
// 里程、站名、降码全部取自线路包；断面尺寸为推定。

const EDGE_M = -1.6
const PLATFORM_HEIGHT_M = 1.1
const LEFT_WALL_M = -9.6
/** 右墙和顶要比隧道圆管略大，否则进站口会露出缝 */
const RIGHT_WALL_M = 2.9
const CEILING_M = 4.8
/** 站台有效长之外的端部：先平后坡，颜色较暗。车头停准时已越过站台端，左前方靠它作参照 */
const END_FLAT_M = 3
const END_M = 8
const STEP_M = 5
const RIB_EVERY_M = 10

const WALL = new Color(0x7f909d)
const CEILING = new Color(0x93a3af)
const FLOOR = new Color(0x3a444c)
const RIB = new Color(0xe2ebf1)
const PLATFORM = new Color(0xc3d0d9)
const PLATFORM_SIDE = new Color(0x667581)
const EDGE = new Color(0xffffff)
const END = new Color(0x8b9aa6)
const STOP = new Color(0xffc21a)

export interface Hall extends Range { readonly platform: Range; readonly stopM: number; readonly toleranceM: number }

export function hallsOf(line: Line): Hall[] {
  return line.stations.map(({ platformFromM, platformToM, stopM }) => ({
    fromM: platformFromM.value, toM: platformToM.value + END_M,
    platform: { fromM: platformFromM.value, toM: platformToM.value },
    stopM: stopM.value, toleranceM: line.stopToleranceM.value,
  }))
}

/** 方厅内壁：左墙、顶、右墙、右侧地面。insetM 让压在墙上的条纹浮出一点 */
const shell = (insetM: number): Outline => [
  [LEFT_WALL_M + insetM, FLOOR_HEIGHT_M], [LEFT_WALL_M + insetM, CEILING_M - insetM],
  [RIGHT_WALL_M - insetM, CEILING_M - insetM], [RIGHT_WALL_M - insetM, FLOOR_HEIGHT_M], [EDGE_M, FLOOR_HEIGHT_M - 0.01],
]

export function drawStation(quad: Quad, frame: TrackFrame, range: Range, hall: Hall): void {
  const inside = overlap(range, hall)
  if (!inside) return
  const slopeFromM = hall.platform.toM + END_FLAT_M
  const heightAt = (m: number) => PLATFORM_HEIGHT_M + (FLOOR_HEIGHT_M - PLATFORM_HEIGHT_M) * Math.max(0, m - slopeFromM) / (END_M - END_FLAT_M)

  sweep(quad, frame, inside, { stepM: STEP_M, outline: shell(0), colors: [WALL, CEILING, WALL, FLOOR] })
  for (const m of ticks(inside, RIB_EVERY_M)) {
    sweep(quad, frame, { fromM: m, toM: Math.min(m + 0.4, inside.toM) }, { stepM: 1, outline: shell(0.04), colors: [RIB, RIB, RIB] })
  }

  // 平段和坡段分开画，折线才正好落在变坡处
  const ends = [{ fromM: hall.platform.toM, toM: slopeFromM }, { fromM: slopeFromM, toM: hall.toM }].flatMap((part) => overlap(inside, part) ?? [])
  const platform = overlap(inside, hall.platform)
  const deck = (m: number): Outline => [[EDGE_M, FLOOR_HEIGHT_M], [EDGE_M, heightAt(m)], [LEFT_WALL_M, heightAt(m)]]
  const edge = (m: number): Outline => [[EDGE_M, heightAt(m) + 0.01], [EDGE_M - 0.3, heightAt(m) + 0.01]]
  if (platform) {
    sweep(quad, frame, platform, { stepM: STEP_M, outline: deck, colors: [PLATFORM_SIDE, PLATFORM] })
    sweep(quad, frame, platform, { stepM: STEP_M, outline: edge, colors: [EDGE] })
  }
  for (const end of ends) {
    sweep(quad, frame, end, { stepM: STEP_M, outline: deck, colors: [PLATFORM_SIDE, END] })
    sweep(quad, frame, end, { stepM: STEP_M, outline: edge, colors: [RIB] })
  }

  if (contains(range, hall.fromM)) {
    const { place } = frame.at(hall.fromM)
    quad(place(LEFT_WALL_M, FLOOR_HEIGHT_M), place(EDGE_M, FLOOR_HEIGHT_M), place(EDGE_M, PLATFORM_HEIGHT_M), place(LEFT_WALL_M, PLATFORM_HEIGHT_M), PLATFORM_SIDE)
  }
  if (contains(range, hall.stopM)) drawStopLine(quad, frame, hall, heightAt)
}

/** 横线宽度正好是允许误差：车头压在线内就是停准。从站台经地面一直画到右墙和顶 */
function drawStopLine(quad: Quad, frame: TrackFrame, { stopM, toleranceM }: Hall, heightAt: (m: number) => number): void {
  const range = { fromM: stopM - toleranceM, toM: stopM + toleranceM }
  const across = (m: number): Outline => [[LEFT_WALL_M, heightAt(m) + 0.02], [EDGE_M + 0.01, heightAt(m) + 0.02], [EDGE_M + 0.01, FLOOR_HEIGHT_M]]
  sweep(quad, frame, range, { stepM: 1, outline: across, colors: [STOP, STOP] })
  sweep(quad, frame, range, { stepM: 1, outline: [[-SLAB_HALF_WIDTH_M, -0.14], [SLAB_HALF_WIDTH_M, -0.14]], colors: [STOP], onTrack: true })
  sweep(quad, frame, range, { stepM: 1, outline: shell(0.06).slice(1, 4), colors: [STOP, STOP] })
}

export interface Sign { readonly mesh: Mesh<PlaneGeometry, MeshBasicMaterial>; readonly atM: number }
export interface Signs { readonly list: readonly Sign[]; dispose(): void }

interface Plate { readonly text: string; readonly widthM: number; readonly heightM: number; readonly lateral: number; readonly height: number; readonly isRound?: boolean }
/** 右侧标牌的位置：在车体之外、圆管之内 */
const RIGHT_PLATE = { widthM: 0.9, heightM: 0.8, lateral: 1.97, height: 2.55 }

export interface SignOptions {
  /** 站中心那块悬空的站名。正式车站另有挂牌，不要它 */
  readonly hasNames?: boolean
}
/** 站前标、站名和限速牌，全部正对来车 */
export function createSigns(line: Line, { hasNames = true }: SignOptions = {}): Signs {
  const plane = new PlaneGeometry(1, 1)
  const materials = new Map<string, MeshBasicMaterial>()
  const add = (name: string, atM: number, plate: Plate): Sign => {
    const key = `${plate.isRound ? '圆' : '方'}${plate.text}`
    const material = materials.get(key) ?? new MeshBasicMaterial({ map: paint(plate), transparent: true, toneMapped: false })
    materials.set(key, material)
    const mesh = new Mesh(plane, material)
    mesh.name = name
    mesh.scale.set(plate.widthM, plate.heightM, 1)
    mesh.userData = { lateral: plate.lateral, height: plate.height }
    return { mesh, atM }
  }

  const { value: blocks } = line.blocks
  const list = [
    ...line.stations.flatMap(({ id, name, centreM, stopM }) => [
      ...(hasNames ? [add(`name-${id}`, centreM.value, { text: name.zh, widthM: 3.4, heightM: 1, lateral: -4.2, height: 3.5 })] : []),
      ...line.stationMarkersM.value.map((marker) => add(`marker-${id}-${marker}`, stopM.value - marker, { ...RIGHT_PLATE, text: String(marker) })),
    ]),
    ...blocks.flatMap(({ fromM, clearCodeKmh }, i) => clearCodeKmh < (blocks[i - 1]?.clearCodeKmh ?? 0)
      ? [add(`code-${fromM}-${clearCodeKmh}`, fromM, { ...RIGHT_PLATE, widthM: 0.8, text: String(clearCodeKmh), isRound: true })]
      : []),
  ]
  return {
    list: list.filter(({ atM }) => atM >= line.alignment.fromM),
    dispose() {
      plane.dispose()
      for (const material of materials.values()) {
        material.map?.dispose()
        material.dispose()
      }
    },
  }
}

export function placeSign({ mesh, atM }: Sign, frame: TrackFrame, origin: { x: number; y: number; z: number }): void {
  const section = frame.at(atM)
  const { lateral, height } = mesh.userData as { lateral: number; height: number }
  const [x, y, z] = section.place(lateral, height)
  mesh.position.set(x - origin.x, y - origin.y, z - origin.z)
  mesh.rotation.y = -section.heading
}

function paint({ text, widthM, heightM, isRound = false }: Plate): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.height = 256
  canvas.width = Math.round(256 * widthM / heightM)
  const { width, height } = canvas
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器不支持二维画布')
  context.lineWidth = 14
  context.strokeStyle = context.fillStyle = '#12181d'
  context.beginPath()
  if (isRound) context.arc(width / 2, height / 2, height / 2 - 8, 0, 2 * Math.PI)
  else context.rect(7, 7, width - 14, height - 14)
  context.save()
  context.fillStyle = '#f4f8fa'
  context.fill()
  context.restore()
  context.stroke()
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = `bold ${isRound ? 140 : 160}px system-ui, sans-serif`
  context.fillText(text, width / 2, height / 2 + 8, width - 40)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

// ---- 正式车站：布局 ----
// 真实装修的颜色、立柱、楼梯和长椅位置都没有资料（docs/03 第 6 节待实地核对），以下全是中性方案。

/** 岛式站台有公开来源；宽度、层高和对面轨道的位置为推定。面向行车方向，本方向轨道在站台右边 */
export const ISLAND = { edgeM: EDGE_M, farEdgeM: -11.2, farTrackM: -12.8, farWallM: -15.7, middleM: -6.4, heightM: PLATFORM_HEIGHT_M, ceilingM: 4.3 } as const

export interface Scheme {
  /** 灯色，红绿蓝的比例 */
  readonly tint: readonly [number, number, number]
  readonly column: { readonly isRound: boolean; readonly everyM: number; readonly laterals: readonly number[]; readonly halfM: number }
  /** 灯带每隔 everyM 亮 lengthM；两者相等就是连着的一条 */
  readonly lamp: { readonly everyM: number; readonly lengthM: number }
}
/** 三种中性样式，只用灯色和立柱排列区分，不代表哪座真实车站。车站按次序轮着用 */
const SCHEMES: readonly Scheme[] = [
  { tint: [1, 0.83, 0.62], column: { isRound: false, everyM: 9, laterals: [-4, -8.8], halfM: 0.3 }, lamp: { everyM: 6, lengthM: 6 } },
  { tint: [1, 0.97, 0.91], column: { isRound: true, everyM: 12, laterals: [ISLAND.middleM], halfM: 0.42 }, lamp: { everyM: 3, lengthM: 2.3 } },
  { tint: [0.82, 0.94, 1], column: { isRound: true, everyM: 7.5, laterals: [-4, -8.8], halfM: 0.2 }, lamp: { everyM: 1.5, lengthM: 1.05 } },
]

export interface Column { readonly m: number; readonly lateral: number; readonly halfM: number }
/** 站台上占一块地方的东西，沿线路方向摆 */
export interface Footprint extends Range { readonly lateral: number; readonly halfWidthM: number }
export interface Stair extends Footprint {
  readonly footM: number
  /** 往哪个方向上：1 是行车方向 */
  readonly rise: 1 | -1
  /** 吊顶在这一段开洞，往上通到站厅 */
  readonly hole: Range
}
export interface StationPlan extends Hall {
  readonly index: number
  readonly id: string
  readonly name: Name
  /** 列车开往哪里，照线路包 */
  readonly direction: string
  /** 装修没有资料，一律是中性方案 */
  readonly isNeutral: true
  readonly scheme: Scheme
  readonly columns: readonly Column[]
  readonly stairs: readonly Stair[]
  readonly benches: readonly Footprint[]
}

const STEP_COUNT = 30
const STEP_RUN_M = 0.3
const STEP_RISE_M = 0.16
const STAIR_HALF_WIDTH_M = 1.9
/** 走到这里头顶不足 2.3 m，吊顶要让开 */
const HOLE_FROM_FOOT_M = 1.7
const BENCH_LENGTH_M = 2.4
const BENCH_HALF_WIDTH_M = 0.26

function planStair(footM: number, rise: 1 | -1): Stair {
  const topM = footM + rise * STEP_COUNT * STEP_RUN_M, holeM = footM + rise * HOLE_FROM_FOOT_M
  const between = (a: number, b: number): Range => ({ fromM: Math.min(a, b), toM: Math.max(a, b) })
  return { ...between(footM, topM), footM, rise, hole: between(holeM, topM), lateral: ISLAND.middleM, halfWidthM: STAIR_HALF_WIDTH_M }
}

/** 两件东西的平面投影是否碰到，四周各留 gapM */
export const isClear = (a: Footprint, b: Footprint, gapM: number): boolean =>
  a.toM + gapM <= b.fromM || b.toM + gapM <= a.fromM || Math.abs(a.lateral - b.lateral) >= a.halfWidthM + b.halfWidthM + gapM
export const footprintOf = ({ m, lateral, halfM }: Column): Footprint => ({ fromM: m - halfM, toM: m + halfM, lateral, halfWidthM: halfM })

export function planStations(line: Line): StationPlan[] {
  return hallsOf(line).map((hall, index) => {
    const station = line.stations[index], scheme = SCHEMES[index % SCHEMES.length]
    if (!station || !scheme) throw new Error('车站和方厅对不上')
    if (station.doorSide.value !== 'left') throw new Error(`${station.name.zh}：只会画左侧站台`)
    const { fromM, toM } = hall.platform, { everyM, laterals, halfM } = scheme.column
    // 都朝着列车的方向上楼：进站时迎面看到一座，停下后往回看又是一座
    const stairs = [planStair(fromM + 40, 1), planStair(toM - 36, -1)]
    const rows = Array.from({ length: Math.floor((toM - fromM - 10) / everyM) + 1 }, (_, i) => fromM + 5 + i * everyM)
    const columns = rows.flatMap((m) => laterals.map((lateral): Column => ({ m, lateral, halfM }))).filter((column) => stairs.every((stair) => isClear(footprintOf(column), stair, 0.2)))
    const benches = Array.from({ length: 8 }, (_, i) => {
      // 摆在前后两根柱子的正中
      const middleM = fromM + 5 + (Math.floor((12 + i * 22) / everyM) + 0.5) * everyM
      return { fromM: middleM - BENCH_LENGTH_M / 2, toM: middleM + BENCH_LENGTH_M / 2, lateral: ISLAND.middleM, halfWidthM: BENCH_HALF_WIDTH_M }
    }).filter((bench) => bench.toM < toM - 3 && stairs.every((stair) => isClear(bench, stair, 1)))
    return { ...hall, index, id: station.id, name: station.name, direction: line.direction.zh, isNeutral: true, scheme, columns, stairs, benches }
  })
}

// ---- 正式车站：结构 ----

const STATION = {
  // 墙板背后的底，只从板缝里露出来
  backing: seam(0x23282a, 0.9, 0.02), railSide: finish(0x23282a, 0.9), plinth: finish(0x3b4244, 0.6), trackCeiling: finish(0x4d5456, 0.9), pit: finish(0x4b4d4b, 0.85),
  bulkhead: finish(0x9ba4a4, 0.55), ceiling: finish(0xb9bfbe, 0.7), joint: seam(0x4c5354, 0.8, 0.05), lamp: finish(0xffffff, 0.6, 0, 1), lampSide: finish(0x8e9696, 0.5),
  lip: finish(0xa9aca8, 0.6), shade: finish(0x1e2122, 0.95), column: finish(0x8f9592, 0.4), base: finish(0x3a4043, 0.4), teal: finish(0x2f9c8a, 0.4),
  tread: finish(0x8c908e, 0.6), riser: finish(0x55595a, 0.7), stairSide: finish(0xa8adab, 0.5), steel: finish(0xaab2b4, 0.32, 0.85), seat: finish(0x6b7474, 0.45),
  shaft: finish(0xc4c9c7, 0.6), upstairs: finish(0xe8ebe6, 0.7, 0, 0.35), end: finish(0x8b9291, 0.6), door: finish(0x4d5759, 0.45), dark: finish(0x050607, 1), stop: finish(0xf0b323, 0.5),
} as const
const PANELS = [finish(0xa7afae, 0.32), finish(0x9ea7a6, 0.36), finish(0xb0b7b5, 0.34)] as const
/** 地面各条的颜色乘在地砖贴图上 */
const FLOOR_TILES = { tile: finish(0xffffff, 1), stone: finish(0xdfe3e0, 1), yellow: finish(0xe2a51f, 1), studs: finish(0xc9b27a, 1), end: finish(0x8f9594, 1) } as const

/** 吊顶之间的分界：站台上方低一截，两边轨道上方是敞开的结构顶 */
const DROP = { near: -2.2, far: -10.6 } as const
const LONG_M = 1000
const SPAN_M = 5
const PIT_M = FLOOR_HEIGHT_M - 0.01

const slopeFrom = ({ platform }: Hall): number => platform.toM + END_FLAT_M
/** 站台面高度。有效长之外先平后坡，落到轨道边的地面 */
const deckHeight = (hall: Hall, m: number): number => PLATFORM_HEIGHT_M + (FLOOR_HEIGHT_M - PLATFORM_HEIGHT_M) * Math.max(0, m - slopeFrom(hall)) / (END_M - END_FLAT_M)
/** 平段和坡段分开画，折线才正好落在变坡处 */
const deckParts = (hall: Hall, range: Range): Range[] =>
  [hall.platform, { fromM: hall.platform.toM, toM: slopeFrom(hall) }, { fromM: slopeFrom(hall), toM: hall.toM }].flatMap((part) => overlap(range, part) ?? [])

/** 沿线拉一段面，不分站内外的灯影：车站的光由材质自己算 */
const pull = (pen: Pen, frame: TrackFrame, range: Range, shape: Loft): void => loft(pen, frame, range, [], { stepM: SPAN_M, ...shape })
const levelLine = (left: number, right: number, height: number): Outline => [[left, height], [right, height]]

interface Block extends Range { readonly left: number; readonly right: number; readonly bottom: number; readonly top: number }
/** 方块，四面加两头 */
function drawBox(pen: Pen, frame: TrackFrame, { fromM, toM, left, right, bottom, top }: Block, face: Finish, isOnTrack = false): void {
  loft(pen, frame, { fromM, toM }, [], { outline: rectangle(left, right, bottom, top), finishes: [face], stepM: LONG_M, onTrack: isOnTrack })
  for (const isAway of [false, true]) drawCap(pen, frame, isAway ? toM : fromM, levelLine(left, right, bottom), levelLine(left, right, top), face, { isAway, onTrack: isOnTrack })
}

/** 立着的圆柱侧面 */
function drawPillar(pen: Pen, frame: TrackFrame, { m, lateral, halfM }: Column, bottom: number, top: number, face: Finish): void {
  const SIDES_ROUND = 16, section = frame.at(m), ahead = [Math.sin(section.heading), -Math.cos(section.heading)] as const
  const right = [Math.cos(section.heading), Math.sin(section.heading)] as const
  const corner = (i: number, height: number): Corner => {
    const angle = i / SIDES_ROUND * 2 * Math.PI, across = Math.sin(angle), along = Math.cos(angle)
    const normal: Vec3 = [right[0] * across + ahead[0] * along, 0, right[1] * across + ahead[1] * along]
    const [x, y, z] = section.place(lateral, height)
    return { at: [x + normal[0] * halfM, y, z + normal[2] * halfM], normal, uv: [angle, height], light: [0, 0] }
  }
  for (let i = 0; i < SIDES_ROUND; i++) pen(corner(i + 1, bottom), corner(i, bottom), corner(i, top), corner(i + 1, top), face)
}

/** 除地面和标牌以外的全部实体 */
export function drawStructure(pen: Pen, frame: TrackFrame, range: Range, plan: StationPlan): void {
  const part = overlap(range, plan)
  if (!part) return
  drawShell(pen, frame, part)
  if (part.toM < plan.toM) drawStrap(pen, frame, part.toM, plan)
  drawCeiling(pen, frame, part, plan)
  for (const deck of deckParts(plan, part)) drawDeckSides(pen, frame, deck, plan)
  drawFarTrack(pen, frame, part)
  drawEnds(pen, frame, part, plan)
  for (const column of plan.columns) if (contains(part, column.m)) drawColumn(pen, frame, column, plan.scheme.column.isRound)
  for (const stair of plan.stairs) if (contains(part, stair.footM)) drawStair(pen, frame, stair)
  for (const bench of plan.benches) if (contains(part, bench.fromM)) drawBench(pen, frame, bench)
  if (contains(part, plan.stopM)) drawStopMark(pen, frame, plan)
}

/** 贴得很紧：顺着顶板看过去视线几乎是平的，离得远了会从它前面溜过去 */
const STRAP = { halfM: 0.1, behindM: 0.0005 } as const
/** 两段交界处，两边各自取单精度，会差几微米，偶尔漏出一个背景色的点。背后垫一圈窄条，看进去还是墙、顶和地 */
function drawStrap(pen: Pen, frame: TrackFrame, m: number, plan: StationPlan): void {
  const { backing, trackCeiling, pit, ceiling } = STATION, { farWallM, ceilingM, edgeM, farEdgeM } = ISLAND, { behindM } = STRAP, range = { fromM: m - STRAP.halfM, toM: m + STRAP.halfM }
  pull(pen, frame, range, { outline: [[RIGHT_WALL_M + behindM, PIT_M], [RIGHT_WALL_M + behindM, CEILING_M + behindM], [DROP.near, CEILING_M + behindM]], finishes: [backing, trackCeiling] })
  pull(pen, frame, range, { outline: [[DROP.far, CEILING_M + behindM], [farWallM - behindM, CEILING_M + behindM], [farWallM - behindM, PIT_M]], finishes: [trackCeiling, backing] })
  pull(pen, frame, range, { outline: levelLine(farWallM, RIGHT_WALL_M, PIT_M - behindM), finishes: [pit] })
  const middleM = ISLAND.middleM, sides = plan.stairs.some(({ hole }) => overlap(range, hole)) ? [[DROP.near, middleM + STAIR_HALF_WIDTH_M], [middleM - STAIR_HALF_WIDTH_M, DROP.far]] as const : [[DROP.near, DROP.far]] as const
  for (const [right, left] of sides) pull(pen, frame, range, { outline: levelLine(right, left, ceilingM + behindM), finishes: [ceiling] })
  pull(pen, frame, range, { outline: (at) => levelLine(farEdgeM, edgeM, deckHeight(plan, at) - behindM), finishes: [STATION.lip] })
}

const WALL_ROWS =[[0.42, 1.88], [1.9, 3.26], [3.34, 4.74]] as const
const PANEL_M = 1.5
const PANEL_GAP_M = 0.02
const PANEL_PROUD_M = 0.03

/** 两侧墙、轨道上方的顶、吊顶收边和道床两旁的地面 */
function drawShell(pen: Pen, frame: TrackFrame, part: Range): void {
  const { backing, trackCeiling, bulkhead, pit, plinth, teal } = STATION, { farWallM, ceilingM, edgeM, farEdgeM } = ISLAND
  pull(pen, frame, part, { outline: [[RIGHT_WALL_M, PIT_M], [RIGHT_WALL_M, CEILING_M], [DROP.near, CEILING_M], [DROP.near, ceilingM]], finishes: [backing, trackCeiling, bulkhead] })
  pull(pen, frame, part, { outline: [[DROP.far, ceilingM], [DROP.far, CEILING_M], [farWallM, CEILING_M], [farWallM, PIT_M], [farEdgeM + 0.5, PIT_M]], finishes: [bulkhead, trackCeiling, backing, pit] })
  pull(pen, frame, part, { outline: levelLine(edgeM - 0.5, RIGHT_WALL_M, PIT_M), finishes: [pit] })
  // 吊顶收边上朝轨道的一条灯。隧道里从圆洞望进来，先看到的是它
  for (const isNear of [true, false]) {
    const lateral = isNear ? DROP.near + 0.02 : DROP.far - 0.02, [from, to] = isNear ? [4.62, 4.48] : [4.48, 4.62]
    pull(pen, frame, part, { outline: [[lateral, from], [lateral, to]], finishes: [STATION.lamp] })
  }
  /** 从下往上是朝左的面，朝右的墙反过来 */
  const strip = (range: Range, isNear: boolean, bottom: number, top: number, face: Finish, proudM = PANEL_PROUD_M): void => {
    const lateral = isNear ? RIGHT_WALL_M - proudM : farWallM + proudM
    pull(pen, frame, range, { outline: isNear ? [[lateral, bottom], [lateral, top]] : [[lateral, top], [lateral, bottom]], finishes: [face] })
  }
  for (const isNear of [true, false]) {
    strip(part, isNear, PIT_M, 0.4, plinth)
    strip(part, isNear, 3.27, 3.33, teal)
    for (const m of [part.fromM, ...ticks(part, PANEL_M).filter((tick) => tick > part.fromM)]) {
      const column = Math.floor(m / PANEL_M + 1e-6), panel = { fromM: m, toM: Math.min((column + 1) * PANEL_M - PANEL_GAP_M, part.toM) }
      if (panel.toM <= panel.fromM) continue
      for (const [row, [bottom, top]] of WALL_ROWS.entries()) strip(panel, isNear, bottom, top, PANELS[Math.floor(scatter(column, row, isNear ? 41 : 43) * PANELS.length)] ?? PANELS[0])
    }
  }
}

const CEILING_JOINT_EVERY_M = 1.2

/** 站台上方的吊顶：板缝、灯带，楼梯上方开洞 */
function drawCeiling(pen: Pen, frame: TrackFrame, part: Range, { stairs, scheme: { lamp } }: StationPlan): void {
  const { ceilingM, middleM } = ISLAND, hole = { left: middleM - STAIR_HALF_WIDTH_M, right: middleM + STAIR_HALF_WIDTH_M }
  /** 朝下的面从右往左画 */
  const cover = (range: Range, right: number, left: number): void => {
    pull(pen, frame, range, { outline: levelLine(right, left, ceilingM), finishes: [STATION.ceiling] })
    for (const m of ticks(range, CEILING_JOINT_EVERY_M)) {
      const joint = { fromM: m, toM: Math.min(m + 0.05, range.toM) }
      if (joint.toM > joint.fromM) pull(pen, frame, joint, { outline: levelLine(right, left, ceilingM - 0.012), finishes: [STATION.joint] })
    }
    for (const lateral of STATION_LAMPS.laterals.filter((at) => at < right && at > left)) {
      const edge = STATION_LAMPS.halfWidthM, bottom = STATION_LAMPS.heightM
      for (const m of [Math.floor(range.fromM / lamp.everyM) * lamp.everyM, ...ticks(range, lamp.everyM).filter((tick) => tick > range.fromM)]) {
        const lit = overlap(range, { fromM: m, toM: m + lamp.lengthM })
        if (lit) pull(pen, frame, lit, { outline: [[lateral + edge, ceilingM], [lateral + edge, bottom], [lateral - edge, bottom], [lateral - edge, ceilingM]], finishes: [STATION.lampSide, STATION.lamp, STATION.lampSide] })
      }
    }
  }
  for (const whole of without(part, stairs.map((stair) => stair.hole))) cover(whole, DROP.near, DROP.far)
  for (const stair of stairs) {
    const open = overlap(part, stair.hole)
    if (!open) continue
    cover(open, DROP.near, hole.right)
    cover(open, hole.left, DROP.far)
    // 洞口两头，整幅的长边对着两条短边，也会差几微米
    for (const m of [stair.hole.fromM, stair.hole.toM].filter((at) => contains(part, at))) for (const [right, left] of [[DROP.near, hole.right], [hole.left, DROP.far]] as const) {
      pull(pen, frame, { fromM: m - STRAP.halfM, toM: m + STRAP.halfM }, { outline: levelLine(right, left, ceilingM + STRAP.behindM), finishes: [STATION.ceiling] })
    }
  }
}

/** 站台两侧立面：上面一道边，下面往里收，看进去是暗的 */
function drawDeckSides(pen: Pen, frame: TrackFrame, part: Range, plan: StationPlan): void {
  const { lip, shade } = STATION, { edgeM, farEdgeM } = ISLAND, UNDERCUT_M = 0.45, LIP_M = 0.2
  pull(pen, frame, part, {
    outline: (m) => [[edgeM, deckHeight(plan, m)], [edgeM, deckHeight(plan, m) - LIP_M], [edgeM - UNDERCUT_M, deckHeight(plan, m) - LIP_M], [edgeM - UNDERCUT_M, PIT_M - 0.5]], finishes: [lip, shade, shade],
  })
  pull(pen, frame, part, {
    outline: (m) => [[farEdgeM + UNDERCUT_M, PIT_M - 0.5], [farEdgeM + UNDERCUT_M, deckHeight(plan, m) - LIP_M], [farEdgeM, deckHeight(plan, m) - LIP_M], [farEdgeM, deckHeight(plan, m)]], finishes: [shade, shade, lip],
  })
}

/** 站台面，从对面边缘到这边：石边、黄线、盲道、地砖，两边对称 */
export function drawFloors(pen: Pen, frame: TrackFrame, range: Range, plan: StationPlan): void {
  const part = overlap(range, plan)
  if (!part) return
  const { stone, yellow, studs, tile, end } = FLOOR_TILES, { edgeM, farEdgeM } = ISLAND
  const near = [0.9, 0.58, 0.45, 0].map((inM) => edgeM - inM), far = [0, 0.45, 0.58, 0.9].map((inM) => farEdgeM + inM)
  for (const deck of deckParts(plan, part)) {
    const isEnd = deck.fromM >= plan.platform.toM
    pull(pen, frame, deck, {
      outline: (m) => [...far, ...near].map((lateral) => [lateral, deckHeight(plan, m), lateral] as const),
      finishes: isEnd ? [end] : [stone, yellow, studs, tile, studs, yellow, stone], tileM: FLOOR_TILE_M,
    })
  }
}

/** 对面方向的轨道，只有大形 */
function drawFarTrack(pen: Pen, frame: TrackFrame, part: Range): void {
  const { farTrackM } = ISLAND
  pull(pen, frame, part, { outline: [[farTrackM - 1.2, PIT_M], [farTrackM - 1.2, -0.18], [farTrackM + 1.2, -0.18], [farTrackM + 1.2, PIT_M]], finishes: [STATION.pit] })
  for (const side of [-1, 1]) {
    const middle = farTrackM + side * 0.7525
    pull(pen, frame, part, { outline: [[middle - 0.035, -0.18], [middle - 0.035, 0], [middle + 0.035, 0], [middle + 0.035, -0.18]], finishes: [STATION.railSide, STATION.steel, STATION.railSide] })
  }
}

const MOUTH_SIDES = 16
/** 半圈，从左到右。isTop 为上半圈 */
const mouthArc = (isTop: boolean): Outline => Array.from({ length: MOUTH_SIDES + 1 }, (_, i) => {
  const angle = i / MOUTH_SIDES * Math.PI
  return [ISLAND.farTrackM - INNER_RADIUS_M * Math.cos(angle), CENTRE_HEIGHT_M + (isTop ? 1 : -1) * INNER_RADIUS_M * Math.sin(angle)] as const
})

/** 两头的墙、设备间的门、对面隧道的洞口，和有效长尽头的栏杆 */
function drawEnds(pen: Pen, frame: TrackFrame, part: Range, plan: StationPlan): void {
  const { farWallM, edgeM, middleM } = ISLAND, { fromM, toM, platform } = plan
  // 站台的断面：从隧道里就看得到它在左边
  if (contains(part, fromM)) drawCap(pen, frame, fromM, levelLine(ISLAND.farEdgeM, edgeM, PIT_M), levelLine(ISLAND.farEdgeM, edgeM, PLATFORM_HEIGHT_M), STATION.lip)
  for (const isStart of [true, false]) {
    if (!contains(part, isStart ? fromM : toM - 0.2)) continue
    // 每层往站内浮出一点，不和后面的墙抢
    const face = (left: number, right: number, bottom: number, top: number, layer: number, look: Finish): void =>
      drawCap(pen, frame, isStart ? fromM + 0.03 * layer : toM - 0.03 * layer, levelLine(left, right, bottom), levelLine(left, right, top), look, { isAway: isStart })
    const floorM = isStart ? PLATFORM_HEIGHT_M : FLOOR_HEIGHT_M
    face(farWallM, -INNER_RADIUS_M - 0.01, PIT_M, CEILING_M, 1, STATION.end)
    face(farWallM, -INNER_RADIUS_M - 0.01, 3.27, 3.33, 2, STATION.teal)
    face(middleM - 0.6, middleM + 0.6, floorM, floorM + 2.2, 2, STATION.steel)
    face(middleM - 0.54, middleM + 0.54, floorM, floorM + 2.14, 3, STATION.door)
    drawCap(pen, frame, isStart ? fromM + 0.06 : toM - 0.06, mouthArc(false), mouthArc(true), STATION.dark, { isAway: isStart })
  }
  const fenceM = platform.toM + 0.4, FENCE = { left: ISLAND.farEdgeM + 0.3, right: -3.6 }
  if (!contains(part, fenceM)) return
  for (const height of [0.55, 1.05]) drawBox(pen, frame, { fromM: fenceM, toM: fenceM + 0.04, ...FENCE, bottom: PLATFORM_HEIGHT_M + height, top: PLATFORM_HEIGHT_M + height + 0.04 }, STATION.steel)
  for (let left = FENCE.left; left < FENCE.right; left += 1.1) drawBox(pen, frame, { fromM: fenceM, toM: fenceM + 0.04, left, right: left + 0.04, bottom: PLATFORM_HEIGHT_M, top: PLATFORM_HEIGHT_M + 1.09 }, STATION.steel)
}

function drawColumn(pen: Pen, frame: TrackFrame, column: Column, isRound: boolean): void {
  const { m, lateral, halfM } = column
  const layer = (outM: number, bottom: number, top: number, face: Finish): void => {
    const half = halfM + outM
    if (isRound) drawPillar(pen, frame, { m, lateral, halfM: half }, bottom, top, face)
    else drawBox(pen, frame, { fromM: m - half, toM: m + half, left: lateral - half, right: lateral + half, bottom, top }, face)
  }
  layer(0, PLATFORM_HEIGHT_M, ISLAND.ceilingM, STATION.column)
  layer(0.012, PLATFORM_HEIGHT_M, PLATFORM_HEIGHT_M + 0.16, STATION.base)
  layer(0.012, 3.27, 3.33, STATION.teal)
}

const BALUSTRADE_HEIGHT_M = 0.95
const SHAFT_TOP_M = 8

function drawStair(pen: Pen, frame: TrackFrame, { footM, rise, hole, fromM, toM, lateral, halfWidthM }: Stair): void {
  const left = lateral - halfWidthM, right = lateral + halfWidthM, isDown = rise < 0
  const lineAt = (m: number) => PLATFORM_HEIGHT_M + Math.abs(m - footM) / STEP_RUN_M * STEP_RISE_M
  for (let i = 0; i < STEP_COUNT; i++) {
    const nearM = footM + rise * i * STEP_RUN_M, farM = nearM + rise * STEP_RUN_M, bottom = PLATFORM_HEIGHT_M + i * STEP_RISE_M, top = bottom + STEP_RISE_M
    drawCap(pen, frame, nearM, levelLine(left, right, bottom), levelLine(left, right, top), STATION.riser, { isAway: isDown })
    loft(pen, frame, { fromM: Math.min(nearM, farM), toM: Math.max(nearM, farM) }, [], {
      outline: [[left, PLATFORM_HEIGHT_M], [left, top], [right, top], [right, PLATFORM_HEIGHT_M]], finishes: [STATION.stairSide, STATION.tread, STATION.stairSide], stepM: LONG_M,
    })
  }
  const topM = isDown ? fromM : toM
  drawCap(pen, frame, topM, levelLine(left, right, PLATFORM_HEIGHT_M), levelLine(left, right, ISLAND.ceilingM), STATION.stairSide, { isAway: !isDown })
  for (const at of [left, right - 0.06]) {
    const rail = (lowM: number, highM: number, proudM: number) => (m: number) => rectangle(at - proudM, at + 0.06 + proudM, lineAt(m) + lowM, lineAt(m) + highM)
    loft(pen, frame, { fromM, toM }, [], { outline: rail(0, BALUSTRADE_HEIGHT_M, 0), finishes: [STATION.stairSide], stepM: LONG_M })
    loft(pen, frame, { fromM, toM }, [], { outline: rail(BALUSTRADE_HEIGHT_M, BALUSTRADE_HEIGHT_M + 0.06, 0.015), finishes: [STATION.steel], stepM: LONG_M })
    drawCap(pen, frame, footM, levelLine(at, at + 0.06, PLATFORM_HEIGHT_M), levelLine(at, at + 0.06, PLATFORM_HEIGHT_M + BALUSTRADE_HEIGHT_M), STATION.stairSide, { isAway: isDown })
  }
  // 洞口四壁朝里，上面是站厅透下来的光
  pull(pen, frame, hole, { outline: [[right, ISLAND.ceilingM], [right, SHAFT_TOP_M], [left, SHAFT_TOP_M], [left, ISLAND.ceilingM]], finishes: [STATION.shaft, STATION.upstairs, STATION.shaft] })
  for (const isStart of [true, false]) {
    const isTop = isStart === isDown
    drawCap(pen, frame, isStart ? hole.fromM : hole.toM, levelLine(left, right, isTop ? lineAt(topM) : ISLAND.ceilingM), levelLine(left, right, SHAFT_TOP_M), isTop ? STATION.upstairs : STATION.shaft, { isAway: isStart })
  }
}

function drawBench(pen: Pen, frame: TrackFrame, { fromM, toM, lateral, halfWidthM }: Footprint): void {
  const left = lateral - halfWidthM, right = lateral + halfWidthM, seatM = PLATFORM_HEIGHT_M + 0.42
  // 三个座位，中间留缝
  const seat = (toM - fromM) / 3
  for (let i = 0; i < 3; i++) drawBox(pen, frame, { fromM: fromM + i * seat + 0.02, toM: fromM + (i + 1) * seat - 0.02, left, right, bottom: seatM, top: seatM + 0.045 }, STATION.seat)
  for (const m of [fromM + 0.3, toM - 0.36]) drawBox(pen, frame, { fromM: m, toM: m + 0.06, left: left + 0.05, right: right - 0.05, bottom: PLATFORM_HEIGHT_M, top: seatM }, STATION.steel)
}

/** 停车位置：站台边、道床和右墙各一段黄色，宽度正好是允许误差 */
function drawStopMark(pen: Pen, frame: TrackFrame, plan: StationPlan): void {
  const range = { fromM: plan.stopM - plan.toleranceM, toM: plan.stopM + plan.toleranceM }, { edgeM } = ISLAND
  loft(pen, frame, range, [], { outline: (m) => levelLine(edgeM - 1.2, edgeM, deckHeight(plan, m) + 0.012), finishes: [STATION.stop], stepM: LONG_M })
  loft(pen, frame, range, [], { outline: levelLine(-SLAB_HALF_WIDTH_M, SLAB_HALF_WIDTH_M, -0.165), finishes: [STATION.stop], stepM: LONG_M, onTrack: true })
  loft(pen, frame, range, [], { outline: [[RIGHT_WALL_M - 0.05, 0.42], [RIGHT_WALL_M - 0.05, 3.26]], finishes: [STATION.stop], stepM: LONG_M })
}

// ---- 正式车站：标牌 ----
// 全部自绘：深底浅字加青绿圆标，不仿任何运营方的标志、字体和版式。

export interface SignCell {
  /** 在底图上的范围，左、上、右、下，0..1，第 0 行在上 */
  readonly box: readonly [number, number, number, number]
  readonly words: readonly string[]
  readonly arrow: 'left' | 'right' | 'up' | null
  /** 圆标里的字；没有圆标为 null */
  readonly badge: string | null
}
const ATLAS_PX = 1024
/** 每块牌都是 4:1 */
const SIGN_RATIO = 4

/** 底图上的格子：先是各站站名，再是两个方向和出口 */
export function signCells({ stations, name, direction }: Line): SignCell[] {
  const badge = /\d+/.exec(name.zh)?.[0] ?? null
  const at = (left: number, top: number, height: number): SignCell['box'] => [left / ATLAS_PX, top / ATLAS_PX, (left + height * SIGN_RATIO) / ATLAS_PX, (top + height) / ATLAS_PX]
  const nameHeight = Math.min(256, Math.floor(768 / stations.length))
  return [
    ...stations.map((station, i): SignCell => ({ box: at(0, i * nameHeight, nameHeight), words: [station.name.zh, station.name.en], arrow: null, badge })),
    { box: at(0, 768, 128), words: [direction.zh], arrow: 'right', badge },
    { box: at(512, 768, 128), words: [direction.zh], arrow: 'left', badge },
    { box: at(0, 896, 128), words: ['出口', 'Exit'], arrow: 'up', badge: null },
  ]
}

export interface Board {
  readonly kind: 'name' | 'direction' | 'exit'
  readonly m: number
  readonly lateral: number
  readonly bottomM: number
  readonly widthM: number
  readonly heightM: number
  /** hung 吊在顶上、正对来车方向；wall 贴在轨道外侧的墙上 */
  readonly mount: 'hung' | 'wall'
  /** 格子序号。back 是背面，贴墙的没有 */
  readonly front: number
  readonly back: number | null
}

const BOARD_HALF_THICK_M = 0.04

export function boardsOf({ index, platform: { fromM, toM }, scheme, stairs }: StationPlan): Board[] {
  const { everyM } = scheme.column, count = SCHEMES.length
  /** 挂在两根柱子正中 */
  const midBay = (m: number) => fromM + 5 + (Math.floor((m - fromM - 5) / everyM) + 0.5) * everyM
  const hung = (kind: Board['kind'], m: number, lateral: number, bottomM: number, widthM: number, front: number, back: number): Board =>
    ({ kind, m, lateral, bottomM, widthM, heightM: widthM / SIGN_RATIO, mount: 'hung', front, back })
  const onWall = (m: number, lateral: number, bottomM: number, widthM: number): Board => ({ kind: 'name', m, lateral, bottomM, widthM, heightM: widthM / SIGN_RATIO, mount: 'wall', front: index, back: null })
  return [
    ...[20, 78, 130, 174].map((at) => hung('name', midBay(fromM + at), -4, 3.4, 2.6, index, index)),
    ...[36, 100, 154].map((at) => hung('direction', midBay(fromM + at), -4, 3.5, 2.2, count, count + 1)),
    ...stairs.map(({ footM, rise, lateral }) => hung('exit', footM - rise * 0.5, lateral, 3.55, 2, count + 2, count + 2)),
    ...ticks({ fromM: fromM + 6, toM: toM - 6 }, 24).flatMap((m) => [onWall(m, RIGHT_WALL_M - 0.05, 2.1, 2.4), onWall(m + 6, ISLAND.farWallM + 0.05, 2, 3.2)]),
  ]
}

/** 挂牌的外壳和吊杆 */
export function drawBoards(pen: Pen, frame: TrackFrame, range: Range, plan: StationPlan): void {
  for (const { m, lateral, bottomM, widthM, heightM, mount } of boardsOf(plan)) {
    if (mount === 'wall' || !contains(range, m)) continue
    const left = lateral - widthM / 2, right = lateral + widthM / 2, top = bottomM + heightM
    drawBox(pen, frame, { fromM: m - BOARD_HALF_THICK_M, toM: m + BOARD_HALF_THICK_M, left: left - 0.03, right: right + 0.03, bottom: bottomM - 0.03, top: top + 0.03 }, STATION.base)
    for (const at of [left + 0.3, right - 0.3]) drawBox(pen, frame, { fromM: m - 0.015, toM: m + 0.015, left: at - 0.015, right: at + 0.015, bottom: top, top: ISLAND.ceilingM }, STATION.steel)
  }
}

/** 牌面。每面一个四边形，字的左右按看的人算 */
export function drawSigns(pen: Pen, frame: TrackFrame, range: Range, plan: StationPlan, cells: readonly SignCell[]): void {
  for (const { m, lateral, bottomM, widthM, heightM, mount, front, back } of boardsOf(plan)) {
    if (!contains(range, m)) continue
    const section = frame.at(m), right: Vec3 = [Math.cos(section.heading), 0, Math.sin(section.heading)], ahead: Vec3 = [Math.sin(section.heading), 0, -Math.cos(section.heading)]
    const [x, y, z] = section.place(lateral, bottomM)
    /** across 是看的人的右手边，normal 朝着看的人 */
    const face = (across: Vec3, normal: Vec3, cell: number, offM: number): void => {
      const box = cells[cell]?.box
      if (!box) throw new RangeError(`没有第 ${cell} 格`)
      const corner = (side: 0 | 1, up: 0 | 1): Corner => {
        const alongM = (side - 0.5) * widthM
        return {
          at: [x + across[0] * alongM + normal[0] * offM, y + up * heightM, z + across[2] * alongM + normal[2] * offM],
          normal, uv: [box[side === 0 ? 0 : 2], box[up === 1 ? 1 : 3]], light: [0, 0],
        }
      }
      pen(corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1), FLOOR_TILES.tile)
    }
    const flip = ([a, b, c]: Vec3): Vec3 => [-a, -b, -c]
    if (mount === 'wall') {
      if (lateral > 0) face(flip(ahead), flip(right), front, 0)
      else face(ahead, right, front, 0)
      continue
    }
    face(right, flip(ahead), front, BOARD_HALF_THICK_M + 0.012)
    if (back !== null) face(flip(right), ahead, back, BOARD_HALF_THICK_M + 0.012)
  }
}

/** 全部标牌画在一张底图上。用浏览器自带的系统字 */
export function paintSigns(cells: readonly SignCell[]): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = ATLAS_PX
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器不支持二维画布')
  const font = (weight: number, px: number) => `${weight} ${px}px system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif`
  for (const { box: [left, top, right, bottom], words: [main = '', sub], arrow, badge } of cells) {
    const x = left * ATLAS_PX, y = top * ATLAS_PX, width = (right - left) * ATLAS_PX, height = (bottom - top) * ATLAS_PX
    context.fillStyle = '#16201f'
    context.fillRect(x, y, width, height)
    context.fillStyle = '#45b7a4'
    context.fillRect(x, y + height * 0.94, width, height * 0.06)
    context.textBaseline = 'middle'
    let textX = x + height * 0.4
    if (badge !== null) {
      context.beginPath()
      context.arc(x + height * 0.62, y + height * 0.47, height * 0.3, 0, 2 * Math.PI)
      context.fill()
      context.fillStyle = '#16201f'
      context.textAlign = 'center'
      context.font = font(700, height * 0.42)
      context.fillText(badge, x + height * 0.62, y + height * 0.49)
      textX = x + height * 1.12
    }
    context.fillStyle = '#f0f4f2'
    context.textAlign = 'left'
    const room = x + width - textX - height * (arrow ? 1 : 0.2)
    context.font = font(600, height * (sub ? 0.42 : 0.4))
    context.fillText(main, textX, y + height * (sub ? 0.36 : 0.48), room)
    if (sub) {
      context.fillStyle = '#b9c6c3'
      context.font = font(400, height * 0.19)
      context.fillText(sub, textX, y + height * 0.74, room)
    }
    if (arrow) drawArrow(context, x + width - height * 0.55, y + height * 0.47, height * 0.26, { up: 0, right: 1, left: -1 }[arrow] * Math.PI / 2)
  }
  const texture = new CanvasTexture(canvas)
  texture.flipY = false // 第 0 行就是 v = 0
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

/** 朝上的箭头，再转 angle */
function drawArrow(context: CanvasRenderingContext2D, x: number, y: number, size: number, angle: number): void {
  context.save()
  context.translate(x, y)
  context.rotate(angle)
  context.strokeStyle = '#f0f4f2'
  context.lineWidth = size * 0.3
  context.beginPath()
  context.moveTo(0, size)
  context.lineTo(0, -size * 0.8)
  context.moveTo(-size * 0.75, -size * 0.1)
  context.lineTo(0, -size * 0.85)
  context.lineTo(size * 0.75, -size * 0.1)
  context.stroke()
  context.restore()
}

// ---- 靠站的列车 ----
// 编组、车长、全长、宽和高取自车辆包。8 节合计比全长短 2.82 m，原因未核，资料没说差在哪一头；
// 车体居中放置只是画面上的推定，不改全长、停车点和物理。

/** doorsPerCar 是每节每侧几扇客门，不给就按 A 型车 */
export type VehicleShape = Pick<VehicleData, 'formation' | 'carLengthM' | 'lengthM' | 'widthM' | 'heightM'> & { /** 走 T 形导轨梁的高速磁浮 */ readonly isBeam?: true; readonly doorsPerCar?: number; /** 客门净宽，不给就是 1.4 m */ readonly doorWidthM?: number; /** 同一节车相邻两扇客门的中心距，不给就均分 */ readonly doorGapM?: number; /** 前后两节的同一扇门离多远。给了，门从车头起一节一节地数，不管车有几节 */ readonly carPitchM?: number; /** 头尾车靠司机室的那一扇不设 */ readonly isCabDoorless?: true; /** 车厢之间不贯通 */ readonly isSplit?: true; /** 几列连着开，每列两头都有司机室。不给就是一列 */ readonly units?: number }
/** frontM、rearM 从车头里程往后量，两端含车钩 */
export interface Car { readonly kind: string; readonly frontM: number; readonly rearM: number; readonly cab: 'front' | 'rear' | null }
export interface TrainLayout {
  readonly bodyFrontM: number
  readonly bodyRearM: number
  readonly cars: readonly Car[]
  /** 左侧各客门正中在车头后多远，由前到后 */
  readonly doors: readonly number[]
}

/** 客门：每节每侧 5 个，净宽 1.4 m，按 A 型车常见布置推定，车辆包里没有这几项 */
const DOORS_PER_CAR = 5
export const DOOR = { widthM: 1.4, leafM: 0.72, slideM: 0.7, bottomM: 1.12, topM: 3 } as const
export type Door = Readonly<Record<keyof typeof DOOR, number>>
/** 这种车的客门。门扇比半个门洞宽 2 cm，全开时让出整个门洞 */
export const doorOf = ({ doorWidthM: widthM }: Pick<VehicleShape, 'doorWidthM'>): Door => (widthM ? { ...DOOR, widthM, leafM: widthM / 2 + 0.02, slideM: widthM / 2 } : DOOR)
/** 司机室占去的长度，推定。正好让头车和中间车的门距相同 */
const CAB_M = 1.6
/** 长短车共用站台门的线，头尾两节的门要和中间几节摆得一样，司机室只剩这么长。推定 */
const SHARED_CAB_M = 1

const saloonOf = ({ frontM, rearM, cab }: Car, cabM = CAB_M): { readonly frontM: number; readonly rearM: number } =>
  ({ frontM: frontM + (cab === 'front' ? cabM : 0), rearM: rearM - (cab === 'rear' ? cabM : 0) })
const doorsOf = (car: Car, { doorsPerCar: count = DOORS_PER_CAR, doorGapM, carPitchM, isCabDoorless }: Pick<VehicleShape, 'doorsPerCar' | 'doorGapM' | 'carPitchM' | 'isCabDoorless'>): number[] => {
  const bodyM = (car.frontM + car.rearM) / 2, middleM = carPitchM ? (Math.floor(bodyM / carPitchM) + 0.5) * carPitchM : bodyM
  // 只知道门距的车，门照车体正中对称排，推定
  if (doorGapM) return Array.from({ length: count }, (_, i) => middleM + (i - (count - 1) / 2) * doorGapM).slice(isCabDoorless && car.cab === 'front' ? 1 : 0, isCabDoorless && car.cab === 'rear' ? -1 : count)
  const { frontM, rearM } = saloonOf(car), everyM = (rearM - frontM) / count
  return Array.from({ length: count }, (_, i) => frontM + (i + 0.5) * everyM)
}

export function layoutTrain({ formation, carLengthM, lengthM, units = 1, ...own }: VehicleShape): TrainLayout {
  const lengths = formation.map((kind) => {
    const carM = carLengthM[kind]
    if (carM === undefined) throw new Error(`车辆包里没有 ${kind} 的车长`)
    return carM
  })
  // 连着开的两列之间，也像两头一样各让出一个前脸
  const perUnit = formation.length / units, carsM = lengths.reduce((sum, carM) => sum + carM, 0), bodyFrontM = (lengthM - carsM) / 2 / units, bodyM = carsM + (units - 1) * 2 * bodyFrontM
  // 门照固定间隔排的车，车身也在同样的间隔处分节：中间几节一模一样，门洞才和门扇对得上；前脸只从两头那节里扣
  const { carPitchM } = own
  let atM = bodyFrontM
  const cars = formation.map((kind, i): Car => {
    const isFirst = i % perUnit === 0, isLast = i % perUnit === perUnit - 1
    if (isFirst && i > 0) atM += 2 * bodyFrontM
    const frontM = carPitchM ? i * carPitchM + (isFirst ? bodyFrontM : 0) : atM
    atM += lengths[i] ?? 0
    return { kind, frontM, rearM: carPitchM && i < formation.length - 1 ? (i + 1) * carPitchM - (isLast ? bodyFrontM : 0) : atM, cab: isFirst ? 'front' : isLast ? 'rear' : null }
  })
  return { bodyFrontM, bodyRearM: bodyFrontM + bodyM, cars, doors: cars.flatMap((car) => doorsOf(car, own)) }
}

/** 整列车的漆面。车外近景也用这一套，不另配颜色 */
export const TRAIN = {
  body: finish(0x434b4f, 0.34, 0.35), leaf: finish(0x525b5f, 0.32, 0.35), teal: finish(0x2f9c8a, 0.4), under: finish(0x141718, 0.9), roof: finish(0x33393c, 0.6), glass: finish(0x0d1213, 0.08),
  floor: finish(0x6f7573, 0.5, 0, 0.18), inside: finish(0xc9cecb, 0.5, 0, 0.3), ceiling: finish(0xd9dcd8, 0.6, 0, 0.45), light: finish(0xffffff, 0.6, 0, 1), seat: finish(0x6d7a80, 0.5, 0, 0.25), pole: finish(0xb9c0c2, 0.3, 0.6, 0.12),
} as const
/** 车身各处离轨面的高度，推定 */
const SKIN = { lineM: 1.5, lineTopM: 1.555, sillM: 1.95, headM: 2.82, eavesM: 3.12 } as const
/** 车体下沿离轨面。钢轮车只比地板低一点，底下露出转向架和设备；胶轮车裙板垂得低。推定 */
export const skirtOf = ({ isTyred = false }: { readonly isTyred?: boolean }): number => (isTyred ? 0.36 : 0.88)
/** 车端缩进这么多，两节之间留出风挡 */
const CAR_GAP_M = 0.25
const DOOR_OFFSET_M = 0.03

/** 车自己的坐标：里程 0 在车中，往前为正。扫掠工具照样能用 */
const LOCAL_FRAME: TrackFrame = {
  fromM: -LONG_M, toM: LONG_M,
  at(m) {
    const place = (lateral: number, height: number): Vec3 => [lateral, height, -m]
    return { x: 0, y: 0, z: -m, heading: 0, cant: 0, slope: 0, place, placeOnTrack: place }
  },
}

/** 一节车。左侧是真的门洞，看得进车厢；门扇另画。右侧站台门常闭，画成整面 */
export function drawCar(pen: Pen, car: Car, vehicle: Pick<VehicleShape, 'widthM' | 'heightM' | 'doorsPerCar' | 'doorWidthM' | 'doorGapM' | 'carPitchM' | 'isCabDoorless' | 'isSplit'> & { readonly isTyred?: boolean }): void {
  const { widthM, heightM, isTyred } = vehicle, door = doorOf(vehicle)
  const half = widthM / 2, halfM = (car.rearM - car.frontM) / 2, middleM = (car.rearM + car.frontM) / 2, inner = half - 0.09
  const toLocal = (behindM: number) => middleM - behindM
  const whole = { fromM: -halfM + (car.cab === 'rear' ? 0 : CAR_GAP_M), toM: halfM - (car.cab === 'front' ? 0 : CAR_GAP_M) }
  const run = (range: Range, outline: Shape, finishes: readonly Finish[]): void => loft(pen, LOCAL_FRAME, range, [], { outline, finishes, stepM: LONG_M })
  /** 左侧外皮：从下往上，正面朝左 */
  const skin = (range: Range, bottom: number, top: number, face: Finish): void => run(range, [[-half, bottom], [-half, top]], [face])
  const { body, teal, under, roof, glass, floor, inside, ceiling, light, seat, pole } = TRAIN, { lineM, lineTopM, sillM, headM, eavesM } = SKIN, skirtM = skirtOf(isTyred === undefined ? {} : { isTyred })

  const holes = doorsOf(car, vehicle).map((doorM): Range => ({ fromM: toLocal(doorM) - door.widthM / 2, toM: toLocal(doorM) + door.widthM / 2 }))
  skin(whole, skirtM, door.bottomM, body)
  skin(whole, door.topM, eavesM, body)
  for (const wall of without(whole, holes)) {
    skin(wall, door.bottomM, lineM, body)
    skin(wall, lineM, lineTopM, teal)
    skin(wall, lineTopM, sillM, body)
    skin(wall, headM, door.topM, body)
    const isBetweenDoors = holes.some(({ toM }) => toM === wall.fromM) && holes.some(({ fromM }) => fromM === wall.toM)
    const windows = isBetweenDoors ? [{ fromM: wall.fromM + 0.62, toM: wall.toM - 0.62 }] : []
    for (const pier of without(wall, windows)) skin(pier, sillM, headM, body)
  }
  // 车顶从左往右；右侧从上往下
  run(whole, [[-half, eavesM], [-half + 0.14, 3.46], [-half + 0.55, heightM - 0.09], [0, heightM], [half - 0.55, heightM - 0.09], [half - 0.14, 3.46], [half, eavesM]], [body, roof, roof, roof, roof, body])
  run(whole, [[half, eavesM], [half, headM], [half, sillM], [half, lineTopM], [half, lineM], [half, skirtM]], [body, glass, body, teal, body])
  run({ fromM: whole.fromM + 0.6, toM: whole.toM - 0.6 }, rectangle(-half + 0.25, half - 0.25, skirtM - 0.24, skirtM + 0.02), [under])
  for (const isAway of [false, true]) {
    const at = isAway ? whole.toM : whole.fromM, isCab = car.cab === (isAway ? 'front' : 'rear')
    drawCap(pen, LOCAL_FRAME, at, levelLine(-half, half, skirtM), levelLine(-half, half, eavesM), body, { isAway })
    if (isCab) drawCap(pen, LOCAL_FRAME, at, levelLine(-half + 0.2, half - 0.2, 2), levelLine(-half + 0.2, half - 0.2, 3.05), glass, { isAway })
    else if (vehicle.isSplit) drawCap(pen, LOCAL_FRAME, at, levelLine(-0.4, 0.4, door.bottomM), levelLine(-0.4, 0.4, door.topM), under, { isAway }) // 只有一扇紧急时用的门
    else run({ fromM: isAway ? at : -halfM, toM: isAway ? halfM : at }, rectangle(-half + 0.35, half - 0.35, 0.9, 3.2), [under])
  }

  // 车厢里面：地板、顶、对面的墙和座椅。灯是自己亮的，所以带一点发光
  const saloon = saloonOf(car, vehicle.carPitchM && SHARED_CAB_M), room = { fromM: Math.max(toLocal(saloon.rearM), whole.fromM + 0.05), toM: Math.min(toLocal(saloon.frontM), whole.toM - 0.05) }
  run(room, levelLine(-half, inner, door.bottomM), [floor])
  run(room, [[inner, door.bottomM], [inner, sillM], [inner, headM], [inner, 3.05]], [inside, glass, inside])
  run(room, [[inner, 3.05], [0.55, 3.05], [0.35, 3.05], [-0.35, 3.05], [-0.55, 3.05], [-half, 3.05]], [ceiling, light, ceiling, light, ceiling])
  drawCap(pen, LOCAL_FRAME, room.toM, levelLine(-half, inner, door.bottomM), levelLine(-half, inner, 3.05), inside)
  drawCap(pen, LOCAL_FRAME, room.fromM, levelLine(-half, inner, door.bottomM), levelLine(-half, inner, 3.05), inside, { isAway: true })
  for (const bay of without(room, holes)) {
    if (bay.toM - bay.fromM < 2) continue
    const bench = { fromM: bay.fromM + 0.3, toM: bay.toM - 0.3 }
    drawBox(pen, LOCAL_FRAME, { ...bench, left: inner - 0.45, right: inner - 0.01, bottom: 1.48, top: 1.56 }, seat)
    drawBox(pen, LOCAL_FRAME, { ...bench, left: inner - 0.08, right: inner - 0.01, bottom: 1.56, top: 1.94 }, seat)
    for (const m of [bench.fromM, bench.toM - 0.035]) drawBox(pen, LOCAL_FRAME, { fromM: m, toM: m + 0.035, left: inner - 0.5, right: inner - 0.465, bottom: door.bottomM, top: 3.05 }, pole)
  }
}

/** 一扇门，正中和外皮都在 0。挂在车体外侧滑动，推定 */
function drawLeaf(pen: Pen, door: Door): void {
  const lateral = 0, whole = { fromM: -door.leafM / 2, toM: door.leafM / 2 }, { lineM, lineTopM } = SKIN
  const face = (range: Range, bottom: number, top: number, look: Finish, proudM = 0): void =>
    loft(pen, LOCAL_FRAME, range, [], { outline: [[lateral - proudM, bottom], [lateral - proudM, top]], finishes: [look], stepM: LONG_M })
  face(whole, door.bottomM - 0.04, lineM, TRAIN.leaf)
  face(whole, lineM, lineTopM, TRAIN.teal)
  face(whole, lineTopM, door.topM + 0.04, TRAIN.leaf)
  face({ fromM: whole.fromM + 0.1, toM: whole.toM - 0.1 }, 1.72, 2.84, TRAIN.glass, 0.004)
  // 两扇门碰头的地方各有一条黑胶边，关着时看得出门缝
  for (const at of [whole.fromM, whole.toM - 0.022]) face({ fromM: at, toM: at + 0.022 }, door.bottomM - 0.04, door.topM + 0.04, TRAIN.under, 0.005)
  for (const isAway of [false, true]) {
    drawCap(pen, LOCAL_FRAME, isAway ? whole.toM : whole.fromM, levelLine(lateral, lateral + DOOR_OFFSET_M, door.bottomM - 0.04), levelLine(lateral, lateral + DOOR_OFFSET_M, door.topM + 0.04), TRAIN.under, { isAway })
  }
}

export interface Train {
  readonly layout: TrainLayout
  readonly objects: readonly Object3D[]
  /** doorProgress 0 关严、1 全开，直接用内核快照里的 */
  place(frontM: number, doorProgress: number, origin: Section): void
  /** 依次给出每扇门的位置，双精度。place 就用它，存进显卡时才变成单精度。matrix 会反复使用，要留就复制 */
  eachLeaf(frontM: number, doorProgress: number, origin: Section, use: (index: number, matrix: Matrix4) => void): void
  /** 依次给出每节车的位置，由前到后。车外的附件照它摆。matrix 同样会反复使用 */
  eachCar(frontM: number, origin: Section, use: (index: number, matrix: Matrix4) => void): void
  dispose(): void
}
export interface TrainOptions { readonly frame: TrackFrame; readonly vehicle: VehicleShape & { readonly isTyred?: boolean }; readonly material: Material; /** 不是普通车体的（磁浮），自己画 */ readonly draw?: (pen: Pen, car: Car, vehicle: VehicleShape) => void }

const CAR_QUADS = 700

export function createTrain({ frame, vehicle, material, draw = drawCar }: TrainOptions): Train {
  const layout = layoutTrain(vehicle), door = doorOf(vehicle)
  const build = (name: string, count: number, lengthM: number, draw: (pen: Pen) => void): InstancedMesh => {
    const surface = createSurfaceMesh(CAR_QUADS, material), here = LOCAL_FRAME.at(0)
    surface.refill(here, boundsOf(LOCAL_FRAME, { fromM: -lengthM / 2, toM: lengthM / 2 }, here, 4), draw)
    const mesh = new InstancedMesh(surface.mesh.geometry, material, count)
    mesh.name = name
    mesh.userData = { lengthM }
    mesh.frustumCulled = false // 一列车跨过镜头前后，整体的包围球没有用
    return mesh
  }
  /** 同一种车共用一份形体。车长取到厘米，先加 1 毫米：正好卡在半厘米上的，算出来的零头才不会把它拆成两份 */
  const kinds = new Map<string, Car[]>()
  for (const car of layout.cars) {
    const key = `car-${car.kind}-${car.cab ?? 'middle'}-${(car.rearM - car.frontM + 0.001).toFixed(2)}`
    kinds.set(key, [...(kinds.get(key) ?? []), car])
  }
  const bodies = [...kinds].flatMap(([name, cars]) => cars.slice(0, 1).map((car) => ({ cars, mesh: build(name, cars.length, car.rearM - car.frontM, (pen) => draw(pen, car, vehicle)) })))
  const leaves = build('doors', layout.doors.length * 2, door.leafM, (pen) => drawLeaf(pen, door))
  const matrix = new Matrix4(), shift = new Matrix4(), right = new Vector3(), up = new Vector3(), back = new Vector3(), centre = new Vector3()

  /** 两端都落在轨道中线上，侧倾取车中处的 */
  function poseOf({ frontM, rearM }: Car, headM: number, origin: Section): Matrix4 {
    const [fx, fy, fz] = frame.at(headM - frontM).placeOnTrack(0, 0), [rx, ry, rz] = frame.at(headM - rearM).placeOnTrack(0, 0)
    const middle = frame.at(headM - (frontM + rearM) / 2), [ax, ay, az] = middle.placeOnTrack(0, 0), [bx, by, bz] = middle.placeOnTrack(1, 0)
    back.set(rx - fx, ry - fy, rz - fz)
    if (back.lengthSq() < 1e-6) back.set(-Math.sin(middle.heading), 0, Math.cos(middle.heading)) // 伸出线路起点的几节都落在端点上
    back.normalize()
    up.crossVectors(back, right.set(bx - ax, by - ay, bz - az)).normalize()
    right.crossVectors(up, back)
    centre.set((fx + rx) / 2 - origin.x, (fy + ry) / 2 - origin.y, (fz + rz) / 2 - origin.z)
    return matrix.makeBasis(right, up, back).setPosition(centre)
  }

  function eachLeaf(headM: number, doorProgress: number, origin: Section, use: (index: number, matrix: Matrix4) => void): void {
    const slideM = door.widthM / 4 + door.slideM * Math.max(0, Math.min(1, doorProgress))
    let index = 0
    for (const car of layout.cars) {
      const pose = poseOf(car, headM, origin)
      for (const doorM of doorsOf(car, vehicle)) for (const side of [1, -1]) {
        const alongM = (car.frontM + car.rearM) / 2 - doorM + side * slideM
        use(index++, shift.makeTranslation(-vehicle.widthM / 2 - DOOR_OFFSET_M, 0, -alongM).premultiply(pose))
      }
    }
  }

  return {
    layout,
    objects: [...bodies.map(({ mesh }) => mesh), leaves],
    eachLeaf,
    eachCar(headM, origin, use) { layout.cars.forEach((car, i) => use(i, poseOf(car, headM, origin))) },
    place(headM, doorProgress, origin) {
      for (const { cars, mesh } of bodies) {
        cars.forEach((car, i) => mesh.setMatrixAt(i, poseOf(car, headM, origin)))
        mesh.instanceMatrix.needsUpdate = true
      }
      eachLeaf(headM, doorProgress, origin, (i, leaf) => leaves.setMatrixAt(i, leaf))
      leaves.instanceMatrix.needsUpdate = true
    },
    dispose() {
      for (const mesh of [...bodies.map((body) => body.mesh), leaves]) {
        mesh.geometry.dispose()
        mesh.dispose()
      }
    },
  }
}

// ---- 正式车站：分段 ----

const STRUCTURE_QUADS = 4600
const FLOOR_QUADS = 250
const SIGN_QUADS = 40

export interface StationSegment {
  readonly objects: readonly Object3D[]
  fill(range: Range, origin: Section): void
  dispose(): void
}
export interface StationSegmentOptions {
  readonly frame: TrackFrame
  readonly plans: readonly StationPlan[]
  readonly cells: readonly SignCell[]
  readonly materials: Pick<StationMaterials, 'parts' | 'floor' | 'signs'>
}

/** 一段里的车站部分，与隧道分段一起回收。没有车站的段什么都不画 */
export function createStationSegment({ frame, plans, cells, materials }: StationSegmentOptions): StationSegment {
  const structure = createSurfaceMesh(STRUCTURE_QUADS, materials.parts), floors = createSurfaceMesh(FLOOR_QUADS, materials.floor), signs = createSurfaceMesh(SIGN_QUADS, materials.signs)
  for (const { mesh } of [structure, floors, signs]) mesh.name = 'station'
  // 只有高档那盏站台灯投影，投影关着时这两项不起作用
  for (const { mesh } of [structure, floors]) mesh.receiveShadow = true
  structure.mesh.castShadow = true
  return {
    objects: [structure.mesh, floors.mesh, signs.mesh],
    fill(range, origin) {
      const bounds = boundsOf(frame, range, origin, 20), here = plans.filter((plan) => overlap(range, plan))
      structure.refill(origin, bounds, (pen) => {
        for (const plan of here) {
          drawStructure(pen, frame, range, plan)
          drawBoards(pen, frame, range, plan)
        }
      })
      floors.refill(origin, bounds, (pen) => { for (const plan of here) drawFloors(pen, frame, range, plan) })
      signs.refill(origin, bounds, (pen) => { for (const plan of here) drawSigns(pen, frame, range, plan, cells) })
    },
    dispose() {
      for (const item of [structure, floors, signs]) item.dispose()
    },
  }
}
