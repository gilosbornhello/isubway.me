import { powerDoubt, powerOf, type PowerDoubt } from '../line/metro-power.ts'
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
  const fact = powerOf(line), drawn = fact?.value ?? fact?.claims?.[0]?.value
  return drawn === 'catenary' || drawn === 'third-rail' ? words.parts[drawn] : null
}
/** 选线页上那一句 */
export function powerSentence(line: string): string {
  const parts = powerParts(line)
  return [powerNote(line), parts && `${parts.name}${parts.says}`].filter(Boolean).join('；')
}
