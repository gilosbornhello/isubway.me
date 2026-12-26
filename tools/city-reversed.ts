// 地图关系的成员整条倒着列：名字和股道都对，只有停靠点和轨道的次序是反的。登记过的一起倒过来，倒完再核。
import type { SourceElement } from './shanghai-source.ts'

type Spot = readonly [x: number, y: number]
/** 两股隔这么远以内才分得清左右，单位厘米。再远是分开走的两条隧道，再近是同一股 */
const BESIDE_CM = [200, 4000] as const

/** 停靠点和轨道一起倒过来。原来的次序本来就和名字一致的，不许倒 */
export function reversedMembers(relation: SourceElement, nameOf: (node: number) => string, label: string): SourceElement {
  if (relation.tags['members:order'] !== 'reversed' || relation.tags['roundtrip'] === 'yes') throw new Error(`${label} 的 members:order 只能写 reversed，环线不能用`)
  if (relation.tags['ways:order'] !== undefined || relation.tags['stops:order'] !== undefined) throw new Error(`${label} 不能同时登记两种次序`)
  const stops = [...relation.stops ?? []].reverse(), ends = [stops[0], stops.at(-1)].map((own) => (own ? nameOf(own[0]) : '')), [from, to] = ends.map((own) => label.indexOf(own))
  if (from === undefined || to === undefined || from < 0 || to < 0) throw new Error(`${label} 的名字里没有写首末两站 ${ends.join('、')}，核不了方向`)
  if (from > to) throw new Error(`${label} 的停靠点本来就和名字一个方向，应删掉这条更正`)
  return { ...relation, stops, ways: [...relation.ways ?? []].reverse() }
}

/** 倒过来以后，写了单行方向的轨道都要顺着走。返回要写进说明的话 */
export function onewayNote(ways: readonly number[], flipped: readonly number[], onewayOf: (way: number) => string | undefined, label: string): string {
  const said = ways.filter((way) => ['yes', '-1'].includes(onewayOf(way) ?? '')), against = said.filter((way) => (onewayOf(way) === 'yes') === flipped.includes(way))
  if (against.length > 0) throw new Error(`${label} 倒过来以后，轨道 ${against.join('、')} 逆着地图写的单行方向`)
  return said.length > 0 ? `写了单行方向的 ${said.length} 条轨道都顺着走` : '这些轨道都没有写单行方向，没法拿它核'
}

/** 对向那股要多半在该在的那一边：靠右行车在左，靠左行车在右 */
export function checkBeside(own: readonly Spot[], other: readonly Spot[], running: 'left' | 'right', label: string): string {
  let left = 0, right = 0
  own.slice(1).forEach((to, i) => {
    const from = own[i]
    if (!from) return
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]], mid: Spot = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], near = nearest(other, mid), awayCm = near ? Math.hypot(near[0] - mid[0], near[1] - mid[1]) : 0
    if (!near || awayCm < BESIDE_CM[0] || awayCm > BESIDE_CM[1]) return
    const longCm = Math.hypot(dx, dy)
    if (dx * (near[1] - mid[1]) - dy * (near[0] - mid[0]) > 0) left += longCm; else right += longCm
  })
  const [should, wrong] = running === 'right' ? [left, right] : [right, left]
  if (should <= wrong) throw new Error(`${label} 倒过来以后，对向那股多半在行车方向的${running === 'right' ? '右' : '左'}边，开到了对面的股道上`)
  return `对向那股 ${Math.round(should / (should + wrong) * 100)}% 在行车方向的${running === 'right' ? '左' : '右'}边`
}
function nearest(line: readonly Spot[], at: Spot): Spot | null {
  let best: Spot | null = null, bestCm = Infinity
  line.slice(1).forEach((to, i) => {
    const from = line[i]
    if (!from) return
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]], long = dx * dx + dy * dy, share = long === 0 ? 0 : Math.min(1, Math.max(0, ((at[0] - from[0]) * dx + (at[1] - from[1]) * dy) / long))
    const spot: Spot = [from[0] + share * dx, from[1] + share * dy], cm = Math.hypot(spot[0] - at[0], spot[1] - at[1])
    if (cm < bestCm) { best = spot; bestCm = cm }
  })
  return best
}
