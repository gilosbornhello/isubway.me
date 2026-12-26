import { isFormat } from './city-facts.ts'
import type { Ride } from './metro-rides.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'
import { POSTS, ROOFS, SIGHTS, WALLS } from './station-styles.ts'

// 核对车站造型的登记表：编号、出处、限制齐全，19 条线的首页短程各有认得出的站。只在测试里用。

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const isOneOf = (list: readonly string[], value: unknown): boolean => list.some((own) => own === value)
const isInk = (value: unknown): boolean => listOf(value).length === 4 && listOf(value).every((hex) => isText(hex) && /^#[0-9a-f]{6}$/.test(hex))
/** 最普通的样子：只换颜色还是它，就不算有特色 */
const PLAINEST = ['coffer', 'panel', 'square', ''].join()

function entryProblems(entry: Record<string, unknown>, name: string, sources: Readonly<Record<string, unknown>>): string[] {
  const out: string[] = [], say = (words: string) => out.push(`${name}：${words}`)
  for (const [key, list] of [['roof', ROOFS], ['wall', WALLS], ['post', POSTS]] as const) if (!isOneOf(list, entry[key])) say(`${key} 不认得 ${String(entry[key])}`)
  if (!Array.isArray(entry.sights) || !entry.sights.every((sight) => isOneOf(SIGHTS, sight))) say('sights 不对')
  if (!isInk(entry.ink)) say('颜色要写四个')
  if (entry.level !== 'inferred') say('造型都是自己画的，等级只能是推定')
  if (!isText(entry.source) || !Object.hasOwn(sources, entry.source)) say('没有这个来源')
  if (!isText(entry.basis)) say('没有依据')
  if (!isText(entry.limit)) say('没有写限制')
  return out
}

/** 逐项检查，返回问题。没有问题是空表 */
export function styleProblems(data: unknown, { lines, stations }: Pick<ShanghaiNetwork, 'lines' | 'stations'>, rides: readonly Ride[]): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'stations') || !isRecord(data.sources) || !isRecord(data.plain)) return ['格式不对']
  const { sources, plain } = data, problems: string[] = [], known = new Map(stations.map((station) => [station.id, station])), shapes = new Map<string, string>()
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const level of ['under', 'open']) {
    const own = plain[level]
    if (!isRecord(own)) { problems.push(`plain 没有 ${level}`); continue }
    for (const [key, list] of [['roof', ROOFS], ['wall', WALLS], ['post', POSTS]] as const) if (listOf(own[key]).length < 2 || !listOf(own[key]).every((item) => isOneOf(list, item))) problems.push(`plain.${level}.${key} 不对`)
    if (listOf(own.ink).length < 2 || !listOf(own.ink).every(isInk)) problems.push(`plain.${level} 的颜色不对`)
    if (own.level !== 'inferred' || own.source !== 'design') problems.push(`plain.${level} 要标推定`)
  }
  for (const entry of listOf(data.stations)) {
    if (!isRecord(entry)) { problems.push('有一条不是对象'); continue }
    const at = listOf(entry.at).filter(isText), name = at.join('、') || '有一条'
    if (at.length === 0) problems.push('有一条没写车站')
    problems.push(...entryProblems(entry, name, sources))
    for (const id of at) {
      if (!known.has(id)) problems.push(`没有车站 ${id}`)
      if (shapes.has(id)) problems.push(`${id} 登记了不止一次`)
      shapes.set(id, [entry.roof, entry.wall, entry.post, listOf(entry.sights).join('+')].join())
    }
  }
  for (const { id: line } of lines) {
    const ride = rides.find((own) => own.line === line), own = [...shapes].filter(([id]) => { const station = known.get(id); return station?.line === line && ride?.stations.includes(station.name.zh) })
    if (own.length === 0) problems.push(`${line} 号线的短程没有登记车站`)
    else if (own.every(([, shape]) => shape === PLAINEST)) problems.push(`${line} 号线的短程认不出：只有颜色不同`)
  }
  return problems
}
