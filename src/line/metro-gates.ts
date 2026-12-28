import config from '../../data/shanghai/metro-gates.json'
import { cityHas, isFormat, perCity } from './city-facts.ts'
import type { FleetSource } from './metro-fleet.ts'

// 每个分线站有没有站台门、是高的还是半高的。资料在 metro-gates.json，逐站列名；没有列出的一律未知，画面不画。

export const GATE_CONFIG: unknown = config
export type GateKind = 'high' | 'half' | 'none' | 'unknown'
interface GateRow {
  readonly kind: GateKind; readonly level: 'public' | 'inferred' | 'unknown'; readonly source: string; readonly hand?: 'first' | 'second'; readonly also?: readonly string[]
  readonly heightM?: number; readonly heightLevel?: 'public' | 'inferred'; readonly since?: string; readonly note?: string
  readonly stations: readonly string[]
  /** 只管这几条交路：同一座站两侧站台不一样时另写一条，盖过整站那一条 */
  readonly routes?: readonly string[]
}
interface Size { readonly value: number; readonly level: string; readonly source: string; readonly note?: string }
interface RawConfig { readonly sources: Readonly<Record<string, FleetSource>>; readonly play: { readonly toleranceM: Size; readonly highM: Size; readonly halfM: Size; readonly endDoorM: Size }; readonly lines: Readonly<Record<string, readonly GateRow[]>> }
/** 画得出来的一座站 */
export interface PlatformGate { readonly isHigh: boolean; readonly heightM: number; /** 车停偏超过这么多，站台门不开 */ readonly toleranceM: number; /** 站台两头给工作人员走的门多宽 */ readonly endDoorM: number }

/** 车停在离停车点 offM 的地方，对不对得上站台门。里程有几万米，两个数相减会差出一点零头，正好停在边上的也算对上 */
export const isAtGate = (toleranceM: number, offM: number): boolean => Math.abs(offM) <= toleranceM + 1e-6

// JSON 里的字符串推不出字面量类型。内容由 gateProblems 逐项核对，见 metro-gates.test.ts
const gates = perCity('metro-gates', config, (raw) => {
  const { play, lines } = raw as RawConfig, known = new Map<string, PlatformGate>()
  for (const [line, rows] of Object.entries(lines)) for (const { kind, heightM, stations, routes } of rows) {
    if (kind !== 'high' && kind !== 'half') continue
    const isHigh = kind === 'high', own: PlatformGate = { isHigh, heightM: heightM ?? (isHigh ? play.highM : play.halfM).value, toleranceM: play.toleranceM.value, endDoorM: play.endDoorM.value }
    for (const name of stations) for (const route of routes ?? ['']) known.set(`${route}|${line}/${name}`, own)
  }
  return { lines, known }
})

/** 这座站的站台门。没有装、没有查到都是 null。站名用分线站编号，如 1/xujiahui；给了交路，先看有没有为它另写 */
export function gateOf(station: string, route = ''): PlatformGate | null {
  if (!cityHas('metro-gates')) return null
  const { known } = gates()
  return known.get(`${route}|${station}`) ?? known.get(`|${station}`) ?? null
}
/** 这条线哪几站有没有，是不是都出自一手资料。多数线只有二手的 */
export const isFirstHand = (line: string): boolean => (cityHas('metro-gates') ? gates().lines[line] : undefined)?.every(({ hand }) => hand === 'first') ?? false
/** 这条线几站高的、几站半高、几站没有装、几站没有查到。为个别交路另写的不重复数。整条线都没有登记是 null */
export function gateCounts(line: string): Readonly<Record<GateKind, number>> | null {
  const rows = cityHas('metro-gates') ? gates().lines[line] : undefined
  if (!rows) return null
  const count = (kind: GateKind) => rows.reduce((sum, row) => sum + (row.kind === kind && !row.routes ? row.stations.length : 0), 0)
  return { high: count('high'), half: count('half'), none: count('none'), unknown: count('unknown') }
}

const KINDS: readonly unknown[] = ['high', 'half', 'none', 'unknown'], LEVELS: readonly unknown[] = ['public', 'inferred']
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
/** 逐项检查，返回问题。写了的线，每座站恰好出现一次；为个别交路另写的不算在内，但交路得是这条线的、停得到这座站 */
export function gateProblems(data: unknown, lines: readonly { readonly id: string; readonly stations: readonly string[]; readonly routes: readonly { readonly id: string; readonly stops: readonly { readonly station: string }[] }[] }[]): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'gates') || !isRecord(data.sources) || !isRecord(data.play) || !isRecord(data.lines)) return ['格式不对']
  const { sources, play } = data, problems: string[] = [], isKnown = (id: unknown): boolean => isText(id) && Object.hasOwn(sources, id)
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const [key, least, most] of [['toleranceM', 0.1, 1], ['highM', 2, 3.2], ['halfM', 1, 1.7], ['endDoorM', 0.9, 1.4]] as const) { const own = play[key]; if (!isRecord(own) || !(Number(own.value) >= least && Number(own.value) <= most) || !LEVELS.includes(own.level) || !isKnown(own.source) || !isText(own.note)) problems.push(`${key} 不对`) }
  for (const [id, rows] of Object.entries(data.lines)) {
    const line = lines.find((own) => own.id === id), seen = new Map<string, number>()
    if (!line) { problems.push(`没有线路 ${id}`); continue }
    listOf(rows).forEach((row, i) => {
      const name = `${id} 的第 ${i + 1} 条`
      if (!isRecord(row) || !KINDS.includes(row.kind) || !isKnown(row.source) || listOf(row.also).some((own) => !isKnown(own)) || listOf(row.stations).length === 0) { problems.push(`${name}没有写全`); return }
      if ((row.kind === 'unknown') !== (row.level === 'unknown') || (row.kind !== 'unknown' && !LEVELS.includes(row.level))) problems.push(`${name}等级不对`)
      if (row.heightM !== undefined && (!LEVELS.includes(row.heightLevel) || !(row.kind === 'high' ? Number(row.heightM) >= 2 : row.kind === 'half' && Number(row.heightM) >= 1 && Number(row.heightM) < 2))) problems.push(`${name}高度不对`)
      if (row.routes !== undefined) {
        const stops = listOf(row.routes).map((route) => line.routes.find((own) => own.id === route)?.stops.map(({ station }) => station) ?? [])
        if (stops.length === 0 || listOf(row.stations).some((station) => stops.some((own) => !own.includes(`${id}/${String(station)}`)))) problems.push(`${name}的交路不对`)
        return
      }
      for (const station of listOf(row.stations)) seen.set(`${id}/${String(station)}`, (seen.get(`${id}/${String(station)}`) ?? 0) + 1)
    })
    for (const station of seen.keys()) if (!line.stations.includes(station)) problems.push(`没有车站 ${station}`)
    for (const station of line.stations) if (seen.get(station) !== 1) problems.push(`${station} ${seen.has(station) ? '写了两次' : '没有写'}`)
  }
  return problems
}
