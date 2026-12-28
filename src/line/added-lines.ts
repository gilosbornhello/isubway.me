import { addFacts, type AddedFacts } from './city-facts.ts'
import type { MetroNetwork } from './shanghai-schema.ts'

// 磁浮在线网包里单列，不算在 19 条里。有了它自己的资料才能开：各份资料并进来，线也并进能开的线。
// 线网包一个字不改，哈希不变，旧的存档、录像和曲线照样认。

interface Fact<T> { readonly value: T }
export interface AddedLine {
  readonly schema: 'itrain.shanghai-maglev/1'
  readonly line: string
  readonly files: AddedFacts
  /** 导轨梁的尺寸和道岔在哪里，画的时候才用。道岔照各交路自己的里程写 */
  readonly beam?: Readonly<Record<string, Fact<number>>>
  readonly switches?: Readonly<Record<string, readonly { readonly fromM: number; readonly toM: number }[]>>
}
let opened: AddedLine | null = null
/** 加开着的那条线，没有就是 null */
export const addedLine = (): AddedLine | null => opened


/** 返回加开以后的线网。加在最后，原来各条线的次序不变 */
export function openLine(network: MetroNetwork, added: AddedLine): MetroNetwork {
  const { line, files } = added
  const own = network.separateLines.find(({ id }) => id === line)
  if (!own) throw new Error(`线网里没有单列的 ${line}`)
  addFacts(files)
  opened = added
  return { ...network, lines: [...network.lines, own], separateLines: network.separateLines.filter(({ id }) => id !== line) }
}
