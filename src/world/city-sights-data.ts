import data from '../../data/shanghai/city-sights.json'
import shapes from '../../data/shanghai/sight-shapes.json'
import { cityRaw, isShanghai } from '../line/city-facts.ts'
import { pathPoints } from '../line/shanghai-city.ts'
import { spanBridges } from '../line/span-bridges.ts'
import { packLine } from '../line/shanghai-geo.ts'
import type { Area } from '../line/shanghai-schema.ts'
import type { Area as Surface, Flat, Rgb } from './city-geometry.ts'
import type { Shapes } from './sight-kit.ts'

// 沿途地标的位置、外框和占地。依据见 data/shanghai/city-sights.md。

export interface Fact { readonly value: number; readonly level: string; readonly source?: string; readonly why?: string }
export interface SightPart { readonly osm: string; readonly at: readonly number[]; readonly turnDeg: number; readonly wideM: number; readonly deepM: number; readonly topM: Fact; readonly outline: readonly number[] }
export interface Plaza { readonly osm: string; readonly outline: readonly number[]; readonly holes?: readonly (readonly number[])[] }
export interface Sight { readonly id: string; readonly name: string; readonly look: string; readonly parts: readonly SightPart[]; /** 紧挨着的广场，地图上画成一块的。铺地，不长树 */ readonly plazas?: readonly Plaza[]; /** 立在山上的，脚下比四周高多少 */ readonly baseRiseM?: number; readonly towers?: { readonly topM: Fact; readonly at: readonly (readonly number[])[]; readonly note: string } }
export interface SightBridge {
  readonly id: string; readonly name: string; readonly osm: string; readonly kind: string; readonly look: string
  readonly at: readonly number[]; readonly axisDeg: number; readonly topM: Fact
  readonly mainSpanM?: Fact; readonly cablesPerSide?: Fact; readonly tower?: string; readonly lengthM?: Fact; readonly wideM?: Fact
  /** 轨道桥自己托着的一段有多长，底下不立示意的桥墩 */ readonly selfHeldM?: Fact
  /** 每座塔的位置。写了的，桥面也由这里画：别的城的真街道只到轨道两边，大桥多半不在里面 */ readonly towersAt?: readonly (readonly number[])[]
}
export interface Hill { readonly id: string; readonly name: string; readonly osm: string; readonly at: readonly number[]; readonly topM: Fact; /** 比坡脚高多少。别的城山脚不在海平面，按这个画 */ readonly riseM?: number; readonly radiusM: Fact }
export interface Lake { readonly id: string; readonly name: string; readonly kind?: string; readonly osm: string; readonly at: readonly number[]; readonly outline: readonly number[]; readonly holes: readonly (readonly number[])[] }
export interface UseArea { readonly use: string; readonly radiusM: number; readonly stations: readonly string[]; readonly level: string; readonly why: string }

interface SightData {
  readonly sources: Readonly<Record<string, { readonly publisher: string; readonly title: string; readonly url: string; readonly checked: string }>>
  readonly sights: readonly Sight[]; readonly bridges: readonly SightBridge[]; readonly hills: readonly Hill[]; readonly lakes: readonly Lake[]
  readonly track: { readonly points: readonly number[]; readonly halfM: Fact }; readonly areas: readonly UseArea[]
}
/** 没有登记地标的城一样也不画 */
const NONE: SightData = { sources: {}, sights: [], bridges: [], hills: [], lakes: [], track: { points: [], halfM: { value: 0, level: 'unknown' } }, areas: [] }
/** 上海以外的城：地标只画写了外形的，其余留在资料里 */
let read: { readonly raw: unknown; readonly value: SightData } | null = null
function own(): SightData {
  if (isShanghai()) return data
  const raw = cityRaw('city-sights')
  if (raw === undefined) return NONE
  if (read?.raw !== raw) { const all = { ...NONE, ...(raw as Partial<SightData>) }, drawn = sightShapes().sights; read = { raw, value: { ...all, sights: all.sights.filter(({ id }) => drawn[id]) } } } // 格式由 sight-kit 用例逐项查
  return read.value
}
/** 用到时才看是哪座城 */
export const SIGHT_DATA: SightData = {
  get sources() { return own().sources }, get sights() { return own().sights }, get bridges() { return own().bridges }, get hills() { return own().hills },
  get lakes() { return own().lakes }, get track() { return own().track }, get areas() { return own().areas },
}

/** 照资料搭的那些地标怎么搭 */
const NO_SHAPES: Shapes = { colors: {}, sights: {} }
export const sightShapes = (): Shapes => (isShanghai() ? shapes : cityRaw('sight-shapes') ?? NO_SHAPES) as Shapes // 单元测试 sight-kit 逐项查过格式

/** 厘米、y 朝北，换成画面上的米、z 朝南 */
export const spotOf = ([xCm = 0, yCm = 0]: readonly number[]): Flat => ({ x: xCm / 100, z: -yCm / 100 })
export const radOf = (deg: number): number => deg * Math.PI / 180

const area = (name: string, points: readonly number[]): Area => ({ name, way: 0, points: [...points] })
const packed = (points: readonly Flat[]) => packLine(points.map(({ x, z }) => [Math.round(x * 100), Math.round(-z * 100)]))
const circle = ({ x, z }: Flat, radiusM: number) => packed(Array.from({ length: 25 }, (_, i) => { const a = i / 24 * 2 * Math.PI; return { x: x + radiusM * Math.cos(a), z: z + radiusM * Math.sin(a) } }))
/** 顺着 deg 方向长 lengthM、宽 wideM 的一块 */
const strip = ({ x, z }: Flat, deg: number, lengthM: number, wideM: number) => {
  const c = Math.cos(radOf(deg)), s = Math.sin(radOf(deg))
  return packed([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([p = 0, q = 0]) => { const a = p * lengthM / 2, b = q * wideM / 2; return { x: x + a * c - b * s, z: z + a * s + b * c } }))
}
/** 塔脚离桥中线多远，桥塔占地多大 */
export const TOWER_PAD_M = 64

/** 楼脚下铺地伸出去这么宽。另写了 yardM 的照写的 */
const APRON_M = 7
/** 外框往外放宽 */
const widened = ({ outline, at }: SightPart, moreM: number): Flat[] => {
  const own = spotOf(at)
  return pathPoints([...outline]).map(({ x, z }) => { const dx = x - own.x, dz = z - own.z, r = Math.hypot(dx, dz) || 1; return { x: x + dx / r * moreM, z: z + dz / r * moreM } })
}
/** 地标四周的铺地：楼脚下一圈，和紧挨着的广场。立在山上、水边的不铺 */
export function sightPaving(color: Rgb): Surface[] {
  return SIGHT_DATA.sights.flatMap(({ id, parts, plazas = [] }) => {
    const { isBare, yardM = APRON_M } = sightShapes().sights[id] ?? {}
    return [...(id === 'sheshan-basilica' || isBare ? [] : parts.map((part) => ({ outer: widened(part, yardM), color }))), ...plazas.map(({ outline, holes = [] }) => ({ outer: pathPoints([...outline]), holes: holes.map((hole) => pathPoints([...hole])), color }))]
  })
}
/** 没有写明台基、广场的地标，脚下往外放宽这么多的一圈。立在山上的不算 */
export function sightFeet(moreM: number): Flat[][] {
  return SIGHT_DATA.sights.flatMap(({ id, parts, plazas = [] }) => {
    const { isBare, yardM } = sightShapes().sights[id] ?? {}
    return isBare || yardM !== undefined || plazas.length > 0 ? [] : parts.filter(({ at }) => !SIGHT_DATA.hills.some((hill) => { const a = spotOf(at), b = spotOf(hill.at); return Math.hypot(a.x - b.x, a.z - b.z) < hill.radiusM.value })).map((part) => widened(part, moreM))
  })
}
const cleared = ({ id, name, parts: [first] }: Sight): Area[] => { const clearM = sightShapes().sights[id]?.clearM; return clearM && first ? [area(name, circle(spotOf(first.at), clearM))] : [] }
/** 过江大桥的塔、锚碇、石砌的引桥和山坡上那条路占的地方。isAll 连引桥跨横街的几截一起算，那里能走车，不能长树 */
const spanGrounds = (isAll = false): Area[] => spanBridges().flatMap(({ name, at: [x, z], axisDeg, centreM, towers, shape, hill, gaps = [] }) => [...(isAll && shape?.walls ? gaps.map(([from, to]) => [from, to, 14] as const) : []), ...shape?.walls ?? [], ...towers?.at.map((s) => [s - 14, s + 14, 24] as const) ?? [], ...shape?.anchors ?? [], ...(hill ? [[hill.from, hill.to, hill.halfM] as const] : [])].map(([from, to, halfM]) => { const s = (from + to) / 2, c = Math.cos(radOf(axisDeg)), n = Math.sin(radOf(axisDeg)); return area(name, strip({ x: x + s * c - centreM * n, z: z + s * n + centreM * c }, axisDeg, to - from, halfM * 2)) }))
/** 树和小件要让开的地方：地标脚下、它的石台和广场、山脚。真实街区的树也照这个让 */
export function sightYards(): Area[] {
  return [
    ...sightPaving([0, 0, 0]).map(({ outer }) => area('铺地', packed(outer))),
    ...SIGHT_DATA.sights.flatMap((sight) => [...sight.parts.map(({ outline }) => area(sight.name, outline)), ...cleared(sight)]),
    ...SIGHT_DATA.hills.map(({ name, at, radiusM }) => area(name, circle(spotOf(at), radiusM.value))),
    ...spanGrounds(true),
  ]
}
/** 登记过的湖、江和海湾 */
export const lakeAreas = (): Area[] => SIGHT_DATA.lakes.map(({ name, outline, holes }): Area => ({ ...area(name, outline), holes: holes.map((hole) => [...hole]) }))
/** 真实街区里不种树、不摆小件的地方。登记过的湖、江和海湾画在街区上面，街区的绿地有画过岸线的，树不能跟着种进水里 */
export const treelessAreas = (): Area[] => [...sightYards(), ...lakeAreas()]
/** 示意的楼、树和街道都要让开的地方：外框、山脚、湖、桥塔和赛道 */
export function sightGrounds(): Area[] {
  const { sights, hills, bridges, track } = SIGHT_DATA, course = pathPoints([...track.points])
  return [
    ...sights.flatMap(({ name, parts }) => parts.map(({ outline }) => area(name, outline))),
    ...sights.flatMap(cleared),
    ...sights.flatMap(({ id, name, parts, plazas = [] }) => { const { yardM } = sightShapes().sights[id] ?? {}; return [...(yardM ? parts.map((part) => area(name, packed(widened(part, yardM)))) : []), ...plazas.map(({ outline }) => area(name, outline))] }),
    ...hills.map(({ name, at, radiusM }) => area(name, circle(spotOf(at), radiusM.value))),
    ...lakeAreas(),
    ...bridges.flatMap(({ name, axisDeg, mainSpanM, ...own }) => (mainSpanM ? bridgeFeet({ axisDeg, mainSpanM, ...own }).map((foot) => area(name, strip(foot, axisDeg, 24, TOWER_PAD_M))) : [])),
    ...spanGrounds(),
    // 赛道一圈连里面的草地都空着
    ...(course.length > 0 ? [area('赛道', packed([...course, ...course.slice(0, 1)]))] : []),
  ]
}
/** 主跨两头，塔或拱脚站的地方 */
export function bridgeFeet({ at, axisDeg, mainSpanM, towersAt }: Pick<SightBridge, 'at' | 'axisDeg' | 'mainSpanM' | 'towersAt'>): Flat[] {
  if (towersAt) return towersAt.map(spotOf)
  const { x, z } = spotOf(at), halfM = (mainSpanM?.value ?? 0) / 2
  return [-1, 1].map((side) => ({ x: x + side * halfM * Math.cos(radOf(axisDeg)), z: z + side * halfM * Math.sin(radOf(axisDeg)) }))
}
/** 在自己有桥身的轨道桥上：桥墩桥自己画，示意的不立 */
export function isOnOwnBridge({ x, z }: Flat): boolean {
  return SIGHT_DATA.bridges.some(({ at, axisDeg, selfHeldM }) => {
    if (!selfHeldM) return false
    const own = spotOf(at), c = Math.cos(radOf(axisDeg)), s = Math.sin(radOf(axisDeg)), dx = x - own.x, dz = z - own.z
    return Math.abs(dx * c + dz * s) < selfHeldM.value / 2 && Math.abs(dz * c - dx * s) < 8
  })
}
/** 大桥主跨下面不立普通桥墩 */
export function isUnderSpan({ x, z }: Flat): boolean {
  return SIGHT_DATA.bridges.some(({ at, axisDeg, mainSpanM }) => {
    if (!mainSpanM) return false
    const own = spotOf(at), c = Math.cos(radOf(axisDeg)), s = Math.sin(radOf(axisDeg)), dx = x - own.x, dz = z - own.z
    return Math.abs(dx * c + dz * s) < mainSpanM.value / 2 + 14 && Math.abs(dz * c - dx * s) < TOWER_PAD_M / 2
  })
}
export const lakeSurfaces = (color: Rgb): Surface[] => SIGHT_DATA.lakes.map(({ outline, holes }) => ({ outer: pathPoints([...outline]), holes: holes.map((hole) => pathPoints([...hole])), color }))
/** 远看时河岸隔这么远留一个点就够 */
const SHORE_M = 60
/** 每一片河面的岸线，头尾接上。海和湖不要：它们再远也有好多个像素宽 */
export const riverShores = (): Flat[][] => SIGHT_DATA.lakes.filter(({ kind }) => kind === 'river').flatMap(({ outline }) => {
  const line: Flat[] = []
  for (const p of pathPoints([...outline])) { const last = line.at(-1); if (!last || Math.hypot(p.x - last.x, p.z - last.z) >= SHORE_M) line.push(p) }
  const [first] = line
  return first && line.length > 2 ? [[...line, first]] : []
})
/** 300 m 以上的新地标，周围也当作高楼区 */
export const sightCores = (leastM: number): Flat[] => SIGHT_DATA.sights.flatMap(({ parts }) => parts.filter(({ topM }) => topM.value >= leastM).map(({ at }) => spotOf(at)))
/** 离最近一座新画的大桥多远 */
export const toBridgeM = ({ x, z }: Flat): number => Math.min(...SIGHT_DATA.bridges.filter(({ mainSpanM }) => mainSpanM).map(({ at }) => { const own = spotOf(at); return Math.hypot(own.x - x, own.z - z) }), ...spanBridges().map(({ at: [u, w] }) => Math.hypot(u - x, w - z)))
