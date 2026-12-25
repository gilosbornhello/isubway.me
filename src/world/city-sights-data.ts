import data from '../../data/shanghai/city-sights.json'
import { pathPoints } from '../line/shanghai-city.ts'
import { packLine } from '../line/shanghai-geo.ts'
import type { Area } from '../line/shanghai-schema.ts'
import type { Area as Surface, Flat, Rgb } from './city-geometry.ts'

// 沿途地标的位置、外框和占地。依据见 data/shanghai/city-sights.md。

export interface Fact { readonly value: number; readonly level: string; readonly source?: string; readonly why?: string }
export interface SightPart { readonly osm: string; readonly at: readonly number[]; readonly turnDeg: number; readonly wideM: number; readonly deepM: number; readonly topM: Fact; readonly outline: readonly number[] }
export interface Sight { readonly id: string; readonly name: string; readonly look: string; readonly parts: readonly SightPart[]; readonly towers?: { readonly topM: Fact; readonly at: readonly (readonly number[])[]; readonly note: string } }
export interface SightBridge {
  readonly id: string; readonly name: string; readonly osm: string; readonly kind: string; readonly look: string
  readonly at: readonly number[]; readonly axisDeg: number; readonly topM: Fact
  readonly mainSpanM?: Fact; readonly cablesPerSide?: Fact; readonly tower?: string; readonly lengthM?: Fact; readonly wideM?: Fact
}
export interface Hill { readonly id: string; readonly name: string; readonly osm: string; readonly at: readonly number[]; readonly topM: Fact; readonly radiusM: Fact }
export interface Lake { readonly id: string; readonly name: string; readonly osm: string; readonly at: readonly number[]; readonly outline: readonly number[]; readonly holes: readonly (readonly number[])[] }
export interface UseArea { readonly use: string; readonly radiusM: number; readonly stations: readonly string[]; readonly level: string; readonly why: string }

export const SIGHT_DATA: {
  readonly sources: Readonly<Record<string, { readonly publisher: string; readonly title: string; readonly url: string; readonly checked: string }>>
  readonly sights: readonly Sight[]; readonly bridges: readonly SightBridge[]; readonly hills: readonly Hill[]; readonly lakes: readonly Lake[]
  readonly track: { readonly points: readonly number[]; readonly halfM: Fact }; readonly areas: readonly UseArea[]
} = data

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

/** 示意的楼、树和街道都要让开的地方：外框、山脚、湖、桥塔和赛道 */
export function sightGrounds(): Area[] {
  const { sights, hills, lakes, bridges, track } = SIGHT_DATA, course = pathPoints([...track.points])
  return [
    ...sights.flatMap(({ name, parts }) => parts.map(({ outline }) => area(name, outline))),
    ...hills.map(({ name, at, radiusM }) => area(name, circle(spotOf(at), radiusM.value))),
    ...lakes.map(({ name, outline }) => area(name, outline)),
    ...bridges.flatMap(({ name, at, axisDeg, mainSpanM }) => (mainSpanM ? bridgeFeet({ at, axisDeg, mainSpanM }).map((foot) => area(name, strip(foot, axisDeg, 24, TOWER_PAD_M))) : [])),
    // 赛道一圈连里面的草地都空着
    area('赛道', packed([...course, ...course.slice(0, 1)])),
  ]
}
/** 主跨两头，塔或拱脚站的地方 */
export function bridgeFeet({ at, axisDeg, mainSpanM }: Pick<SightBridge, 'at' | 'axisDeg' | 'mainSpanM'>): Flat[] {
  const { x, z } = spotOf(at), halfM = (mainSpanM?.value ?? 0) / 2
  return [-1, 1].map((side) => ({ x: x + side * halfM * Math.cos(radOf(axisDeg)), z: z + side * halfM * Math.sin(radOf(axisDeg)) }))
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
/** 300 m 以上的新地标，周围也当作高楼区 */
export const sightCores = (leastM: number): Flat[] => SIGHT_DATA.sights.flatMap(({ parts }) => parts.filter(({ topM }) => topM.value >= leastM).map(({ at }) => spotOf(at)))
/** 离最近一座新画的大桥多远 */
export const toBridgeM = ({ x, z }: Flat): number => Math.min(...SIGHT_DATA.bridges.filter(({ mainSpanM }) => mainSpanM).map(({ at }) => { const own = spotOf(at); return Math.hypot(own.x - x, own.z - z) }))
