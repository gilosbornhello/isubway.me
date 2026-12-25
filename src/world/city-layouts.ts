// 一个街区里楼怎么摆。按常见排法示意：住宅长边朝南、里弄成行、写字楼带裙房和广场、公园只有树。不代表任何真实楼房。

/** lane 里弄，slab 行列式住宅，tower 点式高楼，podium 裙房和沿街铺面，office 写字楼，shed 厂房，crown 屋顶小间，mapped 有资料的楼，mass 远看的粗块，shop 底层开店的沿街楼，house 白墙坡顶的农舍 */
export type BlockKind = 'lane' | 'slab' | 'tower' | 'podium' | 'office' | 'shed' | 'mass' | 'mapped' | 'crown' | 'shop' | 'house'
/** village 是村子：几排农舍，四周是菜地 */
export type ParcelUse = 'lane' | 'slab' | 'tower' | 'office' | 'shed' | 'green' | 'village'
/** 以地块中心为原点，还没转 */
export interface Local { readonly east: number; readonly south: number; readonly eastWestM: number; readonly northSouthM: number; readonly heightM: number; readonly baseM?: number; readonly kind: BlockKind }
/** 同一用途永远给同一个 0 至 1 的数 */
export type Pick = (use: number) => number
interface Ground { readonly wideM: number; readonly deepM: number; readonly pick: Pick; /** 0 远郊，1 市中心 */ readonly city: number; /** 行列式住宅的高矮，不给就按随机数 */ readonly rise?: 'low' | 'high' }

const spread = (count: number, spanM: number) => Array.from({ length: count }, (_, i) => ((i + 0.5) / count - 0.5) * spanM)
/** 楼离地块边的人行道 */
const EDGE_M = 5

/** 叠在上一块上面：收分的一段或屋顶小间 */
function crown(on: Local, share: number, heightM: number): Local {
  return { ...on, eastWestM: on.eastWestM * share, northSouthM: on.northSouthM * share, baseM: (on.baseM ?? 0) + on.heightM, heightM, kind: 'crown' }
}

export const LAYOUTS: Readonly<Record<ParcelUse, (ground: Ground) => Local[]>> = {
  green: ({ wideM, deepM, pick }) => (pick(1) < 0.4 ? [{ east: (pick(2) - 0.5) * wideM * 0.5, south: (pick(3) - 0.5) * deepM * 0.4, eastWestM: 24, northSouthM: 13, heightM: 6, kind: 'podium' }] : []),
  lane({ wideM, deepM, pick }) {
    const w = wideM - EDGE_M * 2, d = deepM - EDGE_M * 2, rows = Math.max(4, Math.round(d / 21)), parts = pick(1) < 0.5 ? 3 : 4
    return spread(rows, d).flatMap((south, row) => spread(parts, w).flatMap((east, i): Local[] => {
      const seed = 10 + row * 4 + i
      if (pick(seed) < 0.07) return [] // 空出来的小天井
      return [{ east, south, eastWestM: w / parts - 6 - 7 * pick(seed + 60), northSouthM: d / rows - 7.5, heightM: 7.5 + 4.5 * pick(seed + 120), kind: 'lane' }]
    }))
  },
  slab({ wideM, deepM, pick, city, rise }) {
    const w = wideM - EDGE_M * 2, d = deepM - EDGE_M * 2, isHigh = rise ? rise === 'high' : pick(1) > 0.62 - city * 0.25, rows = Math.max(3, Math.round(d / (isHigh ? 48 : 33)))
    const storeyM = isHigh ? 36 + 24 * pick(2) : 17 + 4 * pick(2), garden = isHigh || pick(3) < 0.4 ? Math.floor(rows / 2) : -1
    return spread(rows, d).flatMap((south, row): Local[] => {
      if (row === garden) return pick(4) < 0.5 ? [{ east: w * 0.3 * (pick(5) < 0.5 ? -1 : 1), south, eastWestM: 34, northSouthM: 17, heightM: 10, kind: 'podium' }] : []
      const parts = Math.min(Math.floor(w / 46), 2 + Math.floor(pick(20 + row) * 3)), shift = (pick(30 + row) - 0.5) * 12
      return spread(parts, w - 12).map((east, i): Local => ({ east: east + shift, south, eastWestM: Math.max(26, (w - 12) / parts - 10 - 16 * pick(40 + row * 5 + i)), northSouthM: 12.5, heightM: storeyM + 3 * Math.floor(pick(80 + row) * 2), kind: 'slab' }))
    })
  },
  tower({ wideM, deepM, pick, city }) {
    const w = wideM - EDGE_M * 2, d = deepM - EDGE_M * 2, parts = w > 250 ? 4 : w > 150 ? 3 : 2, high = 32 + 34 * city + 26 * pick(2)
    const towers = spread(2, d * 1.02).flatMap((south, row) => spread(parts, w).flatMap((east, i): Local[] => {
      const seed = 20 + row * 4 + i, tower: Local = { east: east + (row ? 9 : -9), south: south + (pick(seed + 20) - 0.5) * 14, eastWestM: 25 + 8 * pick(seed + 40), northSouthM: 18 + 5 * pick(seed + 60), heightM: high + 14 * pick(seed) * (0.5 + city), kind: 'tower' }
      return pick(seed + 80) < 0.08 ? [] : [tower, crown(tower, 0.42, 4.5)]
    }))
    // 中间是花园，南边沿街一排铺面
    return [...towers, ...(pick(3) < 0.5 && d > 130 ? [{ east: 0, south: 0, eastWestM: 38, northSouthM: 18, heightM: 9, kind: 'podium' } as const] : [])]
  },
  office({ wideM, deepM, pick, city }) {
    const w = wideM - EDGE_M * 2, d = deepM - EDGE_M * 2
    // 小地块只放得下一座
    const count = w > 170 ? 2 : 1
    return spread(count, w).flatMap((east, i): Local[] => {
      const side = pick(34 + i) < 0.5 ? -1 : 1, heightM = 38 + 46 * city + (20 + 96 * city) * pick(30 + i) ** 1.4
      const podium: Local = { east, south: side * d * 0.14, eastWestM: w / count - 14 - 18 * pick(36 + i), northSouthM: Math.max(44, d * (0.42 + 0.2 * pick(38 + i))), heightM: 14 + 9 * pick(32 + i), kind: 'podium' }
      const shaft: Local = { east: east + (pick(40 + i) - 0.5) * 16, south: side * d * 0.16, eastWestM: 34 + 12 * pick(42 + i), northSouthM: 31 + 9 * pick(44 + i), heightM, baseM: podium.heightM, kind: 'office' }
      const top = crown(shaft, 0.72, heightM * (0.1 + 0.1 * pick(46 + i)))
      return pick(48 + i) < 0.6 ? [podium, shaft, top, crown(top, 0.5, 5)] : [podium, shaft, crown(shaft, 0.5, 5)]
    })
  },
  village({ wideM, deepM, pick }) {
    const w = wideM - EDGE_M * 2, d = deepM - EDGE_M * 2, rows = Math.max(2, Math.round(d / 34)), parts = Math.max(2, Math.floor(w / 20))
    // 农舍朝南排成几排，东一户西一户地空着
    return spread(rows, d).flatMap((south, row) => spread(parts, w).flatMap((east, i): Local[] => {
      const seed = 100 + row * 20 + i
      return pick(seed) < 0.42 ? [] : [{ east, south: south + (pick(seed + 200) - 0.5) * 7, eastWestM: 11 + 3 * pick(seed + 400), northSouthM: 9, heightM: 6.5 + 2.5 * pick(seed + 600), kind: 'house' }]
    }))
  },
  shed: ({ wideM, deepM, pick }) => spread(2, deepM - EDGE_M * 2).flatMap((south, row) => spread(2 + Math.floor(pick(1) * 2), wideM - EDGE_M * 2).flatMap((east, i, all): Local[] =>
    (pick(40 + row * 4 + i) < 0.12 ? [] : [{ east, south, eastWestM: (wideM - EDGE_M * 2) / all.length - 16, northSouthM: (deepM - EDGE_M * 2) / 2 - 18 - 14 * pick(60 + row * 4 + i), heightM: 8 + 6 * pick(50 + row * 4 + i), kind: 'shed' }]))),
}

/** 远看：最高的两座照原样，其余并成一两条，位置和近看一致，拉近时才不会换了地方 */
export function roughOf(use: ParcelUse, ground: Ground): Local[] {
  // 片区边上的小格只留一座，远郊的干脆不留：远看只占一两个像素
  const locals = LAYOUTS[use](ground), { wideM, deepM } = ground, isSmall = wideM < 150, mass = (parts: readonly Local[]) => parts.slice(0, isSmall ? 1 : 3).map((part): Local => ({ ...part, kind: 'mass' }))
  if (use === 'green' || use === 'village' || (isSmall && ground.city < 0.45)) return []
  if (use === 'tower' || use === 'office') {
    const tall = locals.filter(({ kind }) => kind === use).sort((a, b) => b.heightM - a.heightM).slice(0, 2), low = locals.filter(({ kind }) => kind === 'podium')
    // 塔楼直接从地面画起，裙房画不画都站得住
    return mass([...tall.map((t) => ({ ...t, heightM: t.heightM + (t.baseM ?? 0), baseM: 0 })), ...low.slice(0, use === 'office' ? 1 : 0)])
  }
  if (use === 'shed') return mass(locals.slice(0, 2))
  if (use === 'lane') return mass([{ east: 0, south: 0, eastWestM: wideM * 0.88, northSouthM: deepM * 0.84, heightM: 8, kind: 'mass' }])
  const own = locals.filter(({ kind }) => kind === 'slab'), rows = [...new Set(own.map(({ south }) => south))], picked = [rows[0], rows.at(-1)]
  return mass(picked.flatMap((south) => {
    const [first] = own.filter((l) => l.south === south)
    return first ? [{ ...first, east: 0, eastWestM: wideM * 0.84, northSouthM: 14 }] : []
  }))
}
