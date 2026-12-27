// 列车进了尽头站，换头再开到别处，地图写成一条关系。游戏里一趟车不换头，登记过的截到尽头站为止。
// 首站之前、末站之后折回去的一小截轨道，登记过的剪掉，见 cutEnds。
import type { CityTrim, CityTrimBeyond } from '../src/line/city-pack.ts'
import type { RawElement } from './shanghai-source.ts'
import type { SwapWorld } from './city-swaps.ts'

type Member = { readonly type: string; readonly ref: number; readonly role: string }
type World = Pick<SwapWorld, 'nameOf' | 'nodesOf' | 'placeOf'> & {
  /** 跑这条关系的车多长 */ readonly trainM: (relation: number) => number
  /** 这条关系所在的线路，在 missing 里写的话 */ readonly missingOf: (relation: number) => string
}
/** 折角比这小就不算换头，车能一路开过去，不许截 */
export const TRIM_TURN_DEG = 60

/** 头尾最多剪这么长；登记的米数记到 0.1 米 */
export const CUT_MOST_M = 150
const CUT_ROUNDING_M = 0.051

const EARTH_M_PER_DEG = 111_320
/** 换完返回新的成员表，原来的不动。只去掉整条轨道和停靠点，留下的一个点也不挪 */
export function trimTracks(members: ReadonlyMap<number, readonly Member[]>, trims: readonly CityTrim[], { nameOf, nodesOf, placeOf, trainM, missingOf }: World): Map<number, readonly Member[]> {
  const trimmed = new Map(members)
  const offset = (from: number, to: number): [number, number] => offsetOf(placeOf(from), placeOf(to))
  const lengthM = (nodes: readonly number[]): number => nodes.slice(1).reduce((sum, node, i) => sum + Math.hypot(...offset(nodes[i] ?? node, node)), 0)
  const stopsOf = (list: readonly Member[]): readonly Member[] => list.filter(({ type }) => type === 'node')
  const namesOf = (list: readonly Member[]): string[] => stopsOf(list).map(({ ref }) => nameOf(ref) ?? String(ref))
  const keeps = trims.filter((own) => 'keep' in own)
  for (const { relation, keep: [first, last] } of keeps) {
    const fail = (why: string): never => { throw new Error(`关系 ${relation} 截到 ${first}—${last}：${why}`) }
    const own = members.get(relation) ?? fail(`没有关系 ${relation}`), stops = stopsOf(own), names = namesOf(own), at = names.indexOf(first), to = names.indexOf(last)
    if (at < 0 || to < 0) fail(`站序里没有 ${at < 0 ? first : last}`)
    if (at >= to) fail('两站的先后和行车方向相反')
    if (at === 0 && to === names.length - 1) fail('本来就到这两站为止，应删掉这条')
    if (at > 0 && to < names.length - 1) fail('一次只能截一头')
    // 对向各登各的，不拿一个方向推另一个
    const back = [...names].reverse().join()
    if (!keeps.some((other) => other.relation !== relation && other.keep[0] === last && other.keep[1] === first && namesOf(members.get(other.relation) ?? []).join() === back)) fail('对向那条没有登记，或站序不是正好倒过来')
    const isTail = at === 0, cut = stops[isTail ? to : at]?.ref ?? fail('没有停靠点'), gone = names.filter((_, i) => i < at || i > to)
    for (const name of gone) if (!missingOf(relation).includes(name)) fail(`截掉的 ${name} 没有写进这条线的 missing`)
    const paths = walk(own.filter(({ type }) => type === 'way').map(({ ref }) => ref), nodesOf) ?? fail('轨道接不起来，先改好再截')
    const seams = paths.flatMap(({ nodes }, i) => i > 0 && nodes[0] === cut ? [i] : []), [seam = 0] = seams
    if (seams.length === 0) fail('停靠点不在轨道的端点上，截下去要切开一条轨道')
    if (seams.length > 1) fail('轨道不止一次经过这个停靠点')
    const before = paths[seam - 1]?.nodes ?? [], after = paths[seam]?.nodes ?? [], turnDeg = turn(offset(before.at(-2) ?? cut, cut), offset(cut, after[1] ?? cut))
    if (turnDeg <= TRIM_TURN_DEG) fail(`截断的地方只折 ${turnDeg.toFixed(0)}°，车能开过去，不许截`)
    // 停车点就是截断处，车只能整列停在这一侧的尽头轨道上。短了就是截错了地方，不挪停车点
    const berthM = lengthM(isTail ? before : after), needM = trainM(relation)
    if (berthM < needM) fail(`尽头那条轨道只有 ${berthM.toFixed(0)} m，停不下 ${needM.toFixed(0)} m 的车`)
    trimmed.set(relation, [...stops.slice(at, to + 1), ...(isTail ? paths.slice(0, seam) : paths.slice(seam)).map(({ way }) => ({ type: 'way', ref: way, role: '' }))])
  }
  return trimmed
}

/** 首站之前、末站之后，轨道折了回去，车开不过去：从折点往外剪掉。raw 就地改，两座站之间一个点也不动 */
export function cutEnds(raw: readonly RawElement[], trims: readonly CityTrim[], trainM: (relation: number) => number): void {
  for (const { relation, way: wayId, beyond, cutM } of trims.filter((own): own is CityTrimBeyond => 'beyond' in own)) {
    const fail = (why: string): never => { throw new Error(`关系 ${relation} 的轨道 ${wayId} 从折点 ${beyond} 往外剪：${why}`) }
    const waysOf = ({ members = [] }: RawElement): number[] => members.filter(({ type }) => type === 'way').map(({ ref }) => ref), find = (id: number) => raw.find((own) => own.type === 'way' && own.id === id)
    const own = raw.find(({ type, id }) => type === 'relation' && id === relation) ?? fail('没有这条关系'), way = find(wayId) ?? fail('没有这条轨道'), ids = waysOf(own)
    if (ids.filter((id) => id === wayId).length !== 1 || (ids[0] !== wayId && ids.at(-1) !== wayId)) fail('不是这条关系头上或末尾的轨道')
    if (raw.some((other) => other.type === 'relation' && other.id !== relation && waysOf(other).includes(wayId))) fail('别的关系也走这条轨道，剪了会带累它')
    const pathOf = () => (walk(ids, (id) => find(id)?.nodes ?? []) ?? fail('轨道接不起来，先改好再剪')).flatMap(({ way: id, nodes }, i) => nodes.slice(i > 0 ? 1 : 0).map((node) => ({ node, at: find(id)?.geometry?.[find(id)?.nodes?.indexOf(node) ?? -1] ?? fail(`轨道 ${id} 缺点 ${node}`) })))
    const lengthOf = (path: ReturnType<typeof pathOf>): number => path.slice(1).reduce((sum, { at }, i) => sum + Math.hypot(...offsetOf(path[i]?.at ?? at, at)), 0)
    const turnAt = (path: ReturnType<typeof pathOf>, i: number): number => { const [a, b, c] = [path[i - 1], path[i], path[i + 1]]; return a && b && c ? turn(offsetOf(a.at, b.at), offsetOf(b.at, c.at)) : 0 }
    const path = pathOf(), at = path.findIndex(({ node }) => node === beyond), calls = (own.members ?? []).filter(({ type }) => type === 'node').map(({ ref }) => ref), [first = -1, last = -1] = [calls[0], calls.at(-1)].map((call) => path.findIndex(({ node }) => node === call))
    if (first < 0 || last < first) fail('首末两座站的停靠点不在轨道上，或站序和轨道相反')
    if (at < 0 || !way.nodes?.includes(beyond)) fail('轨道上没有这个折点，应删掉这条')
    if (at >= first && at <= last) fail('在首末两座站之间，不许剪')
    const turnDeg = turnAt(path, at), isHead = at < first
    if (turnDeg <= TRIM_TURN_DEG) fail(`只折 ${turnDeg.toFixed(0)}°，车能开过去，应删掉这条`)
    const goneM = lengthOf(isHead ? path.slice(0, at + 1) : path.slice(at))
    if (goneM > CUT_MOST_M) fail(`要剪掉 ${goneM.toFixed(1)} m，超过 ${CUT_MOST_M} m`)
    if (Math.abs(goneM - cutM) > CUT_ROUNDING_M) fail(`要剪掉 ${goneM.toFixed(1)} m，登记的是 ${cutM} m`)
    const roomM = lengthOf(isHead ? path.slice(at, first + 1) : path.slice(last, at + 1)), needM = trainM(relation)
    if (roomM < needM) fail(`剪完${isHead ? '首站' : '末站'}停车点外面只剩 ${roomM.toFixed(0)} m，停不下 ${needM.toFixed(0)} m 的车`)
    // 轨道画的方向可能和行车方向相反，看折点哪一侧连着站
    const inner = path[isHead ? at + 1 : at - 1]?.node, nodes = way.nodes ?? [], i = nodes.indexOf(beyond), keepsAfter = nodes[i + 1] === inner
    if (!keepsAfter && nodes[i - 1] !== inner) fail('折点正好在两条轨道相接的地方，不用切开，应改成去掉整条轨道')
    way.nodes = keepsAfter ? nodes.slice(i) : nodes.slice(0, i + 1)
    way.geometry = keepsAfter ? way.geometry?.slice(i) : way.geometry?.slice(0, i + 1)
    const left = pathOf(), worstDeg = Math.max(...left.map((_, k) => turnAt(left, k)))
    if (worstDeg > TRIM_TURN_DEG) fail(`剪完还有 ${worstDeg.toFixed(0)}° 的折角`)
  }
}

function offsetOf(a: { readonly lat: number; readonly lon: number }, b: { readonly lat: number; readonly lon: number }): [number, number] {
  return [(b.lon - a.lon) * EARTH_M_PER_DEG * Math.cos(a.lat * Math.PI / 180), (b.lat - a.lat) * EARTH_M_PER_DEG]
}

/** 照成员次序走一遍，每条轨道的点按行车方向排。接不上返回 null */
export function walk(ways: readonly number[], nodesOf: (way: number) => readonly number[]): { way: number; nodes: readonly number[] }[] | null {
  const [first] = ways
  if (first === undefined) return null
  for (const start of [[...nodesOf(first)], [...nodesOf(first)].reverse()]) {
    const out: { way: number; nodes: readonly number[] }[] = [{ way: first, nodes: start }]
    for (const way of ways.slice(1)) {
      const nodes = nodesOf(way), end = out.at(-1)?.nodes.at(-1)
      if (nodes[0] === end) out.push({ way, nodes: [...nodes] })
      else if (nodes.at(-1) === end) out.push({ way, nodes: [...nodes].reverse() })
      else break
    }
    if (out.length === ways.length) return out
  }
  return null
}

function turn([ax, ay]: readonly [number, number], [bx, by]: readonly [number, number]): number {
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180 / Math.PI
}
