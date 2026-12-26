// 地图把一个不是停靠点的折点点歪了，线在那里拐出去又拐回来。由人写明是哪个点，核对过才在画线时略过。
import type { CityKink } from '../src/line/city-pack.ts'
import { metres, type Place } from './city-stops.ts'
import { FOLD_DEG, turnAt } from './city-strays.ts'
import type { RawElement } from './shanghai-source.ts'

/** 离前后两点的连线最多这么远；略过以后这一段最多短这么多 */
export const KINK_OFF_M = 5, KINK_SHORTER_M = 5
/** 单股变双股的地方错开的，写了 splitM 才放到这里 */
export const SPLIT_MOST_M = 6
/** 登记的长度变化记到 0.1 米 */
const ROUNDING_M = 0.051

/** raw 就地改。fixmeOf 是地图写在那个点上的待改说明 */
export function dropKinks(raw: readonly RawElement[], kinks: readonly CityKink[], fixmeOf: (node: number) => string | undefined = () => undefined): void {
  for (const [i, { relation, way: wayId, node, shorterM, splitM, fixme }] of kinks.entries()) {
    const fail = (why: string): never => { throw new Error(`轨道 ${wayId} 点歪的折点 ${node}：${why}`) }
    const way = raw.find((own) => own.type === 'way' && own.id === wayId) ?? fail('没有这条轨道'), line = way.geometry ?? [], at = way.nodes?.indexOf(node) ?? -1
    if (!raw.some((own) => own.type === 'relation' && own.id === relation && own.members?.some(({ type, ref }) => type === 'way' && ref === wayId))) fail(`关系 ${relation} 不走这条轨道`)
    if (at < 0) fail('轨道上已经没有这个点，应删掉这条')
    if (raw.some((own) => own.type === 'node' && own.id === node)) fail('是停靠点，不能略过')
    const [before, here, after] = [line[at - 1], line[at], line[at + 1]]
    if (!before || !here || !after) return fail('是轨道的头或尾，不能略过')
    const foldOf = () => Math.max(...[at - 1, at, at + 1].map((own) => turnAt(line, own))), was = foldOf()
    if (was <= FOLD_DEG) fail(`折角只有 ${was.toFixed(0)}°，应删掉这条`)
    const [a, b, c] = [metres(before, here), metres(here, after), metres(before, after)], half = (a + b + c) / 2, offM = 2 * Math.sqrt(Math.max(0, half * (half - a) * (half - b) * (half - c))) / c, changeM = a + b - c
    if (splitM !== undefined) {
      const last = line.length - 1, end = at === 1 ? way.nodes?.[0] : at === last - 1 ? way.nodes?.[last] : undefined, gapM = at === 1 ? a : b
      if (end === undefined) return fail('不挨着轨道的端点，不是单股变双股的地方')
      if (!isSplit(raw, relation, wayId, end)) fail('两侧不是一侧单股、一侧双股，不能写 splitM')
      if (Math.abs(gapM - splitM) > ROUNDING_M) fail(`错开 ${gapM.toFixed(1)} m，登记的是 ${splitM} m`)
      if (Math.max(offM, changeM) <= KINK_OFF_M) fail(`不到 ${KINK_OFF_M} m，用不着写 splitM`)
      if (fixmeOf(node) !== fixme) fail(`地图上的待改说明是“${fixmeOf(node) ?? '没有写'}”，登记的是“${fixme ?? ''}”`)
    }
    const offMostM = splitM === undefined ? KINK_OFF_M : SPLIT_MOST_M, shorterMostM = splitM === undefined ? KINK_SHORTER_M : SPLIT_MOST_M
    if (offM > offMostM) fail(`离前后两点的连线 ${offM.toFixed(1)} m，超过 ${offMostM} m`)
    if (changeM > shorterMostM) fail(`略过以后短 ${changeM.toFixed(1)} m，超过 ${shorterMostM} m`)
    if (Math.abs(changeM - shorterM) > ROUNDING_M) fail(`略过以后短 ${changeM.toFixed(1)} m，登记的是 ${shorterM} m`)
    way.nodes?.splice(at, 1); line.splice(at, 1)
    // 同一条轨道上挨着的几个点要一起略过才顺，等这条轨道登记的都略过了再核
    if (kinks.slice(i + 1).some((own) => own.way === wayId)) continue
    const now = foldOf()
    if (now > FOLD_DEG) fail(`略过以后折角还有 ${now.toFixed(0)}°`)
  }
}

/** 这条轨道只有自己这个方向走，在 end 接着它的那条两个方向都走 */
function isSplit(raw: readonly RawElement[], relation: number, wayId: number, end: number): boolean {
  const own = raw.find(({ type, id }) => type === 'relation' && id === relation), waysOf = (item?: RawElement): number[] => (item?.members ?? []).filter(({ type }) => type === 'way').map(({ ref }) => ref)
  const others = raw.filter(({ type, id, tags }) => type === 'relation' && id !== relation && tags?.ref === own?.tags?.ref).map(waysOf)
  const beside = waysOf(own).filter((id) => { const nodes = raw.find((item) => item.type === 'way' && item.id === id)?.nodes; return id !== wayId && (nodes?.[0] === end || nodes?.at(-1) === end) })
  return others.length > 0 && others.every((ways) => !ways.includes(wayId)) && beside.length === 1 && others.some((ways) => beside.every((id) => ways.includes(id)))
}
