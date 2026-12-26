import config from '../../data/shanghai/metro-forms.json'
import { isFormat, perCity } from './city-facts.ts'
import type { FleetSource } from './metro-fleet.ts'

// 每个分线站的站台形式。资料在 metro-forms.json。形式和开门侧是两件事，画站台要两样一起看。

export const FORM_CONFIG: unknown = config
/** 岛式、侧式、又有岛又有侧、上下叠、没有查到 */
export type PlatformForm = 'island' | 'side' | 'mixed' | 'stacked' | 'unknown'
export interface PlatformFormFact {
  readonly form: PlatformForm
  readonly level: 'public' | 'unknown'
  /** 没有登记的站是 null */
  readonly source: string | null
  /** 归类前的说法，如「双岛式」 */
  readonly note?: string
}
interface RightIsland { readonly route: string; readonly station: string; readonly level: string; readonly source: string; readonly note: string }
type LineForms = { readonly source: string } & { readonly [form in PlatformForm]?: readonly string[] }
interface RawConfig { readonly sources: Readonly<Record<string, FleetSource>>; readonly lines: Readonly<Record<string, LineForms>>; readonly notes: Readonly<Record<string, string>>; readonly rightIsland: readonly RightIsland[] }
// JSON 里的字符串推不出字面量类型。内容由 formProblems 逐项核对，见 metro-forms.test.ts
const forms = perCity('metro-forms', config, (raw) => createForms(raw as RawConfig))

const FORMS = ['island', 'side', 'mixed', 'stacked', 'unknown'] as const satisfies readonly PlatformForm[]
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

interface Pack {
  readonly lines: readonly { readonly id: string; readonly stations: readonly string[] }[]
  readonly routes: readonly { readonly id: string; readonly stops: readonly { readonly station: string }[] }[]
}
/** 逐项检查，返回问题。每条线的每座站恰好一种形式 */
export function formProblems(data: unknown, { lines, routes }: Pack): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'forms') || !isRecord(data.sources) || !isRecord(data.lines) || !isRecord(data.notes)) return ['格式不对']
  const { sources, lines: own, notes } = data, problems: string[] = [], isKnown = (id: unknown): boolean => isText(id) && Object.hasOwn(sources, id)
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const id of Object.keys(own)) if (!lines.some((line) => line.id === id)) problems.push(`没有线路 ${id}`)
  for (const { id, stations } of lines) {
    const line = own[id]
    if (!isRecord(line) || !isKnown(line.source)) { problems.push(`${id} 没有写或来源不对`); continue }
    for (const key of Object.keys(line)) if (key !== 'source' && !FORMS.some((form) => form === key)) problems.push(`${id} 不认得 ${key}`)
    const written = FORMS.flatMap((form) => listOf(line[form])).map((name) => `${id}/${String(name)}`)
    for (const station of written) if (!stations.includes(station)) problems.push(`没有车站 ${station}`)
    for (const station of stations) {
      const count = written.filter((name) => name === station).length
      if (count !== 1) problems.push(`${station} ${count === 0 ? '没有写' : '写了两次'}`)
    }
  }
  for (const [station, note] of Object.entries(notes)) if (!isText(note) || !lines.some(({ stations }) => stations.includes(station))) problems.push(`说明 ${station} 的车站不对`)
  for (const item of listOf(data.rightIsland)) {
    if (!isRecord(item) || !isKnown(item.source) || item.level !== 'public' || !isText(item.note)) { problems.push('rightIsland 有一条没写全'); continue }
    if (!routes.some(({ id, stops }) => id === item.route && stops.some(({ station }) => station === item.station))) problems.push(`${String(item.route)} 不停 ${String(item.station)}`)
  }
  return problems
}

const ABSENT: PlatformFormFact = { form: 'unknown', level: 'unknown', source: null }
const createForms = (raw: RawConfig) => ({ raw, facts: new Map<string, PlatformFormFact>(Object.entries(raw.lines).flatMap(([line, own]) => FORMS.flatMap((form) => (own[form] ?? []).map((name) => {
  const station = `${line}/${name}`, note = raw.notes[station]
  return [station, { form, level: form === 'unknown' ? 'unknown' : 'public', source: own.source, ...(note !== undefined && { note }) }] as const
})))) })

/** 这座站的站台形式。站名用分线站编号，如 11/huaqiao；没有登记的是 unknown */
export const platformFormOf = (station: string): PlatformFormFact => forms().facts.get(station) ?? ABSENT
export function formSourceOf(id: string): FleetSource {
  const source = forms().raw.sources[id]
  if (!source) throw new Error(`没有来源 ${id}`)
  return source
}
/** 这趟车停的是岛还是侧。两侧开门、说不准哪一侧、形式未知的是 null，画面沿用原来的示意 */
export function berthKindOf(route: string, station: string, side: 'left' | 'right' | 'both' | null): 'island' | 'side' | null {
  const { form } = platformFormOf(station)
  if (form === 'unknown' || side === null || side === 'both') return null
  if (form !== 'mixed') return form === 'island' ? 'island' : 'side'
  // 又有岛又有侧：靠右行车，岛在两条轨道中间，开左是岛、开右是侧。例外逐条登记
  return side === 'left' || forms().raw.rightIsland.some((item) => item.route === route && item.station === station) ? 'island' : 'side'
}
