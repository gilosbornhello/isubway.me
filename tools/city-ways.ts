// 地图关系把轨道的次序列错、或同几条连着列了几遍，登记过的按首尾相接重排。一条不添，只去掉连在一起的重复。
import type { CityNetwork, CityPack } from '../src/line/city-pack.ts'
import type { SourceElement } from './shanghai-source.ts'

/** endsOf 给出一条轨道两头的点。接好以后朝哪头开，由 isForward 看停靠点的先后定 */
export function chainWays(ways: readonly number[], endsOf: (way: number) => readonly [number, number], label: string, isForward: (order: readonly number[]) => boolean): number[] {
  const once = blockRepeats(ways).length > 0 ? [...new Set(ways)] : ways.filter((way, i) => way !== ways[i - 1])
  if (new Set(once).size !== once.length) throw new Error(`${label} 有隔开的重复轨道，不能按首尾相接排`)
  const at = new Map<number, number[]>()
  for (const way of once) for (const end of endsOf(way)) at.set(end, [...at.get(end) ?? [], way])
  const tips = [...at].filter(([, own]) => own.length === 1).map(([end]) => end)
  if (tips.length !== 2 || [...at.values()].some((own) => own.length > 2)) throw new Error(`${label} 的轨道不止一种接法，或接不起来`)
  const order: number[] = []
  for (let end = tips[0]; end !== undefined;) {
    const way = at.get(end)?.find((own) => !order.includes(own))
    if (way === undefined) break
    order.push(way)
    const [a, b] = endsOf(way)
    end = a === end ? b : a
  }
  if (order.length !== once.length) throw new Error(`${label} 的轨道分成了几截，接不起来`)
  const sorted = isForward(order) ? order : order.reverse()
  if (sorted.join() === ways.join()) throw new Error(`${label} 的轨道本来就接得上，应删掉这条更正`)
  return sorted
}

/** 连成一段、不只是紧挨着的重复（甲乙乙甲甲乙）是哪几条。中间夹着别的轨道的可能真是折回去走，不算 */
export function blockRepeats(ways: readonly number[]): number[] {
  const once = ways.filter((way, i) => way !== ways[i - 1]), repeated = new Set(once.filter((way, i) => once.indexOf(way) !== i)), spots = once.flatMap((way, i) => (repeated.has(way) ? [i] : []))
  return spots.every((spot, i) => i === 0 || spot - (spots[i - 1] ?? NaN) === 1) ? [...repeated] : []
}

/** 去掉连成一段的重复以后，这一段和对向同一段差多少算不对 */
const SAME_STRETCH = 0.05
/** 去掉过连成一段的重复的关系：更正里要写明是哪几条，理顺后这一段要和对向一样长 */
export function repeatProblems(elements: readonly SourceElement[], { corrections = [] }: CityPack, { routes }: Pick<CityNetwork, 'routes'>): string[] {
  const nodesOf = new Map(elements.filter(({ type }) => type === 'way').map(({ id, marks = [] }) => [id, marks.map(([, node]) => node)]))
  return elements.flatMap((own) => {
    const removed = own.type === 'relation' ? blockRepeats(own.ways ?? []) : [], note = corrections.find(({ element, tag }) => tag === 'ways:order' && element === `relation/${own.id}`)?.note
    if (removed.length === 0) return []
    if (note === undefined) return [`关系 ${own.id} 的轨道 ${removed.join('、')} 连着列了几遍，没有登记次序`]
    const unsaid = removed.filter((way) => !note.includes(String(way))), route = routes.find(({ relation }) => relation === own.id), back = routes.find(({ id }) => id === route?.opposite)
    if (unsaid.length > 0) return [`关系 ${own.id} 的次序登记没有写明去掉了重复的轨道 ${unsaid.join('、')}`]
    if (!route || !back) return [`关系 ${own.id} 去掉了重复的轨道，却没有对向可以比长度`]
    // 重复的那几条上的停车点，前后各多取一站；一站也没有的比整条
    const nodes = new Set(removed.flatMap((way) => nodesOf.get(way) ?? [])), on = route.stops.flatMap(({ node }, i) => (node !== null && nodes.has(node) ? [i] : [])), last = route.stops.length - 1
    const from = route.stops[on.length > 0 ? Math.max(0, Math.min(...on) - 1) : 0], to = route.stops[on.length > 0 ? Math.min(last, Math.max(...on) + 1) : last], mOf = (station?: string) => back.stops.find((stop) => stop.station === station)?.m ?? NaN
    const lengthM = (to?.m ?? NaN) - (from?.m ?? NaN), otherM = mOf(from?.station) - mOf(to?.station)
    return Math.abs(lengthM / otherM - 1) <= SAME_STRETCH ? [] : [`关系 ${own.id} 去掉重复以后 ${from?.station} 到 ${to?.station} 是 ${lengthM.toFixed(0)} m，对向 ${otherM.toFixed(0)} m，相差超过 ${SAME_STRETCH * 100}%`]
  })
}
