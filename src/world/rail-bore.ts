import { INNER_RADIUS_M } from './lights.ts'

// 地下的两股道各走各的洞，还是同在一个方箱里。
// 地图上两条中线常画得比两根管子加起来还近，照着各画一根圆管就互相插进去。没有逐处的断面资料，这里按常见做法推定：
// 洞口往里先是一段装得下两股的明挖方箱，箱里两股慢慢拉开，到头分进各自的圆洞；拉不开的，对面那股到箱底为止，自己的洞照样完整。

/** 管片多厚。两根管子的外皮挨上时中心离多远 */
export const LINING_M = 0.32
export const TOUCH_M = 2 * (INNER_RADIUS_M + LINING_M)
/** 一格多长，和 rail-mate.ts、引道的分界一样 */
const CELL_M = 6
/** 箱子最长几格、箱子后头再看得见对面的洞几格、拉开的再收回去几格；整条洞不到 wholeCells 格就从头到尾一个箱子 */
const BOX = { cells: 12, holdCells: 8, fadeCells: 12, wholeCells: 44 } as const, SPREAD_M = 0.26
/** 露天站的站台头伸进洞口，最多这么几格 */
const EDGE_ROOM_CELLS = 3
/** 旁边那根管子时近时远的，前后这么多格都够远才画，免得一截一截地冒出来 */
const STEADY_CELLS = 5

/**
 * open 不在洞里；room 是车站；box 两股同在一个方箱；mouth 是箱子后头、已经拉开的两根圆管；
 * wide 两股在一个大洞里，中间有隔墙，见 rail-wide.ts；pair 本来就离得够远，两根圆管都画；alone 只有自己这根：对面那股离得太近、叠着或没有资料，它的洞和车都不画
 */
export type Bore = 'open' | 'room' | 'box' | 'wide' | 'mouth' | 'pair' | 'alone'
export interface BoreSource {
  /** 这一格埋得够深，已经进洞 */
  isCut(cell: number): boolean
  /** 这一格碰着站厅 */
  isRoom(cell: number): boolean
  /** 对面那股离多远，左边为负，还没有算上这里要拉开的。null 是没有这一股，或者两股并成了一股 */
  offOf(cell: number): number | null
  /** 资料写明这一格是一个大洞走两股。不给就没有这样的洞 */
  isWide?(cell: number): boolean
  /** 圆洞内半径，不给就照地铁的 */
  readonly radiusM?: number
}
export interface Bores {
  boreOf(cell: number): Bore
  /** 对面那股在箱子里往外拉开多少米 */
  spreadAt(m: number): number
}
/** 一个洞口：从洞口往里数，箱子占几格，拉开多少，再过几格收回去 */
interface Mouth { readonly boxCells: number; readonly spreadM: number; readonly fadeCells: number }

const smooth = (t: number): number => { const own = Math.max(0, Math.min(1, t)); return own * own * (3 - 2 * own) }
const kept = <T>(make: (cell: number) => T): ((cell: number) => T) => {
  const known = new Map<number, T>()
  return (cell) => {
    if (known.has(cell)) return known.get(cell) as T // 有这个键，取出来的就是 T
    const made = make(cell)
    if (known.size > 6000) known.clear()
    known.set(cell, made)
    return made
  }
}

export function createBores({ isCut, isRoom, offOf, isWide = () => false, radiusM = INNER_RADIUS_M }: BoreSource): Bores {
  const touchM = 2 * (radiusM + LINING_M), spreadToM = touchM + SPREAD_M
  const { cells, holdCells, fadeCells, wholeCells } = BOX, seenCells = cells + holdCells
  function measure(first: number, way: -1 | 1): Mouth {
    const at = (k: number) => first + way * k, offs: number[] = []
    let k = 0, endsOpen = false
    for (; k < wholeCells; k++) {
      if (!isCut(at(k))) { endsOpen = true; break }
      const off = isRoom(at(k)) ? null : offOf(at(k))
      if (off === null) break
      offs.push(off)
    }
    const near = offs.slice(0, seenCells), leastM = Math.min(Infinity, ...near.map(Math.abs))
    if (leastM >= touchM) return { boxCells: 0, spreadM: 0, fadeCells: 0 }
    if (endsOpen) return { boxCells: offs.length, spreadM: 0, fadeCells: 0 }
    const isOneSided = near.every((off) => off * (near[0] ?? 0) > 0)
    if (near.length < seenCells || !isOneSided) return { boxCells: Math.min(cells, offs.length), spreadM: 0, fadeCells: 0 }
    return { boxCells: cells, spreadM: spreadToM - leastM, fadeCells: Math.min(fadeCells, offs.length - seenCells) }
  }
  const onward = kept((cell) => measure(cell, 1)), back = kept((cell) => measure(cell, -1))
  /** 这一格往后、往前最近的洞口，隔着几格。中间隔着站的不算；站在露天，只有站台头上一两格伸进洞口的，洞从那一两格后头算起 */
  const mouthsOf = kept((cell): readonly { readonly mouth: Mouth; readonly deepCells: number; readonly edgeM: number }[] => {
    if (!isCut(cell) || isRoom(cell)) return []
    return ([-1, 1] as const).flatMap((toward) => {
      let rooms = 0
      for (let k = 1; k <= wholeCells; k++) {
        const next = cell + toward * k
        if (!isCut(next)) { const first = next - toward * (1 + rooms); return [{ mouth: (toward < 0 ? onward : back)(first), deepCells: k - 1 - rooms, edgeM: (toward < 0 ? first : first + 1) * CELL_M }] }
        if (isRoom(next)) { if (++rooms > EDGE_ROOM_CELLS) return [] } else if (rooms > 0) return []
      }
      return []
    })
  })
  function spreadIn(cell: number, m: number): number {
    if (isWide(cell)) return 0
    return Math.max(0, ...mouthsOf(cell).map(({ mouth: { spreadM, fadeCells: fade }, edgeM }) => {
      const inM = Math.abs(m - edgeM), backM = inM - seenCells * CELL_M
      return spreadM * smooth(inM / (cells * CELL_M)) * (backM <= 0 ? 1 : 1 - smooth(backM / Math.max(1, fade * CELL_M)))
    }))
  }
  const byMouth = (cell: number): 'box' | 'mouth' | null => {
    const mouths = mouthsOf(cell)
    if (mouths.some(({ mouth, deepCells }) => deepCells < mouth.boxCells)) return 'box'
    return mouths.some(({ mouth, deepCells }) => mouth.spreadM > 0 && deepCells < seenCells) ? 'mouth' : null
  }
  const isTight = kept((cell): boolean => {
    if (!isCut(cell) || isRoom(cell) || byMouth(cell)) return false
    const off = offOf(cell)
    return off !== null && Math.abs(off) + spreadIn(cell, (cell + 0.5) * CELL_M) < touchM
  })
  return {
    boreOf: kept((cell): Bore => {
      if (!isCut(cell)) return 'open'
      if (isRoom(cell)) return 'room'
      // 盾构从洞口里头的井开始，洞口这一截仍是明挖的方箱
      if (isWide(cell)) { for (let k = 1; k <= cells; k++) if (!isCut(cell - k) || !isCut(cell + k)) return 'box'; return 'wide' }
      const own = byMouth(cell)
      if (own) return own
      if (offOf(cell) === null) return 'alone'
      for (let k = -STEADY_CELLS; k <= STEADY_CELLS; k++) if (isTight(cell + k)) return 'alone'
      return 'pair'
    }),
    // 正好在两格的分界上，两边都问：洞一直拉开到站台头的，最后一圈管片落在站那一格的起点，只问那一格就缩回自己洞里来了
    spreadAt: (m) => { const cell = Math.floor(m / CELL_M); return Math.max(spreadIn(cell, m), m === cell * CELL_M ? spreadIn(cell - 1, m) : 0) },
  }
}
