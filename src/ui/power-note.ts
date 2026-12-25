import { powerDoubt, type PowerDoubt } from '../line/metro-power.ts'
import { text } from './text.zh.ts'

// 供电方式没有定论的线要说的那句话。选线页和资料条用同一句，由资料里并列的说法拼出来。

/** 给线号，或直接给对不上的情形。有定论的是 null */
export function powerNote(of: string | PowerDoubt | null): string | null {
  const doubt = typeof of === 'string' ? powerDoubt(of) : of
  return doubt && text.metro.power.doubt(doubt)
}
