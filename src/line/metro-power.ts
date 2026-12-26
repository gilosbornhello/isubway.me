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
interface RawConfig { readonly sources: Readonly<Record<string, FleetSource>>; readonly lines: Readonly<Record<string, PowerFact>> }
// JSON 里的字符串推不出字面量类型。内容由 powerProblems 逐项核对，见 metro-power.test.ts
const power = perCity('metro-power', config, (raw) => raw as RawConfig)

const KINDS: readonly unknown[] = ['catenary', 'third-rail', 'guide-rail']
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

/** 逐项检查，返回问题。每条线恰好一条；没有定论的至少并列两种说法 */
export function powerProblems(data: unknown, lines: readonly { readonly id: string }[]): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'power') || !isRecord(data.sources) || !isRecord(data.lines)) return ['格式不对']
  const { sources, lines: facts } = data, problems: string[] = [], isKnown = (id: unknown): boolean => isText(id) && Object.hasOwn(sources, id)
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)
  for (const id of Object.keys(facts)) if (!lines.some((line) => line.id === id)) problems.push(`没有线路 ${id}`)
  for (const { id } of lines) {
    const fact = facts[id]
    if (!isRecord(fact)) { problems.push(`${id} 没有写`); continue }
    if (!isKnown(fact.source) || !listOf(fact.also).every(isKnown)) problems.push(`${id} 的来源不对`)
    const claims = listOf(fact.claims).filter(isRecord), said = new Set(claims.map(({ value }) => value))
    if (!claims.every(({ value, source }) => KINDS.includes(value) && isKnown(source))) problems.push(`${id} 并列的说法不对`)
    if (fact.value === null ? fact.level !== 'unknown' || said.size < 2 : fact.level !== 'public' || !KINDS.includes(fact.value) || claims.length > 0) problems.push(`${id} 的供电方式或等级不对`)
    problems.push(...guidewayProblems(id, fact.guideway, isKnown))
  }
  return problems
}

/** 这条线的供电方式。没有登记的是 null */
export const powerOf = (line: string): PowerFact | null => { const { lines } = power(); return Object.hasOwn(lines, line) ? lines[line] ?? null : null }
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
