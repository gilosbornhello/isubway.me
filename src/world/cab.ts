import {
  BufferAttribute, CapsuleGeometry, Color, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Group, HemisphereLight, LatheGeometry, Matrix4, Mesh, PerspectiveCamera, Plane, PlaneGeometry, Scene, Shape,
  Vector2, Vector3, type BufferGeometry, type Material, type WebGLRenderer,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { createSpeedGauge, createTextQuads, dialMaxKmh, digitRow, GAUGE, GAUGE_COLORS, needleAngle, scaleOf, setDigits, setGlyph, type GaugeMaterials, type TextQuad } from './gauges.ts'
import type { LampUniforms } from './lights.ts'
import { createCabEnvironment, createCabMaterials, DIGIT_LABELS, layoutLabels, type CabWindows, type GlowMark, type Glyph, type Glyphs, type KeyMaterial, type Label } from './materials.ts'
import type { CabCover, CoverMaterials } from './cab-cover.ts'
import type { ScreenAim } from './cab-screen.ts'
import { addDeskParts } from './cab-parts-desk.ts'
import { createGrime } from './cab-parts-glass.ts'
import { createCabGlow } from './cab-parts-glow.ts'
import { INK } from './cab-parts-kit.ts'
import { addRoomParts } from './cab-parts-room.ts'
import { applySkin } from './cab-parts-skin.ts'
import { addCabFittings } from './rail-cab.ts'
import { mix, smooth } from './zoom.ts'

// 驾驶台，见 docs/01 第 6.1 节、docs/02 第 11.4 节。自己设计的早期双针式样，不照任何真车，尺寸全部推定。
// 台面坐标：表心为原点，x 向右，y 沿台面往上，z 朝司机，单位 m。状态只来自传进来的读数。

// ---- 给调用方的接口 ----

export const CAB_KEYS = ['traction', 'neutral', 'brake', 'openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'emergency'] as const
/** 名字与 src/input 的动作表相同 */
export type CabKey = (typeof CAB_KEYS)[number]
export const CAB_LAMPS = ['overspeed', 'aligned', 'locked', 'braking'] as const
export type CabLamp = (typeof CAB_LAMPS)[number]

/** 台面上要印的字，由调用方给：键名跟着键位表走 */
export interface CabWords {
  readonly keys: Readonly<Record<CabKey, string>>
  readonly lamps: Readonly<Record<CabLamp, string>>
  readonly detents: { readonly traction: string; readonly coast: string; readonly brake: string }
  readonly unit: string; readonly limit: string
  /** 「前方 188 m 限速 65」里数字以外的部分 */
  readonly ahead: string; readonly aheadLimit: string
  readonly plate: string
  /** 平时没有司机的车，铭牌换成这一句。不给就不换 */
  readonly virtualPlate?: string
  /** 开门的两个键分左右时，键帽换成这两个字。不给就不换 */
  readonly sideKeys?: Readonly<Record<SideKey, string>>
  /** 屏幕表和盖板上的字，有这两样的车才要 */
  readonly screen?: { readonly targetSpeed: string; readonly targetDistance: string; readonly auto: string }
}
const SIDE_KEYS = ['openLeft', 'openRight'] as const
type SideKey = (typeof SIDE_KEYS)[number]

export interface CabReading {
  readonly speedKmh: number
  readonly limitKmh: number
  /** 见 GaugeReading.topKmh */
  readonly topKmh?: number
  /** 手柄的位置，-1000..1000，不是实际力 */
  readonly handle: number
  readonly lamps: Readonly<Record<CabLamp, boolean>> & { /** 紧急制动还没缓解 */ readonly emergency: boolean }
  readonly next: { readonly aheadM: number; readonly codeKmh: number } | null
  readonly ready: readonly CabKey[]
  readonly pressed: readonly CabKey[]
  /** 仿真时刻，闪灯跟着它走，暂停就停 */
  readonly timeS: number
  /** 减少闪烁 */
  readonly isSteady: boolean
  /** 这列车平时没有司机，台面是虚拟的 */
  readonly isVirtual?: boolean
  /** 开门的两个键分左右 */
  readonly choosesSide?: boolean
  /** 系统正在开。有盖板的操作台这时盖着 */
  readonly isAuto?: boolean
  /** 屏幕表上的目标速度和目标距离 */
  readonly aim?: ScreenAim
  /** 屏幕上另有一套能按的键：台面上画的那套盖住，不出现两套。手机上按键还压着灯，灯也盖住 */
  readonly cover?: 'keys' | 'all' | null
}
export const IDLE_READING: CabReading = {
  speedKmh: 0, limitKmh: 0, handle: 0, lamps: { overspeed: false, aligned: false, locked: false, braking: false, emergency: false },
  next: null, ready: [], pressed: [], timeS: 0, isSteady: false,
}

// ---- 排布 ----

export interface Area { readonly x: number; readonly y: number; readonly widthM: number; readonly heightM: number }
const CAP = { widthM: 0.122, heightM: 0.054, highM: 0.0125 } as const
const COLUMNS = [-0.53, -0.396, -0.262] as const
const ROWS = [-0.0125, -0.0805] as const
const LAMP_SIZE = { widthM: 0.094, heightM: 0.037 } as const
const LAMP_XS: Readonly<Record<CabLamp, number>> = { overspeed: -0.544, aligned: -0.4453, locked: -0.3467, braking: -0.248 }
const LAMP_Y = 0.0455
const NEXT = { x: -0.396, y: 0.0925 } as const
/** 握把离转轴多远；转轴在台面下面 */
export const HANDLE = { x: 0.292, y: -0.0165, armM: 0.165, sweepRad: 24 * Math.PI / 180 } as const
/** 槽和握把比这块铝板的中线偏左。握把高出台面，看起来还要再往右一截，不偏就会盖住右边的字 */
const LEVER_X = HANDLE.x - 0.012
const PIVOT_Z = -0.1
const MUSHROOM = { x: 0.521, y: 0.014, radiusM: 0.036 } as const
const zone = (y: number): Area => ({ x: HANDLE.x, y, widthM: 0.236, heightM: 0.068 })
const cap = (column: number, row: number): Area => ({ x: column, y: row, widthM: 0.134, heightM: 0.068 })

/** 每个动作可以点的地方，比按钮本身略大。手柄分上中下三段 */
export const KEY_AREAS: Readonly<Record<CabKey, Area>> = {
  traction: zone(HANDLE.y + 0.068), neutral: zone(HANDLE.y), brake: zone(HANDLE.y - 0.068),
  openLeft: cap(COLUMNS[0], ROWS[0]), close: cap(COLUMNS[1], ROWS[0]), openRight: cap(COLUMNS[2], ROWS[0]),
  requestOverride: cap(COLUMNS[0], ROWS[1]), creep: cap(COLUMNS[1], ROWS[1]), releaseEmergency: cap(COLUMNS[2], ROWS[1]),
  emergency: { x: MUSHROOM.x, y: -0.018, widthM: 0.146, heightM: 0.15 },
}
const BUTTONS = ['openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency'] as const

/** 手柄转角，往前推为正，弧度 */
export const handleAngle = (handle: number): number => handle / 1000 * HANDLE.sweepRad
const travelY = (percent: number): number => HANDLE.y + HANDLE.armM * Math.sin(handleAngle(percent * 10))

export function cabLabels({ keys, lamps, detents, unit, limit, ahead, aheadLimit, plate, virtualPlate, sideKeys, screen }: CabWords): Label[] {
  return [
    ...DIGIT_LABELS,
    ...BUTTONS.map((id): Label => ({ id, text: keys[id], widthM: 0.108, heightM: 0.036 })),
    ...(sideKeys ? SIDE_KEYS.map((id): Label => ({ id: `${id}-side`, text: sideKeys[id], widthM: 0.108, heightM: 0.036 })) : []),
    ...CAB_LAMPS.map((id): Label => ({ id, text: lamps[id], widthM: 0.08, heightM: 0.029 })),
    ...(['traction', 'neutral', 'brake'] as const).map((id): Label => ({ id, text: keys[id], widthM: 0.064, heightM: 0.022 })),
    { id: 'emergency', text: keys.emergency, widthM: 0.13, heightM: 0.0215 },
    ...(['traction', 'coast', 'brake'] as const).map((id): Label => ({ id: `detent-${id}`, text: detents[id], widthM: 0.052, heightM: 0.0185 })),
    { id: 'unit', text: unit, widthM: 0.036, heightM: 0.014 }, { id: 'limit', text: limit, widthM: 0.036, heightM: 0.015 },
    { id: 'ahead', text: ahead, widthM: 0.05, heightM: 0.025 }, { id: 'aheadLimit', text: aheadLimit, widthM: 0.09, heightM: 0.025 },
    { id: 'plate', text: plate, widthM: 0.145, heightM: 0.02 }, ...(virtualPlate === undefined ? [] : [{ id: 'plate-virtual', text: virtualPlate, widthM: 0.145, heightM: 0.02 }]),
    ...(screen ? [{ id: 'target-speed', text: screen.targetSpeed, widthM: 0.05, heightM: 0.0135 }, { id: 'target-distance', text: screen.targetDistance, widthM: 0.05, heightM: 0.0135 }, { id: 'auto', text: screen.auto, widthM: 0.12, heightM: 0.032 }] : []),
  ]
}

// ---- 不动的实体：同一种材质并成一个网格 ----

const COLORS = {
  body: 0x3a434a, plate: 0x59646b, well: 0x14181a, rubber: 0x16181a, steel: 0xb9c0c2, screw: 0x9aa2a4, grip: 0x1d2123,
  cap: 0x4b545a, lamp: 0x20262a, mushroom: 0xb3201a, ring: 0xd6a51c, white: 0xe9ece6,
} as const
export const CAB_COLORS = COLORS
export type SolidKind = 'plastic' | 'metal' | 'rubber' | 'dark'
export interface Placement { readonly x?: number; readonly y?: number; readonly z?: number; readonly turnX?: number; readonly turnY?: number; readonly turnZ?: number }

/** 收集实体零件，最后每种材质出一个网格 */
export function createSolids() {
  const parts = new Map<SolidKind, BufferGeometry[]>()
  return {
    add(kind: SolidKind, hex: number, geometry: BufferGeometry, { x = 0, y = 0, z = 0, turnX = 0, turnY = 0, turnZ = 0 }: Placement = {}): void {
      const flat = geometry.index ? geometry.toNonIndexed() : geometry
      if (flat !== geometry) geometry.dispose()
      flat.applyMatrix4(new Matrix4().makeRotationZ(turnZ).premultiply(new Matrix4().makeRotationY(turnY)).premultiply(new Matrix4().makeRotationX(turnX)).setPosition(x, y, z))
      paintSolid(flat, new Color(hex))
      parts.set(kind, [...parts.get(kind) ?? [], flat])
    },
    build(materials: Readonly<Record<SolidKind, Material>>): Mesh<BufferGeometry>[] {
      return [...parts].map(([kind, list]) => {
        const mesh = new Mesh(merge(list), materials[kind])
        mesh.name = `solid-${kind}`
        return mesh
      })
    },
  }
}

function merge(list: readonly BufferGeometry[]): BufferGeometry {
  const merged = mergeGeometries([...list])
  if (!merged) throw new Error('零件的顶点属性不一致')
  for (const part of list) part.dispose()
  return merged
}

/** 涂色，并按朝向从三个方向投贴图坐标，单位 m：颗粒在各处一样大 */
function paintSolid(geometry: BufferGeometry, { r, g, b }: Color): void {
  const { position, normal } = geometry.attributes
  if (!position || !normal) throw new Error('零件没有顶点或法线')
  const colors = new Float32Array(position.count * 3), uvs = new Float32Array(position.count * 2)
  for (let i = 0; i < position.count; i++) {
    colors.set([r, g, b], i * 3)
    const [nx, ny, nz] = [Math.abs(normal.getX(i)), Math.abs(normal.getY(i)), Math.abs(normal.getZ(i))]
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)]
    uvs.set(nz >= nx && nz >= ny ? [x, y] : nx >= ny ? [z, y] : [x, z], i * 2)
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2))
}

export const roundedBox = (widthM: number, heightM: number, depthM: number, radiusM: number, segments = 3): BufferGeometry => new RoundedBoxGeometry(widthM, heightM, depthM, segments, radiusM)

/** 圆角矩形外框，可以再挖一个圆角矩形的洞 */
export function roundedRect(widthM: number, heightM: number, radiusM: number, x = 0, y = 0): Shape {
  const shape = new Shape(), w = widthM / 2, h = heightM / 2, r = radiusM
  shape.moveTo(x - w + r, y - h).lineTo(x + w - r, y - h).absarc(x + w - r, y - h + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(x + w, y + h - r).absarc(x + w - r, y + h - r, r, 0, Math.PI / 2, false)
  shape.lineTo(x - w + r, y + h).absarc(x - w + r, y + h - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(x - w, y - h + r).absarc(x - w + r, y - h + r, r, Math.PI, Math.PI * 1.5, false)
  return shape
}
/** 正面在 z = 0、边缘倒圆的厚板 */
export const slab = (shape: Shape, thickM: number, bevelM: number): BufferGeometry =>
  new ExtrudeGeometry(shape, { depth: thickM - 2 * bevelM, bevelThickness: bevelM, bevelSize: bevelM, bevelOffset: -bevelM, bevelSegments: bevelM > 0.005 ? 5 : 2, curveSegments: bevelM > 0.005 ? 12 : 6 }).translate(0, 0, bevelM - thickM)

/** 台面外形：两边低，中间拱起一道遮光檐罩住表 */
function consoleOutline(): Shape {
  const half = 0.655, bottom = -0.15, side = 0.12, crown = 0.146, shoulder = 0.2, corner = 0.03
  const shape = new Shape()
  shape.moveTo(-half + corner, bottom).lineTo(half - corner, bottom).quadraticCurveTo(half, bottom, half, bottom + corner)
  shape.lineTo(half, side - corner).quadraticCurveTo(half, side, half - corner, side).lineTo(shoulder, side)
  shape.bezierCurveTo(shoulder - 0.05, side, shoulder - 0.05, crown, shoulder - 0.11, crown).lineTo(0.11 - shoulder, crown)
  shape.bezierCurveTo(0.05 - shoulder, crown, 0.05 - shoulder, side, -shoulder, side)
  shape.lineTo(-half + corner, side).quadraticCurveTo(-half, side, -half, side - corner)
  return shape.lineTo(-half, bottom + corner).quadraticCurveTo(-half, bottom, -half + corner, bottom)
}

/** 内六角螺钉头 */
function addScrew(solids: ReturnType<typeof createSolids>, x: number, y: number, z = 0): void {
  solids.add('metal', COLORS.screw, new CylinderGeometry(0.0042, 0.0048, 0.0032, 18), { x, y, z: z + 0.0012, turnX: Math.PI / 2 })
  solids.add('dark', COLORS.well, new CylinderGeometry(0.002, 0.002, 0.0006, 6), { x, y, z: z + 0.0028, turnX: Math.PI / 2 })
}

function addConsoleSolids(solids: ReturnType<typeof createSolids>): void {
  solids.add('plastic', COLORS.body, slab(consoleOutline(), 0.055, 0.011))
  // 左边一组：显示窗、灯、按钮共用一块喷漆铝板；右边手柄和紧急制动各一块
  for (const { x, y, widthM, heightM } of [
    { x: -0.396, y: -0.009, widthM: 0.424, heightM: 0.245 }, { x: HANDLE.x, y: -0.009, widthM: 0.254, heightM: 0.245 }, { x: MUSHROOM.x, y: -0.009, widthM: 0.158, heightM: 0.245 },
  ]) {
    solids.add('metal', COLORS.plate, slab(roundedRect(widthM, heightM, 0.012), 0.006, 0.0018), { x, y, z: 0.003 })
    for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) addScrew(solids, x + a * (widthM / 2 - 0.0085), y + b * (heightM / 2 - 0.0085), 0.003)
  }
  const wells: readonly Area[] = [{ ...NEXT, widthM: 0.386, heightM: 0.037 }, { x: HANDLE.x, y: NEXT.y, widthM: 0.105, heightM: 0.037 }]
  for (const { x, y, widthM, heightM } of wells) {
    solids.add('rubber', COLORS.rubber, slab(roundedRect(widthM + 0.008, heightM + 0.008, 0.007), 0.004, 0.0015), { x, y, z: 0.0055 })
    solids.add('dark', COLORS.well, slab(roundedRect(widthM, heightM, 0.004), 0.002, 0.0004), { x, y, z: 0.0058 })
  }
  for (const key of BUTTONS) solids.add('rubber', COLORS.rubber, slab(roundedRect(CAP.widthM + 0.007, CAP.heightM + 0.007, 0.01), 0.005, 0.002), { ...KEY_AREAS[key], z: 0.0058 })
  for (const lamp of CAB_LAMPS) solids.add('rubber', COLORS.rubber, slab(roundedRect(LAMP_SIZE.widthM + 0.004, LAMP_SIZE.heightM + 0.004, 0.008), 0.005, 0.002), { x: LAMP_XS[lamp], y: LAMP_Y, z: 0.0058 })
  // 手柄的槽：钢框、黑缝
  solids.add('metal', COLORS.steel, slab(roundedRect(0.036, 0.185, 0.016), 0.005, 0.002), { x: LEVER_X, y: HANDLE.y, z: 0.0065 })
  solids.add('dark', COLORS.well, slab(roundedRect(0.018, 0.168, 0.0088), 0.003, 0.0006), { x: LEVER_X, y: HANDLE.y, z: 0.0069 })
  // 紧急制动：黄色护圈
  solids.add('plastic', COLORS.ring, new LatheGeometry([new Vector2(0.047, 0), new Vector2(0.047, 0.004), new Vector2(0.044, 0.0065), new Vector2(0.03, 0.0065), new Vector2(0.03, 0)], 48), { x: MUSHROOM.x, y: MUSHROOM.y, z: 0.003, turnX: Math.PI / 2 })
  addDeskParts(solids, BUTTONS, CAP, LEVER_X)
}

/** 触屏时盖在按钮、手柄和蘑菇钮上的三块素板，手柄那块上头开一个窗，放前方限速。hasLamps 是把灯那一行留出来 */
function createBlank(materials: Record<SolidKind, Material>, hasLamps: boolean): Group {
  const solids = createSolids(), blank = new Group(), z = 0.0135, x = HANDLE.x
  for (const [at, y, widthM, heightM] of [hasLamps ? [-0.396, -0.055, 0.424, 0.153] : [-0.396, -0.009, 0.424, 0.245], [x, -0.009, 0.254, 0.245], [MUSHROOM.x, -0.009, 0.158, 0.245]] as const) solids.add('metal', COLORS.plate, slab(roundedRect(widthM, heightM, 0.012), 0.012, 0.0018), { x: at, y, z })
  solids.add('dark', COLORS.well, slab(roundedRect(0.236, 0.034, 0.004), 0.002, 0.0004), { x, y: NEXT.y, z: z + 0.0006 })
  blank.name = 'blank'
  blank.add(...solids.build(materials))
  return blank
}

// ---- 会动的 ----

/** 顶上带一块字的圆角按钮。字以外的面都指向图集的空格 */
function createCap(glyphs: Glyphs, glyph: Glyph, { widthM, heightM, highM, radiusM }: { readonly widthM: number; readonly heightM: number; readonly highM: number; readonly radiusM: number }): BufferGeometry {
  const body = blankOf(glyphs, roundedBox(widthM, heightM, highM, radiusM).translate(0, 0, highM / 2))
  return merge([body, createTextQuads([{ glyph, x: 0, y: 0, z: highM + 0.00025 }]).toNonIndexed()].map(withoutColor))
}
function blankOf(glyphs: Glyphs, geometry: BufferGeometry): BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry, { u0, v0, u1, v1 } = glyphs.of('blank'), count = flat.attributes.position?.count ?? 0
  flat.setAttribute('uv', new BufferAttribute(new Float32Array(Array.from({ length: count }, () => [(u0 + u1) / 2, (v0 + v1) / 2]).flat()), 2))
  return flat
}
const withoutColor = (geometry: BufferGeometry): BufferGeometry => geometry.deleteAttribute('color')

/** 主控手柄：钢杆从槽里伸出来，根部套着一节节的橡胶护套，顶上一根横握把，一圈圈防滑纹，两头钢箍，一道白线对着刻度 */
function createLever(materials: Readonly<Record<SolidKind, Material>>): Group {
  const lever = new Group(), stem = createSolids(), grip = createSolids(), top = HANDLE.armM
  // 护套和槽下面的杆是一块橡胶；露在外面的一截钢杆跟着握把走，这样不多一次绘制
  stem.add('rubber', COLORS.rubber, new LatheGeometry([[0.008, 0.02], [0.008, 0.101], ...Array.from({ length: 5 }, (_, i) => [[0.0152 - i * 0.0016, 0.104 + i * 0.0068], [0.0116 - i * 0.001, 0.1078 + i * 0.0068]]).flat(), [0.0066, 0.139]].map(([x = 0, y = 0]) => new Vector2(x, y)), 18), { turnX: Math.PI / 2 })
  grip.add('metal', COLORS.steel, new CylinderGeometry(0.0062, 0.0066, top - 0.1375, 14, 1, true), { z: (top + 0.1375) / 2, turnX: Math.PI / 2 })
  grip.add('rubber', COLORS.grip, new CapsuleGeometry(0.0145, 0.05, 8, 24), { z: top, turnZ: Math.PI / 2 })
  for (const side of [-1, 1]) {
    grip.add('metal', COLORS.steel, new CylinderGeometry(0.0151, 0.0151, 0.005, 28), { x: side * 0.0245, z: top, turnZ: Math.PI / 2 })
    for (const at of [0.0022, 0.0062, 0.0102, 0.0142, 0.0182]) grip.add('rubber', INK.rib, new CylinderGeometry(0.0155, 0.0155, 0.0021, 20), { x: side * at, z: top, turnZ: Math.PI / 2 })
  }
  grip.add('plastic', COLORS.white, roundedBox(0.012, 0.0024, 0.0025, 0.0008), { x: -0.0325, z: top + 0.0135 })
  const held = new Group()
  held.name = 'grip'
  held.add(...grip.build(materials))
  lever.add(...stem.build(materials), held)
  lever.position.set(LEVER_X,HANDLE.y, PIVOT_Z)
  return lever
}

function createMushroom(glyphs: Glyphs): BufferGeometry {
  const { radiusM } = MUSHROOM
  const outline = [[0.014, 0], [0.014, 0.014], [radiusM - 0.004, 0.014], [radiusM, 0.018], [radiusM, 0.022], [radiusM - 0.004, 0.0275], [radiusM * 0.6, 0.0315], [0, 0.033]].map(([x = 0, y = 0]) => new Vector2(x, y))
  return withoutColor(blankOf(glyphs, new LatheGeometry(outline, 48).rotateX(Math.PI / 2)))
}

/** 台面上印着不动的字和手柄刻度 */
function printOf(glyphs: Glyphs): TextQuad[] {
  const z = 0.0035, solid = glyphs.of('solid'), white = new Color(COLORS.white), quiet = new Color(GAUGE_COLORS.quiet)
  const ticks = Array.from({ length: 21 }, (_, i) => 100 - i * 10).map((percent): TextQuad => {
    const isMajor = percent % 50 === 0
    return { glyph: solid, x: HANDLE.x - 0.056 - (isMajor ? 0.0015 : 0), y: travelY(percent), z, widthM: isMajor ? 0.012 : 0.008, heightM: isMajor ? 0.0022 : 0.0013, color: white }
  })
  const halves = [50, -50].flatMap((percent) => digitRow(glyphs, 2, HANDLE.x - 0.079, travelY(percent), 0.0155, quiet, z).map((quad, i): TextQuad => ({ ...quad, glyph: glyphs.of(i ? 'digit-0' : 'digit-5') })))
  const detents = ([['traction', 100], ['coast', 0], ['brake', -100]] as const).map(([id, percent]): TextQuad => ({ glyph: glyphs.of(`detent-${id}`), x: HANDLE.x - 0.0945, y: travelY(percent), z, color: white }))
  const actions = (['traction', 'neutral', 'brake'] as const).map((id): TextQuad => ({ glyph: glyphs.of(id), x: HANDLE.x + 0.0915, y: KEY_AREAS[id].y, z, color: white }))
  return [
    ...ticks, ...halves, ...detents, ...actions,
    { glyph: glyphs.of('emergency'), x: MUSHROOM.x, y: -0.054, z, color: white },
    { glyph: glyphs.of('plate'), x: MUSHROOM.x, y: 0.0945, z, color: quiet },
  ]
}

// ---- 装起来 ----

export interface ConsoleMaterials extends GaugeMaterials {
  readonly plastic: Material; readonly rubber: Material
  /** 每个按钮和灯各要一份，自己的亮度自己管 */
  key(id: string, capHex: number, inkHex: number): KeyMaterial
}
export interface Console {
  readonly object: Group
  update(reading: CabReading): void
  dispose(): void
}

const LIT = { red: 0xff3b28, green: 0x3fe08a, amber: 0xffb02e, white: 0xf3efdc } as const
const LAMP_LIT: Readonly<Record<CabLamp, number>> = { overspeed: LIT.red, aligned: LIT.green, locked: LIT.green, braking: LIT.amber }
const PRESS_M = 0.0045
/** 一亮一灭共一秒，见 docs/02 第 11.4 节的灯和原来的仪表 */
const isFlashOn = (timeS: number): boolean => Math.floor(timeS * 2) % 2 === 0

/** gauge 换一种速度表，装在同一个位置 */
export function createConsole(materials: ConsoleMaterials, glyphs: Glyphs, createGauge = createSpeedGauge): Console {
  const object = new Group(), solids = createSolids(), gauge = createGauge(materials, glyphs), keyMaterials: KeyMaterial[] = []
  addConsoleSolids(solids)
  const lever = createLever(materials)
  // 表圈坐在台面上，不和铝板抢同一个平面
  gauge.object.position.z = 0.004
  object.add(...solids.build(materials), gauge.object, lever)
  const add = (name: string, geometry: BufferGeometry, material: Material, { x = 0, y = 0, z = 0 }: Placement = {}): Mesh<BufferGeometry> => {
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    mesh.position.set(x, y, z)
    object.add(mesh)
    return mesh
  }
  const lit = (id: string, capHex: number, inkHex: number): KeyMaterial => {
    const made = materials.key(id, capHex, inkHex)
    keyMaterials.push(made)
    return made
  }

  const CAP_Z = 0.0045
  const buttons = BUTTONS.map((key) => {
    const look = lit(key, COLORS.cap, COLORS.white), capOf = (id: string) => createCap(glyphs, glyphs.of(id), { ...CAP, radiusM: 0.0055 }), plain = capOf(key)
    return { key, look, plain, sided: glyphs.cells.has(`${key}-side`) ? capOf(`${key}-side`) : plain, mesh: add(`key-${key}`, plain, look.material, { ...KEY_AREAS[key], z: CAP_Z }) }
  })
  const lamps = CAB_LAMPS.map((lamp) => {
    const look = lit(lamp, COLORS.lamp, GAUGE_COLORS.quiet)
    const mesh = add(`lamp-${lamp}`, createCap(glyphs, glyphs.of(lamp), { ...LAMP_SIZE, highM: 0.006, radiusM: 0.0028 }), look.material, { x: LAMP_XS[lamp], y: LAMP_Y, z: CAP_Z })
    return { lamp, look, mesh }
  })
  const mushroomLook = lit('emergency', COLORS.mushroom, COLORS.white), mushroom = add('key-emergency', createMushroom(glyphs), mushroomLook.material, { x: MUSHROOM.x, y: MUSHROOM.y, z: 0.006 })
  // 铭牌排在最后一块
  const print = printOf(glyphs), labels = add('labels', createTextQuads(print), materials.text), hasVirtual = glyphs.cells.has('plate-virtual')
  const percent = add('handle-readout', createTextQuads(digitRow(glyphs, 5, HANDLE.x, NEXT.y, 0.0265, new Color(COLORS.white), 0.0065)), materials.text)
  const amber = new Color(LIT.amber), window = { y: NEXT.y, z: 0.0065, color: amber }
  const codeQuads = digitRow(glyphs, 2, -0.298, NEXT.y, 0.0275, amber, window.z)
  const next = add('next-readout', createTextQuads([
    ...digitRow(glyphs, 3, -0.446, NEXT.y, 0.0275, amber, window.z), ...codeQuads,
    { glyph: glyphs.of('ahead'), x: -0.503, ...window }, { glyph: glyphs.of('aheadLimit'), x: -0.37, ...window },
    ...codeQuads.slice(0, 1).map((tens): TextQuad => ({ ...tens, x: tens.x - (tens.widthM ?? 0) })), // 百位，80 以下空着
  ]), materials.text)
  const blanks: Partial<Record<'keys' | 'all', Group>> = {}
  let covered: CabReading['cover'] = null
  function cover(to: 'keys' | 'all' | null): void {
    if (to === covered) return
    covered = to
    if (to && !blanks[to]) object.add(blanks[to] = createBlank(materials, to === 'keys'))
    for (const [name, blank] of Object.entries(blanks)) blank.visible = name === to
    const isTouch = to !== null
    for (const item of [lever, labels, percent, mushroom, ...buttons.map(({ mesh }) => mesh)]) item.visible = !isTouch
    for (const { mesh } of lamps) mesh.visible = to !== 'all'
    // 显示窗左右对着 NEXT.x 排的，缩一点挪到手柄那块板上
    const scale = isTouch ? 0.6 : 1
    next.scale.set(scale, scale, 1)
    next.position.set(isTouch ? HANDLE.x - NEXT.x * scale : 0, isTouch ? NEXT.y * (1 - scale) : 0, isTouch ? 0.0085 : 0)
  }

  return {
    object,
    update(reading) {
      cover(reading.cover ?? null)
      const { handle, lamps: on, ready, pressed, timeS, isSteady } = reading
      gauge.update(reading)
      lever.rotation.x = -handleAngle(handle)
      const whole = Math.round(handle / 10)
      setDigits(percent.geometry, glyphs, 0, 5, `${whole > 0 ? '+' : whole < 0 ? '−' : ''}${Math.abs(whole)}%`)
      next.visible = reading.next !== null
      if (reading.next) {
        setDigits(next.geometry, glyphs, 0, 3, String(Math.min(999, Math.max(0, Math.round(reading.next.aheadM)))))
        setDigits(next.geometry, glyphs, 3, 2, String(reading.next.codeKmh))
        setDigits(next.geometry, glyphs, 7, 1, String(reading.next.codeKmh).slice(0, -2))
      }
      if (hasVirtual) setGlyph(labels.geometry, print.length - 1, glyphs.of(reading.isVirtual ? 'plate-virtual' : 'plate'))
      for (const { lamp, look } of lamps) {
        const isEmergency = lamp === 'braking' && on.emergency
        look.setGlow(isEmergency ? Number(isSteady || isFlashOn(timeS)) : Number(on[lamp]), isEmergency ? LIT.red : LAMP_LIT[lamp])
      }
      for (const { key, look, mesh, plain, sided } of buttons) {
        const isDown = pressed.includes(key)
        mesh.geometry = reading.choosesSide ? sided : plain
        mesh.position.z = CAP_Z - (isDown ? PRESS_M : 0)
        look.setGlow(ready.includes(key) ? 1 : isDown ? 0.4 : 0, LIT.white)
      }
      // 蘑菇钮按下后锁住，缓解了才弹起来
      const isLatched = on.emergency || pressed.includes('emergency')
      mushroom.position.z = 0.006 - (isLatched ? 0.007 : 0)
      mushroomLook.setGlow(isLatched ? 0.5 : 0, LIT.red)
    },
    dispose() {
      gauge.dispose()
      for (const { plain, sided } of buttons) { plain.dispose(); sided.dispose() } // 没装上的那一份不在下面的网格里
      object.traverse((item) => { if (item instanceof Mesh) (item as Mesh<BufferGeometry>).geometry.dispose() })
      for (const { dispose } of keyMaterials) dispose()
    },
  }
}

// ---- 驾驶室：窗框、侧窗、遮阳板、顶和地 ----
// 坐标以司机的眼睛为原点：x 向右，y 向上，z 向后。眼睛只转不移，台面后面看不到的地方不做。

/** 台面中心和后仰角，推定。后仰得少，表面几乎正对眼睛，斜看的偏差才小 */
const PANEL = { y: -0.255, z: -0.74, tiltRad: 27 * Math.PI / 180 } as const
export interface WindowHole { readonly left: number; readonly right: number; readonly bottom: number; readonly top: number; readonly radiusM: number }
export interface CabRoom {
  readonly id: string
  readonly leftM: number; readonly rightM: number; readonly topM: number; readonly floorM: number; readonly frontM: number; readonly backM: number
  readonly windshield: WindowHole
  /** 最前面的侧窗，z 往后为正 */
  readonly sideWindow: { readonly front: number; readonly back: number; readonly bottom: number; readonly top: number; readonly radiusM: number }
  /** 自己搭四壁。不给就是有后墙、台翼和遮阳板的这一种 */
  build?(solids: ReturnType<typeof createSolids>, room: CabRoom): void
}
/** 三站任务和 A 型车的司机室 */
export const ROOM_A: CabRoom = {
  id: 'a', leftM: -1.12, rightM: 1.72, topM: 0.84, floorM: -1.35, frontM: -1.3, backM: 1.1,
  windshield: { left: -1.045, right: 1.6, bottom: -0.44, top: 0.725, radiusM: 0.075 }, sideWindow: { front: -1.21, back: -0.3, bottom: -0.47, top: 0.56, radiusM: 0.07 },
}
/** 同一套台面，换房间、换速度表、加盖板。见 cab-styles.ts */
export interface CabStyle {
  readonly id: string
  readonly room?: CabRoom
  readonly gauge?: typeof createSpeedGauge
  readonly cover?: (panel: Group, materials: CoverMaterials, glyphs: Glyphs) => CabCover
  /** 平时没有司机，座椅折在柜体里 */
  readonly hasFoldedSeat?: boolean
}
const DESK_Y = -0.345
export const SHELL = { wall: 0x6d7674, wallLow: 0x3f484c, ceiling: 0x7b8380, trim: 0x2a3034, floor: 0x1b1e20, accent: 0x1f8f86 } as const

/** 挖了窗洞的墙板，正面在 z = 0 */
export function wallWithWindow({ left, right, bottom, top }: { left: number; right: number; bottom: number; top: number }, hole: { left: number; right: number; bottom: number; top: number; radiusM: number }, thickM: number): BufferGeometry {
  const shape = new Shape([new Vector2(left, bottom), new Vector2(right, bottom), new Vector2(right, top), new Vector2(left, top)])
  shape.holes.push(roundedRect(hole.right - hole.left, hole.top - hole.bottom, hole.radiusM, (hole.left + hole.right) / 2, (hole.bottom + hole.top) / 2))
  return new ExtrudeGeometry(shape, { depth: thickM, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -thickM)
}
/** 窗洞四周的橡胶条，凸出墙面 */
export function gasket({ left, right, bottom, top, radiusM }: { left: number; right: number; bottom: number; top: number; radiusM: number }, widthM: number, thickM: number): BufferGeometry {
  const x = (left + right) / 2, y = (bottom + top) / 2, w = right - left, h = top - bottom
  const shape = roundedRect(w + widthM, h + widthM, radiusM + widthM / 2, x, y)
  shape.holes.push(roundedRect(w - widthM, h - widthM, radiusM - widthM / 2, x, y))
  return slab(shape, thickM, 0.0045) // 斜面不到 5 毫米，走省的那一档，看不出差别
}

function addShell(solids: ReturnType<typeof createSolids>, room: CabRoom): void {
  const { leftM, rightM, topM, floorM, frontM, backM, windshield, sideWindow } = room, widthM = rightM - leftM, middleX = (leftM + rightM) / 2, depthM = backM - frontM
  solids.add('plastic', SHELL.wall, wallWithWindow({ left: leftM, right: rightM, bottom: floorM, top: topM }, windshield, 0.08), { z: frontM })
  solids.add('rubber', COLORS.rubber, gasket(windshield, 0.038, 0.02), { z: frontM + 0.012 })
  for (const { x, turnY, flip } of [{ x: leftM, turnY: Math.PI / 2, flip: -1 }, { x: rightM, turnY: -Math.PI / 2, flip: 1 }]) {
    // 墙板先在平面里画，横坐标是沿车方向，转过来之后左右墙的前后正好相反
    const along = (a: number, b: number) => ({ left: Math.min(a * flip, b * flip), right: Math.max(a * flip, b * flip) })
    const hole = { ...along(sideWindow.front, sideWindow.back), bottom: sideWindow.bottom, top: sideWindow.top, radiusM: sideWindow.radiusM }
    solids.add('plastic', SHELL.wall, wallWithWindow({ ...along(frontM - 0.05, backM), bottom: floorM, top: topM }, hole, 0.07), { x, turnY })
    solids.add('rubber', COLORS.rubber, gasket(hole, 0.034, 0.018), { x: x - flip * 0.011, turnY })
    // 腰线：一条青绿细线，自己的配色
    solids.add('plastic', SHELL.accent, roundedBox(0.006, 0.012, 1.2, 0.002, 1), { x: x - flip * 0.002, y: -0.56, z: 0.45 })
    // 侧窗后面的扶手
    solids.add('metal', COLORS.steel, new CylinderGeometry(0.014, 0.014, 0.9, 16), { x: x - flip * 0.06, y: 0, z: -0.17 })
    for (const y of [-0.42, 0.42]) solids.add('metal', COLORS.steel, new CylinderGeometry(0.009, 0.009, 0.06, 12), { x: x - flip * 0.03, y, z: -0.17, turnZ: Math.PI / 2 })
  }
  // 顶、地、后墙都比房间大一圈，压到墙板后面去。倒了角的边正好对着墙角，会漏出外面
  const lapM = 0.06, z = (frontM + backM) / 2
  solids.add('plastic', SHELL.ceiling, roundedBox(widthM + lapM * 2, 0.05, depthM + lapM * 2, 0.01, 1), { x: middleX, y: topM + 0.025, z })
  solids.add('rubber', SHELL.floor, roundedBox(widthM + lapM * 2, 0.05, depthM + lapM * 2, 0.01, 1), { x: middleX, y: floorM - 0.025, z })
  solids.add('plastic', SHELL.wallLow, roundedBox(widthM + lapM * 2, topM - floorM + lapM, 0.05, 0.01, 1), { x: middleX, y: (topM + floorM) / 2, z: backM + 0.025 })
  addDesk(solids, room)
  addVisor(solids)
}

/** 台面两翼、台面下的柜体和前缘的软包边 */
function addDesk(solids: ReturnType<typeof createSolids>, room: CabRoom): void {
  const back = room.frontM + 0.01
  for (const [from, to, isLeft] of [[room.leftM, -0.6, true], [0.6, room.rightM, false]] as const) {
    // 从上往下看的外形：靠司机的一边往里收成弧
    const outline = new Shape(), outer = isLeft ? from : to, inner = isLeft ? to : from
    outline.moveTo(outer, -back).lineTo(inner, -back).lineTo(inner, 0.6).bezierCurveTo((inner * 2 + outer) / 3, 0.6, (inner + outer * 2) / 3, 0.52, outer, 0.3).lineTo(outer, -back)
    solids.add('plastic', COLORS.body, new ExtrudeGeometry(outline, { depth: 0.036, bevelThickness: 0.012, bevelSize: 0.012, bevelOffset: -0.012, bevelSegments: 3, curveSegments: 12 }), { y: DESK_Y - 0.048, turnX: -Math.PI / 2 })
    solids.add('plastic', SHELL.wallLow, roundedBox(Math.abs(to - from), 0.98, 0.5, 0.02, 2), { x: (from + to) / 2, y: DESK_Y - 0.53, z: back + 0.25 })
  }
  solids.add('plastic', SHELL.wallLow, roundedBox(1.31, 0.93, 0.05, 0.02, 2), { y: -0.86, z: -0.72 })
  // 手腕搁的软边
  solids.add('rubber', COLORS.rubber, new CapsuleGeometry(0.02, 1.27, 6, 16), { y: -0.4, z: -0.665, turnZ: Math.PI / 2 })
}

/** 遮阳板：收在窗的上沿，一根钢轴、两个支座 */
function addVisor(solids: ReturnType<typeof createSolids>): void {
  const y = 0.615, z = -1.1
  solids.add('rubber', SHELL.trim, roundedBox(0.98, 0.1, 0.012, 0.005, 2), { x: -0.02, y: y + 0.004, z, turnX: -0.18 })
  solids.add('metal', COLORS.steel, new CylinderGeometry(0.0075, 0.0075, 1.06, 14), { x: -0.02, y: y + 0.058, z: z - 0.008, turnZ: Math.PI / 2 })
  for (const x of [-0.53, 0.49]) solids.add('metal', COLORS.plate, roundedBox(0.03, 0.06, 0.05, 0.008, 2), { x, y: y + 0.07, z: z - 0.01 })
}

/** 四壁、台翼和各种小件，还没上材质 */
export function solidsOfRoom(room: CabRoom, { hasFoldedSeat = false }: Pick<CabStyle, 'hasFoldedSeat'> = {}): ReturnType<typeof createSolids> {
  const solids = createSolids()
  if (room.build) room.build(solids, room)
  else addShell(solids, room)
  addCabFittings(solids, room)
  addRoomParts(solids, room, { hasFoldedSeat })
  return solids
}

// ---- 整个驾驶室 ----

/** 转头，弧度。yaw 往右为正，pitch 往上为正 */
export interface CabGaze { readonly yaw: number; readonly pitch: number }
/** 画面上的一块，0..1，左上为原点 */
export interface ScreenBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }
export interface Cab {
  readonly scene: Scene
  readonly camera: PerspectiveCamera
  update(reading: CabReading): void
  /** 镜头的视角和宽高比跟着世界的镜头，朝向只管转头：车身的方向由世界那边管 */
  follow(world: PerspectiveCamera, gaze: CabGaze): void
  /** 眼睛那里有几分日光，1 是露天。只有给了 lamps 的才要：全网一会儿在洞里，一会儿在桥上。不调用就一直当作在洞里 */
  setDaylight(sky: number): void
  /** 画在已有画面上面，不清颜色 */
  render(renderer: WebGLRenderer): void
  /** 分两次画：实体赶在世界之前，挡住的地方世界就不用算；字和玻璃在世界之后叠上去。深度怎么分由调用方管，这里都不清 */
  renderSolid(renderer: WebGLRenderer): void
  renderGlass(renderer: WebGLRenderer): void
  /** 各个可点的地方现在在画面哪里。整块在画面外的不给 */
  controls(): ReadonlyMap<CabKey, ScreenBox>
  dispose(): void
}

/** 实体和透明的东西（字、玻璃、倒影）分两层，可以分开画 */
const SOLID = 0, GLASS = 1
/** 窗口比这更窄时，台面整体缩小，两头才不会出画面 */
const FULL_ASPECT = 1.66

const windowsOf = ({ frontM, leftM, rightM, windshield, sideWindow }: CabRoom): CabWindows => ({ front: { z: frontM, ...windshield }, side: { leftX: leftM, rightX: rightM, ...sideWindow } })
/** 灰尘平时留多亮、灯正照着时再加多少，推定 */
const DUST = { quiet: 0.55, swept: 1.3, inStation: 0.7 } as const
/** 灯迎面照着挡风玻璃上的灰尘：越近越亮，从头顶过去就没了。steady 时取沿线的平均 */
export function dustLevel({ lampAt, lampSteady, areaAt, areaAxis, areaHalfM }: LampUniforms): number {
  const glow = (aheadM: number): number => 1 / (1 + (aheadM / 3) ** 2) * smooth(0.9, 2.6, aheadM)
  let now = 0, even = 0
  for (const { z, w } of lampAt.value) {
    now += w * glow(-z)
    // 前方一个灯距里有几分灯，乘上一轮的平均值
    even += w * Math.max(0, 1 - Math.abs(-z - 5) / 10) * DUST_MEAN
  }
  const [area] = areaAt.value, beyondM = area ? Math.max(0, Math.abs(area.dot(areaAxis.value)) - areaHalfM.value) : Infinity
  return DUST.quiet + DUST.swept * mix(now, even, lampSteady.value) + DUST.inStation * Math.exp(-beyondM / 7)
}
/** 上面 glow 走完一个灯距的平均，沿线积分除以灯距 */
const DUST_MEAN = 0.31

/** 驾驶室里的底光：固定的一片冷光、窗外是日光时、在洞里时。日光要压得过隧道灯扫过的那一下 */
const PLAIN = { key: 1.7, fill: 1.15 } as const, DAY = { key: 3.6, fill: 2.6 } as const, DIM = { key: 0.4, fill: 0.8 } as const
/** 给了 lamps 就由隧道和车站的灯照亮；不给时是固定的一片冷光，单独看台面用 */
export function createCab(...given: Parameters<typeof cabSteps>): Cab {
  const work = cabSteps(...given)
  for (;;) { const step = work.next(); if (step.done) return step.value }
}
/** 分几步搭，一帧做一步，正在画着的页面不会顿住。中途不要了就调 return，搭了一半的当场拆干净 */
export function* cabSteps(renderer: WebGLRenderer, words: CabWords, lamps?: LampUniforms, { room = ROOM_A, gauge, cover: createCover, hasFoldedSeat }: Omit<CabStyle, 'id'> = {}): Generator<void, Cab> {
  const environment = createCabEnvironment(renderer)
  /** 到这一步为止搭好的东西怎么拆。搭完了归调用方，这里不再管 */
  let drop = (): void => environment.dispose()
  try {
    const glyphs = layoutLabels(cabLabels(words))
    yield
    const materials = createCabMaterials(environment, glyphs, lamps && { lamps, windows: windowsOf(room) })
    drop = () => materials.dispose()
    yield
    const scene = new Scene(), camera = new PerspectiveCamera(58, 1, 0.05, 10), panel = createConsole(materials, glyphs, gauge)
    const skin = applySkin(materials.plastic)
    scene.environment = materials.environment
    scene.environmentIntensity = 0.85
    // 有灯照进来时只留一点底光，看得清台面；没有时左前上方一片冷光，顶上一点漫射
    const key = new DirectionalLight(0xe6f0ee, lamps ? DIM.key : PLAIN.key), fill = new HemisphereLight(0xa9bcc4, 0x23282b, lamps ? DIM.fill : PLAIN.fill)
    key.position.set(-0.9, 1.5, 0.55)
    scene.add(key, fill)

    panel.object.position.set(0, PANEL.y, PANEL.z)
    panel.object.rotation.x = -PANEL.tiltRad
    scene.add(panel.object)
    const cover = createCover?.(panel.object, materials, glyphs)
    const dropDesk = (): void => {
      cover?.dispose()
      panel.dispose()
      skin.dispose()
      scene.traverse((item) => { if (item instanceof Mesh) (item as Mesh<BufferGeometry>).geometry.dispose() })
      materials.dispose()
    }
    drop = dropDesk
    yield
    /** 盖着的时候台面不能点，倒影里也没有它 */
    let open = 1
    scene.add(...solidsOfRoom(room, { hasFoldedSeat }).build(materials))
    const dust = pane(materials.dust, room.windshield, room.frontM - 0.02)
    const mirror = pane(materials.reflection, MIRROR, room.frontM - 0.015)
    const grime = createGrime(room), glow = createCabGlow(room, BUTTONS.map((id) => ({ ...KEY_AREAS[id], widthM: CAP.widthM + 0.0106, heightM: CAP.heightM + 0.0106 })), { x: LEVER_X, y: HANDLE.y, widthM: 0.036, heightM: 0.185 })
    panel.object.add(glow.desk)
    scene.add(dust, mirror, grime.mesh, ...glow.room)
    // 没给灯的时候是单独看台面，不算天黑
    glow.set(lamps ? 1 : 0)
    grime.light(lamps ? 0 : 1)
    scene.traverse((item) => { if (item instanceof Mesh && (item as Mesh<BufferGeometry, Material>).material.transparent) item.layers.set(GLASS) })
    for (const light of [key, fill]) light.layers.enable(GLASS)
    let painted = ''
    function draw(target: WebGLRenderer, layers: readonly number[]): void {
      const { autoClear } = target
      target.autoClear = false
      camera.layers.disableAll()
      for (const layer of layers) camera.layers.enable(layer)
      target.render(scene, camera)
      target.autoClear = autoClear
    }

    drop = () => undefined
    return {
      scene, camera,
      update(reading) {
        panel.update(reading)
        glow.desk.visible = !reading.cover
        open = cover?.update(reading) ?? 1
        const { lamps, limitKmh, next, ready, timeS, isSteady } = reading, speedKmh = Math.round(reading.speedKmh)
        const isFlashing = lamps.emergency && (isSteady || isFlashOn(timeS)), seen = JSON.stringify([lamps, limitKmh, speedKmh, next !== null, ready, isFlashing, open === 1])
        if (seen === painted) return
        painted = seen
        const marks = open === 1 ? mirrorMarks({ ...reading, speedKmh }, isFlashing) : []
        materials.paintReflection(gauge ? marks.filter(isOffDial) : marks)
      },
      follow({ fov, aspect }, { yaw, pitch }) {
        if (camera.fov !== fov || camera.aspect !== aspect) {
          camera.fov = fov
          camera.aspect = aspect
          camera.updateProjectionMatrix()
          panel.object.scale.setScalar(Math.min(1, aspect / FULL_ASPECT))
        }
        camera.rotation.set(pitch, -yaw, 0, 'YXZ')
        if (lamps) materials.lightDust(dustLevel(lamps))
        scene.updateMatrixWorld()
        camera.updateMatrixWorld()
      },
      setDaylight(sky) {
        key.intensity = mix(DIM.key, DAY.key, sky)
        fill.intensity = mix(DIM.fill, DAY.fill, sky)
        glow.set(1 - sky)
        grime.light(sky)
      },
      render(target) {
        target.clearDepth()
        draw(target, [SOLID, GLASS])
      },
      renderSolid(target) { draw(target, [SOLID]) },
      renderGlass(target) { draw(target, [GLASS]) },
      controls() {
        const boxes = new Map<CabKey, ScreenBox>()
        if (open < 1) return boxes
        for (const key of CAB_KEYS) {
          const box = projectArea(KEY_AREAS[key], panel.object, camera)
          if (box) boxes.set(key, box)
        }
        return boxes
      },
      dispose() {
        grime.dispose()
        glow.dispose()
        dropDesk()
      },
    }
  } finally { drop() }
}

/** 驾驶室从地板下到顶上，以眼睛为 0 */
const CAB_SPAN = { bottomM: -1.7, topM: 1.5 } as const
const DOWN = new Vector3(0, -1, 0)
const CAB_LID = new Plane()
/** 收着台面时画它用的剖面，着色器提前编时也要有 */
export const CAB_PLANES: readonly Plane[] = [CAB_LID]
const NO_PLANES: Plane[] = []
/** shown 是还剩多少，1 完整。拉远时从顶上往下收，看得出是揭开，不是突然换了一幅 */
export function renderCab(cab: Pick<Cab, 'render'>, renderer: WebGLRenderer, shown: number): void {
  if (shown < 1) renderer.clippingPlanes = [CAB_LID.set(DOWN, mix(CAB_SPAN.bottomM, CAB_SPAN.topM, shown))]
  cab.render(renderer)
  renderer.clippingPlanes = NO_PLANES
}

/** 隧道里驾驶室占最前面的这一段深度，窗外用后面的 */
export const CAB_DEPTH = 0.05
/** 窗外不挪位置时驾驶室占的一段。取一半，紧贴着的两个面才分得出前后；窗外两倍近平面以内没有东西，盖不着 */
const CAB_HALF = 0.5
/**
 * 驾驶台盖住四成画面，底下的窗外不用算。先画驾驶室的实体，深度压在最前面的一小段里；
 * 被挡住的像素一碰就退掉；最后叠上字和玻璃。画出来和先窗外后驾驶室一样。
 * 窗外的深度从 worldFrom 起，不给就和不画驾驶室时一位不差
 */
export function renderBehindCab(cab: Pick<Cab, 'renderSolid' | 'renderGlass'>, renderer: WebGLRenderer, world: (nearest: number) => void, worldFrom = 0): void {
  const gl = renderer.getContext(), cabTo = worldFrom || CAB_HALF
  renderer.clear()
  gl.depthRange(0, cabTo)
  cab.renderSolid(renderer)
  gl.depthRange(worldFrom, 1)
  renderer.autoClear = false
  world(cabTo)
  renderer.autoClear = true
  gl.depthRange(0, cabTo)
  cab.renderGlass(renderer)
  gl.depthRange(0, 1)
}

/** 台面上的一块落在画面哪里 */
function projectArea({ x, y, widthM, heightM }: Area, panel: Group, camera: PerspectiveCamera): ScreenBox | null {
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a = 0, b = 0]) => new Vector3(x + a * widthM / 2, y + b * heightM / 2, 0.012).applyMatrix4(panel.matrixWorld).applyMatrix4(camera.matrixWorldInverse))
  if (corners.some(({ z }) => z > -camera.near)) return null // 有一角在眼睛后面，投影没有意义
  const points = corners.map((corner) => corner.applyMatrix4(camera.projectionMatrix)), [a, b, c, d] = points
  if (!a || !b || !c || !d) return null
  // 斜着看是梯形。每条边取中点，相邻的两块才既不相叠也不留缝
  const left = (a.x + d.x + 2) / 4, right = (b.x + c.x + 2) / 4, top = (2 - c.y - d.y) / 4, bottom = (2 - a.y - b.y) / 4
  return right <= 0 || left >= 1 || bottom <= 0 || top >= 1 ? null : { left, top, width: right - left, height: bottom - top }
}

function pane(material: Material, { left, right, bottom, top }: { left: number; right: number; bottom: number; top: number }, z: number): Mesh<BufferGeometry> {
  const mesh = new Mesh<BufferGeometry>(new PlaneGeometry(right - left, top - bottom), material)
  mesh.position.set((left + right) / 2, (bottom + top) / 2, z)
  mesh.renderOrder = -1 // 先于台面上的字，都是透明的
  return mesh
}

// ---- 倒影：把台面上发光的东西上下颠倒画成一张小图 ----

const MIRROR = { left: -0.98, right: 0.98, bottom: -0.16, top: 0.27 } as const
/** 小图的宽和高各对应台面上多少 m，与 MIRROR 同比例 */
const MIRROR_SPAN = { x: 1.36, y: 0.3 } as const

/** 换了速度表，倒影里就不画指针和刻度 */
const isOffDial = ({ x }: GlowMark): boolean => Math.abs(x - 0.5) * MIRROR_SPAN.x > GAUGE.outerM

function mirrorMarks({ lamps, limitKmh, topKmh = limitKmh, speedKmh, next, ready }: CabReading, isFlashing: boolean): GlowMark[] {
  const maxKmh = dialMaxKmh(topKmh)
  const mark = ({ x, y, widthM, heightM }: Area, hex: number, strength: number, turnRad = 0): GlowMark =>
    ({ x: x / MIRROR_SPAN.x + 0.5, y: y / MIRROR_SPAN.y + 0.5, width: widthM / MIRROR_SPAN.x, height: heightM / MIRROR_SPAN.y, turnRad, hex, strength })
  const alongDial = (kmh: number, fromM: number, toM: number, widthM: number, hex: number, strength: number): GlowMark => {
    const angle = needleAngle(kmh, maxKmh), middleM = (fromM + toM) / 2
    return mark({ x: middleM * Math.sin(angle), y: middleM * Math.cos(angle), widthM, heightM: toM - fromM }, hex, strength, angle)
  }
  return [
    ...scaleOf(maxKmh).map((kmh) => alongDial(kmh, 0.088, 0.101, 0.006, COLORS.white, 0.8)),
    alongDial(limitKmh, 0.074, 0.104, 0.013, GAUGE_COLORS.limit, 1), alongDial(speedKmh, 0, 0.074, 0.009, GAUGE_COLORS.speed, 1),
    ...CAB_LAMPS.map((lamp) => {
      const isEmergency = lamp === 'braking' && lamps.emergency, isOn = isEmergency ? isFlashing : lamps[lamp]
      return mark({ x: LAMP_XS[lamp], y: LAMP_Y, ...LAMP_SIZE }, isEmergency ? LIT.red : LAMP_LIT[lamp], isOn ? 1 : 0.06)
    }),
    ...BUTTONS.map((key) => mark({ ...KEY_AREAS[key], widthM: 0.09, heightM: 0.016 }, COLORS.white, ready.includes(key) ? 1 : 0.35)),
    ...(next ? [mark({ ...NEXT, widthM: 0.26, heightM: 0.02 }, LIT.amber, 0.8)] : []),
  ]
}
