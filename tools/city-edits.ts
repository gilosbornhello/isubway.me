// 地图登记的更正，每座城有上限：太多就是地图那一带质量不行，要停下来问。能开的线和只能看的线分开数。
import { viewReasonsOf, type CityNetwork, type CityPack } from '../src/line/city-pack.ts'

/** 能开的线，每座城最多这么多处；只能看的线另计 */
export const OPEN_MOST = 6, VIEW_MOST = 15
export type EditKind = 'joins' | 'stops' | 'strays' | 'straights' | 'swaps' | 'kinks' | 'order' | 'trims'
export interface CityEdit { readonly kind: EditKind; /** 同一处两个方向各写一条的，名字相同 */ readonly place: string; /** 落在哪几条线。说不出来是空的 */ readonly lines: readonly string[] }

/** 同一处只列一次 */
export function editsOf({ extract, corrections = [] }: CityPack, { routes }: CityNetwork): CityEdit[] {
  const lineOf = (relation: number): string[] => [...new Set(routes.filter((route) => route.relation === relation).map(({ line }) => line))]
  /** 同一条关系漏列的几站算一处，要有旁证：补的都在这条关系自己的轨道上，补完和对向正好倒序，而对向那条自己是列全的 */
  const isBacked = (relation: number): boolean => {
    const own = routes.find((route) => route.relation === relation), other = routes.find(({ id }) => id === own?.opposite), lists = (extract.stops ?? []).filter((item) => item.kind === 'list')
    if (!own || !other || lists.some((item) => item.relation === other.relation)) return false
    return lists.filter((item) => item.relation === relation).every(({ node }) => own.stops.some((stop) => stop.node === node || stop.placed?.centre === String(node))) && own.stops.map(({ station }) => station).join() === other.stops.map(({ station }) => station).reverse().join()
  }
  const all: CityEdit[] = [
    ...(extract.joins ?? []).map(({ at, first, then }) => ({ kind: 'joins' as const, place: at, lines: [...lineOf(first), ...lineOf(then)] })),
    ...(extract.stops ?? []).map((own) => ({ kind: 'stops' as const, place: own.kind === 'list' && own.instead === undefined && isBacked(own.relation) ? `list ${own.relation}` : `${own.kind} ${own.name}`, lines: own.kind === 'drop' ? (own.line ? [own.line] : []) : lineOf(own.relation) })),
    ...(extract.strays ?? []).map(({ name, relation }) => ({ kind: 'strays' as const, place: name, lines: lineOf(relation) })),
    ...(extract.straights ?? []).map(({ from, to, relation }) => ({ kind: 'straights' as const, place: [from, to].sort().join('到'), lines: lineOf(relation) })),
    ...(extract.swaps ?? []).map(({ relations }) => ({ kind: 'swaps' as const, place: relations.join(), lines: relations.flatMap(lineOf) })),
    ...(extract.kinks ?? []).map(({ node, relation }) => ({ kind: 'kinks' as const, place: String(node), lines: lineOf(relation) })),
    // 也是折点画得不准，和 kinks 算在一栏
    ...(extract.corners ?? []).map(({ node, relation }) => ({ kind: 'kinks' as const, place: String(node), lines: lineOf(relation) })),
    ...corrections.filter(({ tag }) => tag === 'ways:order' || tag === 'members:order').map(({ element, tag, note }) => ({ kind: 'order' as const, place: tag === 'members:order' ? note ?? element : element, lines: lineOf(Number(element.split('/')[1])) })),
    ...(extract.trims ?? []).map((own) => ({ kind: 'trims' as const, place: 'keep' in own ? [...own.keep].sort().join('到') : 'change' in own ? own.change : 'loop' in own ? own.loop : String(own.beyond), lines: lineOf(own.relation) })),
  ]
  const merged = new Map<string, CityEdit>()
  for (const own of all) { const key = `${own.kind} ${own.place}`, before = merged.get(key); merged.set(key, { ...own, lines: [...new Set([...before?.lines ?? [], ...own.lines])] }) }
  return [...merged.values()]
}

/** 说不出落在哪条线的、有一条线能开的，都算能开的。以后哪条线放开，它的登记就自动算回来 */
export function editCounts(pack: CityPack, network: CityNetwork): { readonly open: number; readonly viewOnly: number } {
  const edits = editsOf(pack, network), viewed = edits.filter(({ lines }) => lines.length > 0 && lines.every((line) => viewReasonsOf(pack, network, line).length > 0))
  return { open: edits.length - viewed.length, viewOnly: viewed.length }
}
