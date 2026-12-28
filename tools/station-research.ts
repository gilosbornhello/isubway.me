import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FIELD_SHAPES } from '../src/line/station-facts-check.ts'
import { STATION_FIELDS, type StationField } from '../src/line/schema.ts'
import type { CardFact, CardSource, Hand, Level, WrittenStation } from '../src/line/station-facts.ts'
import type { ResearchPack } from '../src/line/station-facts-load.ts'

// 把 data/shanghai/research/ 里逐站查来的资料统一写法，精简成 data/stations/research.json，打开卡片时才下载。
// 用法：node --import tsx tools/station-research.ts
// 约定写在 data/stations/README.md。一条不合格只丢这一条，data:check 会把 problems 全部报出来，也核对精简的那份是不是最新的。

export const RESEARCH_FILE = new URL('../data/stations/research.json', import.meta.url)
const RESEARCH = new URL('../data/shanghai/research/', import.meta.url)
/** 以游戏自己的资料为准：metro-doors.json 和 metro-forms.json。这里不另存一份 */
const ELSEWHERE: readonly string[] = ['doorSide', 'platformType']

export interface Research { readonly stations: readonly WrittenStation[]; readonly problems: readonly string[] }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const pickText = (node: Record<string, unknown>, ...keys: readonly string[]): string | null => { for (const key of keys) { const own = textOf(node[key]); if (own !== null) return own } return null }

/** 各种写法都认，见任务书「公开一手 / 公开二手 / 推定 / 未知」 */
const LEVELS: Readonly<Record<string, readonly [Level, Hand | null]>> = {
  measured: ['measured', null], 实测: ['measured', null], public: ['public', null], 公开: ['public', null], inferred: ['inferred', null], 推定: ['inferred', null], unknown: ['unknown', null], 未知: ['unknown', null],
  公开一手: ['public', 'first'], 'public-primary': ['public', 'first'], 'public-first': ['public', 'first'], primary: ['public', 'first'],
  公开二手: ['public', 'second'], 'public-secondary': ['public', 'second'], 'public-second': ['public', 'second'], secondary: ['public', 'second'],
}
const FIELD_NAMES: Readonly<Record<string, StationField>> = {
  ...Object.fromEntries(STATION_FIELDS.map((field) => [field, field])),
  openedOn: 'opened', openingDate: 'opened', openDate: 'opened', platform: 'platformType', platformForm: 'platformType', transfer: 'transfers', transferLines: 'transfers', level: 'structure', depth: 'depthM',
}
const VALUES: Readonly<Partial<Record<StationField, Readonly<Record<string, string>>>>> = {
  platformType: { 岛式: 'island', 岛式站台: 'island', 侧式: 'side', 侧式站台: 'side', 混合: 'mixed', 岛侧混合: 'mixed', 一岛一侧: 'mixed', 一岛两侧: 'mixed', 叠式: 'stacked' },
  structure: { 地下: 'underground', 地下站: 'underground', 高架: 'elevated', 高架站: 'elevated', 地面: 'surface', 地面站: 'surface', ground: 'surface' },
  doorSide: { 左: 'left', 左侧: 'left', 右: 'right', 右侧: 'right', 两侧: 'both' },
}
function valueOf(field: StationField, raw: unknown): CardFact['value'] {
  if (typeof raw === 'string') return VALUES[field]?.[raw.trim()] ?? raw.trim()
  if (typeof raw === 'number') return raw
  return Array.isArray(raw) ? raw.map((item) => String(item).replace(/\s*号线$/, '')) : null
}
function sourceOf(fact: Record<string, unknown>, sources: Readonly<Record<string, unknown>>): Record<string, unknown> | null {
  const key = textOf(fact.source) ?? textOf(fact.sourceId) ?? (Array.isArray(fact.sources) ? textOf(fact.sources[0]) : null), own = key === null ? fact.source : sources[key]
  if (isRecord(own)) return own
  return key === null && textOf(fact.title) !== null ? fact : null // 出处直接跟在事实后面
}

// ---- 一行一站的写法：值是原文的一句话，等级和来源写在整行上 ----

const LINE_NAMES: Readonly<Record<string, string>> = { 浦江线: 'pujiang', 磁浮线: 'maglev' }
/** 2010年4月10日 → 2010-04-10。只有年、月的也行；搬过的站取现址那一天，接过世博专线的取现在这条线开通那一天 */
function dayOf(words: string): string | null {
  const [, year, month, day] = /(?:^|[\s；])(\d{4})年(?:(\d{1,2})月(?:(\d{1,2})日)?)?(?:（(?:现址|\d+号线)）)?$/.exec(words) ?? []
  return year === undefined ? null : [year, month, day].flatMap((part) => (part === undefined ? [] : [part.padStart(2, '0')])).join('-')
}
/** 只收本网已有的线，在建的和别的城市的留在说明里。— 是没有换乘；一条都认不出就当没写 */
function transfersOf(words: string): string[] | null {
  if (words === '—') return []
  const names = words.split(/[\s；、，]+/), lines = names.flatMap((name) => /^(\d+)号线$/.exec(name)?.[1] ?? LINE_NAMES[name] ?? [])
  return lines.length > 0 || names.every((name) => name.endsWith('（在建）') || name.startsWith('在建：')) ? lines : null
}

/** 换成本站写法时丢掉的话，说明里还看得到 */
const quote = (words: string): string => `原文「${words.replace(/\s+/g, ' ')}」`

interface PlainFact { readonly field: StationField; readonly value: CardFact['value']; readonly note: string | null }
function plainFacts(row: Record<string, unknown>): PlainFact[] {
  const out: PlainFact[] = [], add = (field: StationField, key: string, read: (words: string) => CardFact['value'], noteOf: (words: string) => string | null = () => null): void => {
    const words = textOf(row[key]), value = words === null ? null : read(words)
    if (words !== null && value !== null) out.push({ field, value, note: noteOf(words) })
  }
  add('opened', 'opened', dayOf, (words) => (words.includes('（') ? quote(words) : null))
  add('structure', 'structure', (words) => words)
  // form 里的「地下二层」说不准是站台那层还是一共几层，不当站层
  for (const key of ['transfer', 'transfers']) add('transfers', key, transfersOf, (words) => (/^(—|[\d号线浦江\s]+)$/.test(words) ? null : quote(words)))
  add('centreM', 'kmM', (words) => (Number(words) > 0 ? Number(words) : null), () => '站表写的里程，起算点各线不同') // 起点站写 0，等于没说
  return out
}

/** root 可以是一份资料，stations 是按编号的表或带 id 的数组；事实可以是一条，也可以是几条并列 */
export function researchStations(root: unknown): Research {
  if (!isRecord(root)) return { stations: [], problems: ['格式不对'] }
  const sources = isRecord(root.sources) ? root.sources : {}, problems: string[] = [], found = new Map<string, CardFact[]>()

  function read(id: string, field: StationField, fact: unknown): void {
    const name = `${id} 的 ${field}`, say = (words: string): void => { problems.push(`${name}：${words}`) }
    if (!isRecord(fact)) { say('没有等级和来源'); return }
    const graded = LEVELS[pickText(fact, 'level', 'grade') ?? '']
    if (!graded) { say(`等级 ${String(fact.level ?? fact.grade)} 不认得`); return }
    const [level, hand] = graded, value = valueOf(field, fact.value)
    if (level === 'unknown' && value === null) return // 没查到，和没写一样
    if (value === null || level === 'unknown') { say('未知要写 null，知道的要有值'); return }
    if (!FIELD_SHAPES[field](value)) { say(`值 ${JSON.stringify(fact.value)} 不认得`); return }
    const own = sourceOf(fact, sources), title = own && pickText(own, 'title'), url = own && pickText(own, 'url')
    if (!own || title === null || url === null || !/^https?:\/\//.test(url)) { say('没有来源'); return }
    const checked = /^\d{4}-\d{2}-\d{2}/.exec(pickText(fact, 'accessed', 'checked') ?? pickText(own, 'accessed', 'checked') ?? pickText(root as Record<string, unknown>, 'accessed') ?? '')?.[0]
    if (checked === undefined) { say('没有查阅日期'); return }
    const source: CardSource = { title, publisher: pickText(own, 'publisher'), url, caveat: pickText(own, 'caveat', 'scope') ?? '', published: pickText(own, 'published', 'date') }
    const facts = found.get(id) ?? [], note = pickText(fact, 'note')
    facts.push({ field, scope: pickText(fact, 'direction'), value, level, ...(hand && { hand }), note, source, checked })
    found.set(id, facts)
  }
  function station(id: string, node: Record<string, unknown>): void {
    if (pickText(node, 'level') !== null) for (const { field, value, note } of plainFacts(node)) read(id, field, { value, note, level: node.level, source: node.source, sources: node.sources })
    for (const [key, own] of Object.entries(isRecord(node.facts) ? node.facts : node)) {
      const field = Object.hasOwn(FIELD_NAMES, key) ? FIELD_NAMES[key] : undefined
      if (field && own !== null && typeof own === 'object') for (const fact of Array.isArray(own) ? own as unknown[] : [own]) read(id, field, fact)
    }
  }
  function walk(node: unknown): void {
    if (Array.isArray(node)) {
      for (const item of node as unknown[]) if (isRecord(item)) { const id = pickText(item, 'id', 'station'); if (id?.includes('/')) station(id, item) }
    } else if (isRecord(node)) for (const [id, item] of Object.entries(node)) if (id.includes('/') && isRecord(item)) station(id, item)
  }
  walk(root.stations)
  if (isRecord(root.lines) || Array.isArray(root.lines)) for (const line of Object.values(root.lines)) if (isRecord(line)) walk(line.stations)
  return { stations: [...found].map(([id, facts]) => ({ id, name: null, nameEn: null, lead: null, facts })), problems }
}

export const readResearch = (): { name: string; data: unknown }[] => (existsSync(RESEARCH) ? readdirSync(RESEARCH).filter((name) => name.endsWith('.json')).sort() : [])
  .map((name) => ({ name, data: JSON.parse(readFileSync(new URL(name, RESEARCH), 'utf8')) as unknown }))

/** 来源只写一遍，每站只留卡片要的几项 */
export function packResearch(files: readonly { readonly data: unknown }[]): ResearchPack {
  const sources: CardSource[] = [], at = new Map<string, number>(), stations: Record<string, ResearchPack['stations'][string][number][]> = {}
  const indexOf = (source: CardSource): number => {
    const key = JSON.stringify(source), known = at.get(key) ?? sources.push(source) - 1
    at.set(key, known)
    return known
  }
  for (const { data } of files) for (const { id, facts } of researchStations(data).stations) {
    const rows = facts.flatMap(({ source, scope, note, ...rest }) => (source && !ELSEWHERE.includes(rest.field) ? [{ ...rest, ...(scope !== null && { scope }), ...(note !== null && { note }), source: indexOf(source) }] : []))
    if (rows.length > 0) (stations[id] ??= []).push(...rows)
  }
  return { schema: 'itrain.station-research/1', sources, stations }
}
/** 一站一行，改了哪站看得出来 */
export function formatResearch({ schema, sources, stations }: ResearchPack): string {
  const rows = Object.entries(stations).map(([id, facts]) => `  ${JSON.stringify(id)}: ${JSON.stringify(facts)}`)
  return `{\n "schema": ${JSON.stringify(schema)},\n "sources": [\n${sources.map((source) => `  ${JSON.stringify(source)}`).join(',\n')}\n ],\n "stations": {\n${rows.join(',\n')}\n }\n}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pack = packResearch(readResearch())
  writeFileSync(RESEARCH_FILE, formatResearch(pack))
  console.log(`逐站查来的资料：${Object.keys(pack.stations).length} 站，来源 ${pack.sources.length} 份`)
}
