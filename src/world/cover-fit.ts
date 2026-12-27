import type { Flat } from './city-geometry.ts'
import { passes, type createLineMap } from './street-deck.ts'

// 列车上方的桥要不要切开。近看总是切开，不挡车；镜头拉高看街区时，横着跨过去的桥不切，不然看着像断路。

/** 镜头从这么远起渐渐合上，到这么远全合上。车外近景是 70 m */
const SHUT_M = { fromM: 110, toM: 180 } as const
/** 桥顺着列车走，盖住这么多才照旧切开：整列车都看不见，比桥断一截更糟。中间渐变，车开进开出时不跳 */
const HIDDEN = { from: 0.35, to: 0.6 } as const
/** 桥面中线离轨道这么近，算盖住 */
const OVER_M = 9, SPOTS = 30
const smooth = (from: number, to: number, value: number): number => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t) }

/** 切口开几成。awayM 是镜头离车多远，aboveM 是从多高起会挡住车 */
export function coverShare(points: readonly [Flat, Flat, Flat], decks: ReturnType<typeof createLineMap> | null, aboveM: number, awayM: number): number {
  const near = 1 - smooth(SHUT_M.fromM, SHUT_M.toM, awayM)
  if (near === 1 || !decks) return 1
  const [ahead, middle, tail] = points, spots = [[ahead, middle], [middle, tail]] as const
  const hidden = spots.flatMap(([a, b]) => Array.from({ length: SPOTS }, (_, i) => { const t = (i + 0.5) / SPOTS; return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t } })).filter((p) => passes(decks.around(p, OVER_M, aboveM, Infinity), p, OVER_M, aboveM, Infinity)).length / (SPOTS * 2)
  return Math.max(near, smooth(HIDDEN.from, HIDDEN.to, hidden))
}
