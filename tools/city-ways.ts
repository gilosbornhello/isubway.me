// 地图关系把轨道的次序列错、或同一条连着列了两遍，登记过的按首尾相接重排。一条不添，只去掉紧挨着的重复。

/** endsOf 给出一条轨道两头的点。接好以后朝哪头开，由 isForward 看停靠点的先后定 */
export function chainWays(ways: readonly number[], endsOf: (way: number) => readonly [number, number], label: string, isForward: (order: readonly number[]) => boolean): number[] {
  const once = ways.filter((way, i) => way !== ways[i - 1])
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
