import config from '../../data/shanghai/metro-power.json'
import { isFormat, perCity } from './city-facts.ts'
import { guidewayProblems, type Guideway } from './guideway.ts'
import type { FleetSource } from './metro-fleet.ts'

// 各线正线怎么供电：头顶的接触网、旁边的第三轨、导向梁里的供电轨。资料在 metro-power.json，这里只查，不画。

export const POWER_CONFIG: unknown = config
export type PowerKind = 'catenary' | 'third-rail' | 'guide-rail'
export interface PowerClaim { readonly value: PowerKind; readonly source: string; readonly note?: string }
export interface PowerFact {
  /** null 是几份资料对不上，看 claims */
  readonly value: PowerKind | null
  readonly level: 'public' | 'unknown'
  readonly source: string
  readonly note?: string
  /** 另外几份说法相同的来源 */
  readonly also?: readonly string[]
  readonly claims?: readonly PowerClaim[]
  /** 不是普通两条钢轨的才写，尺寸逐项带等级 */
  readonly guideway?: Guideway
}
/** 走行轨和第三轨画成什么样。和供电方式分开写：那边的条目早已逐条核对过，不跟着动 */
export interface RailFact {
  /** 有第三轨的线都写：从哪一面取电 */
  readonly contact?: ContactFact
  /** 有供电轨，但不是走行轨旁边那种第三轨，还没有画。画面和界面上的话都看它 */
  readonly isUndrawn?: true
  /** 不是 1435 mm 的才写。等级和来源在 pack.json，两边由 city-pack.ts 核对相同 */
  readonly gaugeMm?: number
}
/** 集电靴压在第三轨的顶面、贴着底面，还是夹着轨道梁两侧的供电轨。最后一种不是走行轨旁边的第三轨 */
export type ContactSide = 'top' | 'bottom' | 'beam'
export interface ContactFact {
  /** null 是没有查到，或几份说法相反，看 claims */
  readonly value: ContactSide | null
  readonly level: 'public' | 'inferred' | 'unknown'
  readonly source: string
  readonly note?: string
  readonly also?: readonly string[]
  readonly claims?: readonly { readonly value: ContactSide; readonly source: string; readonly note?: string }[]
}
/** 沿途国铁、私铁的轨距。名字里带 match 的照那一条，都不带的照 gaugeMm */
export interface MainGauge { readonly gaugeMm: number; readonly level: 'public' | 'inferred'; readonly source: string; readonly note?: string; readonly named?: readonly { readonly match: string; readonly gaugeMm: number; readonly source: string }[] }
interface RawConfig { readonly sources: Readonly<Record<string, FleetSource>>; readonly lines: Readonly<Record<string, PowerFact>>; readonly rails?: Readonly<Record<string, RailFact>>; readonly mainRail?: MainGauge }
// JSON 里的字符串推不出字面量类型。内容由 powerProblems 逐项核对，见 metro-power.test.ts
const power = perCity('metro-power', config, (raw) => raw as RawConfig)

const KINDS: readonly unknown[] = ['catenary', 'third-rail', 'guide-rail']
const SIDES: readonly unknown[] = ['top', 'bottom', 'beam']
/** 离谱的多半是单位写错 */
const isGauge = (value: unknown): value is number => typeof value === 'number' && value >= 600 && value <= 1700
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

function contactProblems(id: string, value: unknown, contact: unknown, isKnown: (id: unknown) => boolean): string[] {
  if (contact === undefined) return value === 'third-rail' ? [`${id} 没有写从第三轨的哪一面取电`] : []
  if (!isRecord(contact)) return [`${id} 从哪一面取电写得不对`]
  const { value: side, level, source, note } = contact, claims = listOf(contact.claims).filter(isRecord), said = new Set(claims.map((own) => own.value))
  if (!isKnown(source) || !listOf(contact.also).every(isKnown) || !claims.every((own) => SIDES.includes(own.value) && isKnown(own.source))) return [`${id} 从哪一面取电，来源或并列的说法不对`]
  const isRight = level === 'unknown' ? side === null && said.size !== 1 : (level === 'public' || level === 'inferred') && SIDES.includes(side) && claims.length === 0
  return isRight && (level === 'public' || isText(note)) ? [] : [`${id} 从哪一面取电，值、等级不对或没有写理由`]
}

/** 逐项检查，返回问题。每条线恰好一条；没有定论的至少并列两种说法 */
export function powerProblems(data: unknown, lines: readonly { readonly id: string }[]): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'power') || !isRecord(data.sources) || !isRecord(data.lines)) return ['格式不对']
  const { sources, lines: facts } = data, problems: string[] = [], isKnown = (id: unknown): boolean => isText(id) && Object.hasOwn(sources, id)
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const id of Object.keys(facts)) if (!lines.some((line) => line.id === id)) problems.push(`没有线路 ${id}`)
  const rails = isRecord(data.rails) ? data.rails : {}
  for (const id of Object.keys(rails)) if (!Object.hasOwn(facts, id)) problems.push(`轨道一栏没有线路 ${id}`)
  for (const { id } of lines) {
    const fact = facts[id], rail = isRecord(rails[id]) ? rails[id] : {}
    if (!isRecord(fact)) { problems.push(`${id} 没有写`); continue }
    if (!isKnown(fact.source) || !listOf(fact.also).every(isKnown)) problems.push(`${id} 的来源不对`)
    const claims = listOf(fact.claims).filter(isRecord), said = new Set(claims.map(({ value }) => value))
    if (!claims.every(({ value, source }) => KINDS.includes(value) && isKnown(source))) problems.push(`${id} 并列的说法不对`)
    if (fact.value === null ? fact.level !== 'unknown' || said.size < 2 : fact.level !== 'public' || !KINDS.includes(fact.value) || claims.length > 0) problems.push(`${id} 的供电方式或等级不对`)
    problems.push(...guidewayProblems(id, fact.guideway, isKnown), ...contactProblems(id, fact.value, rail.contact, isKnown))
    if (rail.isUndrawn !== undefined && rail.isUndrawn !== true || isRecord(rail.contact) && rail.contact.value === 'beam' && !rail.isUndrawn) problems.push(`${id} 供电轨有没有画写得不对`)
    if (rail.gaugeMm !== undefined && !isGauge(rail.gaugeMm)) problems.push(`${id} 的轨距不对`)
  }
  const { mainRail } = data, named = isRecord(mainRail) ? listOf(mainRail.named).filter(isRecord) : []
  if (mainRail !== undefined && !(isRecord(mainRail) && [mainRail, ...named].every((own) => isGauge(own.gaugeMm) && isKnown(own.source)) && named.every(({ match }) => isText(match)))) problems.push('沿途铁路的轨距或来源不对')
  return problems
}

/** 这条线的供电方式。没有登记的是 null */
export const powerOf = (line: string): PowerFact | null => { const { lines } = power(); return Object.hasOwn(lines, line) ? lines[line] ?? null : null }
/** 这条线的轨距和第三轨取电面。普通的 1435 mm、没有第三轨的是 null */
export const railOf = (line: string): RailFact | null => { const { rails = {} } = power(); return Object.hasOwn(rails, line) ? rails[line] ?? null : null }
/** 沿途一股国铁、私铁的轨距，米。这座城没有写就是 null，照 1435 mm 画 */
export function mainGaugeOf(name: string | undefined): number | null {
  const own = power().mainRail
  return own ? (own.named?.find(({ match }) => name?.includes(match))?.gaugeMm ?? own.gaugeMm) / 1000 : null
}
export function powerSourceOf(id: string): FleetSource {
  const source = power().sources[id]
  if (!source) throw new Error(`没有来源 ${id}`)
  return source
}

/** 供电方式没有定论时要说的话里有什么 */
export interface PowerDoubt {
  /** 说法对不上的来源有几份 */
  readonly papers: number
  /** 这几份是不是都是环评 */
  readonly areAssessments: boolean
  /** 画面照并列的第一种画 */
  readonly drawn: PowerKind
}
type Paper = Pick<FleetSource, 'title' | 'publisher'>
/** 一手的来源自己就对不上时只数一手的；要靠二手的才对不上，就全数上 */
export function doubtOf({ level, claims = [] }: PowerFact, sourceOf: (id: string) => Paper): PowerDoubt | null {
  const drawn = claims[0]?.value
  if (level !== 'unknown' || !drawn) return null
  const firstHand = claims.filter(({ source }) => !sourceOf(source).publisher.includes('维基百科')), told = new Set(firstHand.map(({ value }) => value)).size > 1 ? firstHand : claims, papers = [...new Set(told.map(({ source }) => source))]
  return { papers: papers.length, areAssessments: papers.every((id) => sourceOf(id).title.includes('环境影响报告')), drawn }
}
/** 这条线的供电方式有没有定论。有定论或没有登记的是 null */
export function powerDoubt(line: string): PowerDoubt | null {
  const fact = powerOf(line)
  return fact && doubtOf(fact, powerSourceOf)
}
