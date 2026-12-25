import { LEVELS, STATION_FIELDS, type StationField } from './schema.ts'
import type { StationCard, StationFacts } from './station-facts.ts'

// 核对车站卡：写好的资料逐条有等级、来源、日期，拼出来的每张卡也一样。只在 data:check 和测试里用。

/** docs/01 第 7 节：每站文案不超过这么多字 */
export const MOST_WORDS = 180
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isDay = (value: unknown): boolean => isText(value) && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value)
const isListOf = (value: unknown): boolean => Array.isArray(value) && value.every(isText)
const isOneOf = (...list: readonly string[]) => (value: unknown): boolean => list.some((own) => own === value)
const isMetres = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value > 0

/** 每一项能写成什么样，界面照这个显示 */
export const FIELD_SHAPES: Readonly<Record<StationField, (value: unknown) => boolean>> = {
  // 有的站只查得到年份或年月
  opened: (value) => isText(value) && (isDay(value) || /^\d{4}(-(0[1-9]|1[0-2]))?$/.test(value)),
  lines: (value) => isListOf(value) && (value as unknown[]).length > 0, transfers: isListOf,
  platformType: isOneOf('island', 'side', 'mixed', 'stacked'), doorSide: isOneOf('left', 'right', 'both'),
  structure: isOneOf('underground', 'elevated', 'surface'),
  centreM: isMetres, depthM: isMetres, platformLengthM: isMetres,
  floors: isText, platformDoors: isText, feature: isText, trivia: isText,
}

function factProblems(fact: unknown, name: string, sources: Readonly<Record<string, unknown>>, fits: (value: unknown) => boolean): string[] {
  if (!isRecord(fact)) return [`${name}：不是一条资料`]
  const { value, level, source, checked, note } = fact, out: string[] = [], say = (words: string) => out.push(`${name}：${words}`)
  if (!LEVELS.some((own) => own === level)) say(`等级 ${String(level)} 不认得`)
  if (!isText(source)) say('没有来源')
  else if (!Object.hasOwn(sources, source)) say(`来源 ${source} 没有登记`)
  if (!isDay(checked)) say('没有核对日期')
  if (value === undefined || (value === null) !== (level === 'unknown')) say('未知要写 null 和 unknown，知道的不能写')
  else if (value !== null && !fits(value)) say(`值 ${JSON.stringify(value)} 不对`)
  if (source === 'design' && (level === 'public' || level === 'measured')) say('本项目自己定的不能标公开')
  if (level === 'inferred' && !isText(note)) say('推定要写理由')
  return out
}

/** 站名、一句话、小知识和各条说明加起来的字数 */
export function wordsOf(station: unknown): number {
  if (!isRecord(station)) return 0
  const { lead, facts } = station, texts: string[] = []
  const add = (fact: unknown, withValue: boolean): void => { if (isRecord(fact)) for (const words of [withValue ? fact.value : null, fact.note]) if (isText(words)) texts.push(words) }
  add(lead, true)
  if (isRecord(facts)) for (const [field, fact] of Object.entries(facts)) add(fact, field === 'feature' || field === 'trivia')
  return [...texts.join('')].length
}

/** 检查一份写好的车站资料，返回问题。known 是线网里的全部站 */
export function stationProblems(data: unknown, known: ReadonlyMap<string, string>): string[] {
  if (!isRecord(data) || data.schema !== 'itrain.stations/1') return ['格式不对']
  const { sources, stations } = data
  if (!isRecord(sources) || !Array.isArray(stations)) return ['缺少 sources 或 stations']
  const problems: string[] = [], seen = new Set<string>()
  for (const [id, source] of Object.entries(sources)) {
    for (const key of ['title', 'url', 'caveat']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
    if (!isRecord(source) || !isDay(source.accessed)) problems.push(`来源 ${id} 没有查阅日期`)
  }
  for (const station of stations as unknown[]) {
    if (!isRecord(station) || !isText(station.id)) { problems.push('有一站没有编号'); continue }
    const { id, name, nameEn, lead, facts } = station
    if (seen.has(id)) problems.push(`${id} 写了两次`)
    seen.add(id)
    if (!known.has(id)) problems.push(`没有车站 ${id}`)
    if (!isRecord(name) || name.zh !== known.get(id)) problems.push(`${id} 的站名和线网不一致`)
    problems.push(...factProblems(nameEn, `${id} 的英文名`, sources, isText), ...factProblems(lead, `${id} 的一句话`, sources, isText))
    if (!isRecord(facts)) { problems.push(`${id} 没有 facts`); continue }
    for (const [field, fact] of Object.entries(facts)) {
      const own = STATION_FIELDS.find((item) => item === field)
      if (own) problems.push(...factProblems(fact, `${id} 的 ${field}`, sources, FIELD_SHAPES[own]))
      else problems.push(`${id} 有不认得的项 ${field}`)
    }
    const words = wordsOf(station)
    if (words > MOST_WORDS) problems.push(`${id} 的文案有 ${words} 字，超过 ${MOST_WORDS}`)
  }
  return problems
}

/** 拼好的一张卡：知道的都要有来源和日期，值要能显示 */
export function cardProblems({ id, nameEn, lead, facts }: StationCard): string[] {
  const rows = [...(nameEn.value === null ? [] : [nameEn]), ...(lead ? [lead] : []), ...STATION_FIELDS.flatMap((field) => facts[field])], problems: string[] = []
  for (const field of STATION_FIELDS) if (facts[field].length === 0) problems.push(`${id} 缺 ${field}`)
  for (const { field, value, level, source, checked } of rows) {
    if ((value === null) !== (level === 'unknown')) problems.push(`${id} 的 ${field}：未知和有值对不上`)
    if (value === null) continue
    if (!source || !isText(source.title) || !isText(source.url)) problems.push(`${id} 的 ${field}：没有来源`)
    if (!isDay(checked)) problems.push(`${id} 的 ${field}：没有核对日期`)
    if (field === 'nameEn' || field === 'lead' ? !isText(value) : !FIELD_SHAPES[field](value)) problems.push(`${id} 的 ${field}：值 ${JSON.stringify(value)} 不对`)
  }
  return problems
}
export const allCardProblems = (facts: StationFacts, stations: readonly string[]): string[] => stations.flatMap((id) => cardProblems(facts.cardOf(id)))
