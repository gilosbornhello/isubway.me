import { powerDoubt, powerOf, railOf, type PowerDoubt } from '../line/metro-power.ts'
import { addedLine } from '../line/added-lines.ts'
import { isBare } from '../line/gate-gaps.ts'
import { doorOf } from '../line/metro-doors.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import { gateCounts, isFirstHand, type GateKind } from '../line/metro-gates.ts'
import { text } from './text.zh.ts'

// 供电要说的话。没有定论的线说方式未知，由资料里并列的说法拼出来；画法里没有逐处资料的部分说是示意。选线页和资料条用同一句。

const words = text.metro.power

/** 给线号，或直接给对不上的情形。有定论的是 null */
export function powerNote(of: string | PowerDoubt | null): string | null {
  const doubt = typeof of === 'string' ? powerDoubt(of) : of
  return doubt && words.doubt(doubt)
}
/** 画面上这条线的供电，哪一部分是示意。画的是哪种就说哪种，没有定论的照并列的第一种画，见 world/power-supply.ts */
export function powerParts(line: string): { readonly name: string; readonly says: string } | null {
  if (railOf(line)?.isUndrawn) return words.undrawn
  const fact = powerOf(line), drawn = fact?.value ?? fact?.claims?.[0]?.value
  return drawn === 'catenary' || drawn === 'third-rail' ? words.parts[drawn] : null
}
/** 选线页上那一句 */
export function powerSentence(line: string): string {
  if (line === addedLine()?.line) return words.inBeam
  const parts = powerParts(line)
  return [powerNote(line), parts && `${parts.name}${parts.says}`].filter(Boolean).join('；')
}
/** 选线页上这一趟有几站的站台门先没有画。都画了是空的 */
export function bareSentence(route: string, stations: readonly string[], service?: ServiceId): string {
  const count = stations.filter((station) => isBare(route, station, doorOf(route, station, service).side)).length
  return count > 0 ? text.metro.gates.bareCount(count) : ''
}
/** 选线页上站台门那一句：几站高、几站半高。没有登记的线照实说没有画 */
export function gateSentence(line: string): string {
  const { name, counts, basis, firstBasis, drawn, absent } = text.metro.gates, own = gateCounts(line)
  if (line === addedLine()?.line) return `${name}：${counts.unknown(2)}，没有画`
  if (!own) return `${name}${absent}`
  const parts = (['high', 'half', 'none', 'unknown'] as const satisfies readonly GateKind[]).filter((kind) => own[kind] > 0).map((kind) => counts[kind](own[kind]))
  return `${name}：${parts.join('，')}（${isFirstHand(line) ? firstBasis : basis}）。${drawn}`
}
