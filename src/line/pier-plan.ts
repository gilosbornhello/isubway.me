// 哪几根示意桥墩要给车行道、路口和国铁让开，让到哪。全网先算好存成 data/<城市>/piers.json，由 tools/piers.ts 生成，这里只读。

/** 顺着桥挪多少；legs 是两边的柱子离桥中线多远（右为正），空的就是正中一根 */
export interface PierSpot { readonly alongM: number; readonly isSlim: boolean; readonly legs: readonly number[] }
/** 没列到的照原样立；null 是放不下，不画 */
export type PierMoves = ReadonlyMap<number, PierSpot | null>
export interface PierPlan { /** 键是 piersAlong 给的次序 */ readonly far: PierMoves; /** 离开几米的两座桥各立各的墩，见 piersAlong 的 isEach */ readonly isEach?: boolean; /** 列车近旁画的，按交路和走法分，见 nearIdOf；键是 pierKey */ readonly near: Readonly<Record<string, PierMoves>> }
export interface PierPack { readonly schema: string; readonly isEach?: true; readonly far: readonly number[]; readonly near: Readonly<Record<string, readonly number[]>> }
export const PIER_SCHEMA = 'itrain.piers/1'

/** 近旁画的桥墩立在哪条线上：本线、对向轨道自己的桥、两股道正中间 */
export const LANE = { own: 0, mate: 1, between: 2 } as const
/** 站里其余的股道从这一格往后排，次序照 besideTracks 给的 */
export const BESIDE_LANE = 3, LANES = 16
export const pierKey = (index: number, lane: number): number => index * LANES + lane
/** 大站车、直达车在几座站走的股道不同，里程也不同，桥墩另算一份 */
export const nearIdOf = (route: string, isThrough: boolean): string => (isThrough ? `${route}|through` : route)

/** 一根接一根：和上一根的键差多少，柱子几根（3 是正中一根细的，4 是偏一点的一根细的，-1 是不画），挪多少，再是每根柱子的位置（分米） */
const SLIM = 3, SLIM_ASIDE = 4, GONE = -1
export function packMoves(moves: PierMoves): number[] {
  let last = 0
  return [...moves].flatMap(([key, spot]) => {
    const gap = key - last
    last = key
    return spot ? [gap, spot.isSlim ? (spot.legs.length ? SLIM_ASIDE : SLIM) : spot.legs.length, spot.alongM, ...spot.legs.map((m) => Math.round(m * 10))] : [gap, GONE]
  })
}
export function unpackMoves(row: readonly number[]): PierMoves {
  const out = new Map<number, PierSpot | null>()
  for (let i = 0, key = 0; i < row.length;) {
    const [gap = 0, kind = GONE, alongM = 0] = row.slice(i, i + 3), count = kind === SLIM ? 0 : kind === SLIM_ASIDE ? 1 : kind
    key += gap
    out.set(key, kind === GONE ? null : { alongM, isSlim: kind === SLIM || kind === SLIM_ASIDE, legs: row.slice(i + 3, i + 3 + count).map((m) => m / 10) })
    i += 3 + count // 不画的只有两格，count 正好是 -1
  }
  return out
}
const SHANGHAI_PIERS = new URL('../../data/shanghai/piers.json', import.meta.url).href
export async function loadPierPlan(url = SHANGHAI_PIERS): Promise<PierPlan> {
  const response = await fetch(url), pack = await response.json() as PierPack // 下一行核对
  if (pack.schema !== PIER_SCHEMA) throw new Error('桥墩数据不合格')
  return { far: unpackMoves(pack.far), isEach: pack.isEach === true, near: Object.fromEntries(Object.entries(pack.near).map(([id, row]) => [id, unpackMoves(row)])) }
}
