// 公开的设计最小半径，用来给由地图折线算出的半径兜底。数值直接从资料核对文件里取，不另抄一份。
import { readFileSync } from 'node:fs'
import type { RouteGeometry } from '../src/line/shanghai-route.ts'
import type { LimitSource } from '../src/line/metro-limits.ts'

interface Fact { readonly item: string; readonly value: unknown; readonly sources: readonly string[] }
interface Section { readonly from: string; readonly to: string; readonly minRadiusM: number }
interface Research { readonly sources: Readonly<Record<string, LimitSource>>; readonly lines: Readonly<Record<string, { readonly facts: readonly Fact[] }>> }
const research = JSON.parse(readFileSync(new URL('../data/shanghai/research/lines-10-18-pujiang.json', import.meta.url), 'utf8')) as Research

/** 从哪站到哪站，半径不会比 radiusM 小。isSurveyed 是逐区间列出的方案半径，否则是整段的设计标准（困难条件） */
export interface RadiusFloor { readonly line: string; readonly from: string; readonly to: string; readonly radiusM: number; readonly source: string; readonly isSurveyed: boolean }

/** 各份环评管到哪里。没列的线和区段没查到最小半径，不兜底 */
const SCOPES: readonly (readonly [line: string, from: string, to: string, source: string])[] = [
  ['10', 'xinjiangwancheng', 'jilong-road', 'eia-10-2'],
  ['13', 'middle-huaxia-road', 'zhangjiang-road', 'eia-13-3'],
  ['14', 'fengbang', 'guiqiao-road', 'eia-14'],
  ['15', 'gucun-park', 'zizhu-hi-tech-park', 'eia-15'],
  ['16', 'longyang-road', 'dishui-lake', 'eia-16'],
  ['17', 'hongqiao-railway-station', 'oriental-land', 'eia-17'],
  ['17', 'oriental-land', 'xicen', 'eia-17w'],
  ['18', 'south-changjiang-road', 'kangwen-road', 'eia-18-2'],
  ['pujiang', 'huizhen-road', 'shendu-highway', 'wiki-pujiang'],
]
function hardestM(line: string, source: string): number {
  const value = research.lines[line]?.facts.find(({ item, sources }) => item === '最小曲线半径' && sources.includes(source))?.value
  const radiusM = typeof value === 'object' && value !== null && '困难' in value ? value.困难 : null
  if (typeof radiusM !== 'number') throw new Error(`${line} 号线的资料里没有 ${source} 的困难最小半径`)
  return radiusM
}
/** 逐区间的表在文件里的哪一层不重要，认字段就行 */
function sectionsIn(node: unknown): Section[] {
  if (typeof node !== 'object' || node === null) return []
  if ('minRadiusM' in node && 'from' in node && 'to' in node) return [node as Section]
  return Object.values(node).flatMap(sectionsIn)
}
export const FLOORS: readonly RadiusFloor[] = [
  ...SCOPES.map(([line, from, to, source]) => ({ line, from: `${line}/${from}`, to: `${line}/${to}`, radiusM: hardestM(line, source), source, isSurveyed: false })),
  ...sectionsIn(research.lines['18']).map(({ from, to, minRadiusM }) => ({ line: '18', from, to, radiusM: minRadiusM, source: 'eia-18-1', isSurveyed: true })),
]
export const FLOOR_SOURCES: Readonly<Record<string, LimitSource>> = Object.fromEntries([...new Set(FLOORS.map(({ source }) => source))].map((id) => {
  const source = research.sources[id]
  if (!source) throw new Error(`资料里没有来源 ${id}`)
  const { title, publisher, url, date, accessed, scope } = source
  return [id, { title, publisher, url, date, accessed, scope }]
}))

export interface FloorSpan extends RadiusFloor { readonly fromM: number; readonly toM: number }
/** 这条交路上的兜底区段。order 是这条线最全的站序，只开一段的交路也认得出自己在哪。到了交路自己的头一站、末一站，就管到轨道尽头 */
export function floorsOn({ info: { line, stops }, loop, lengthM }: Pick<RouteGeometry, 'info' | 'loop' | 'lengthM'>, order: readonly string[]): FloorSpan[] {
  if (loop) return []
  return FLOORS.filter((floor) => floor.line === line).flatMap((floor) => {
    const a = order.indexOf(floor.from), b = order.indexOf(floor.to)
    if (a < 0 || b < 0) throw new Error(`线网里没有 ${floor.from} 或 ${floor.to}`)
    const inside = stops.filter(({ station }) => { const i = order.indexOf(station); return i >= Math.min(a, b) && i <= Math.max(a, b) }), first = inside[0], last = inside.at(-1)
    return !first || !last || first === last ? [] : [{ ...floor, fromM: first === stops[0] ? 0 : first.m, toM: last === stops.at(-1) ? lengthM : last.m }]
  })
}
