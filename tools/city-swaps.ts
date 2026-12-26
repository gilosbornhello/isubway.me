// 地图把同一段两股轨道写进了相反方向的关系：轨道自己标了行车方向，两条关系都逆着它走。由人写明是哪几条，核对过才互换。
import type { CityDirection, CitySwap } from '../src/line/city-pack.ts'
import { metres, type Place } from './city-stops.ts'

type Member = { readonly type: string; readonly ref: number; readonly role: string }
export interface SwapWorld { readonly nameOf: (node: number) => string | undefined; readonly nodesOf: (way: number) => readonly number[]; readonly placeOf: (node: number) => Place; readonly tagsOf: (way: number) => Readonly<Record<string, string | undefined>> }
/** 看对向在哪一边：每隔这么远取一点；离得太近分不清，太远不算同一段 */
const STEP_M = 50, NEAR_M = 1.5, FAR_M = 60
/** 一边占到这么多才算数；换边连着这么多点才算一次交叉 */
const MOST = 0.9, RUN = 4
const DIRECTION = 'railway:preferred_direction'

/** 换完返回新的成员表，原来的不动 */
export function swapTracks(members: ReadonlyMap<number, readonly Member[]>, swaps: readonly CitySwap[], world: SwapWorld): Map<number, readonly Member[]> {
  const swapped = new Map(members)
  for (const { relations: [a, b], ways: [mine, theirs] } of swaps) {
    const fail = (why: string): never => { throw new Error(`关系 ${a} 和 ${b} 互换轨道：${why}`) }
    const ownA = swapped.get(a) ?? fail(`没有关系 ${a}`), ownB = swapped.get(b) ?? fail(`没有关系 ${b}`)
    const idsA = mine.map(([way]) => way), idsB = theirs.map(([way]) => way)
    for (const [way, noted] of [...mine, ...theirs]) if (world.tagsOf(way)[DIRECTION] !== noted) fail(`轨道 ${way} 的行车方向标签现在是 ${world.tagsOf(way)[DIRECTION] ?? '没有写'}，登记时是 ${noted}`)
    const nextA = replace(ownA, idsA, [...idsB].reverse()) ?? fail(`关系 ${a} 里登记的轨道不全，或不连着。地图可能改好了，应删掉这条`), nextB = replace(ownB, idsB, [...idsA].reverse()) ?? fail(`关系 ${b} 里登记的轨道不全，或不连着。地图可能改好了，应删掉这条`)
    const noted = new Map([...mine, ...theirs]), along = (own: readonly Member[]) => orient(waysOf(own), world).filter(({ way }) => noted.has(way)).map(({ way, travel }) => travel === noted.get(way))
    if (![...along(ownA), ...along(ownB)].every((ok) => !ok)) fail('现在不全是逆着轨道标的方向走，应删掉或改这条')
    if (![nextA, nextB].every((own) => isJoined(waysOf(own), world))) fail('换完轨道接不上')
    if (![...along(nextA), ...along(nextB)].every((ok) => ok)) fail('换完不全是顺着轨道标的方向走')
    const stopsA = restop(ownA, nextA, ownB, idsA, world), stopsB = restop(ownB, nextB, ownA, idsB, world)
    if (!stopsA || !stopsB) return fail('换过去的轨道上找不到同名的停靠点')
    const before = sidesOf(ownA, ownB, new Set(idsA), world), after = sidesOf(stopsA, stopsB, new Set(idsB), world)
    if (after.inside === null || after.outside === null) fail('换完看不出对向轨道在哪一边')
    if (after.inside !== after.outside) fail('换完这一段的对向轨道和前后不在同一边')
    if (after.crossings > before.crossings) fail(`换完多出 ${after.crossings - before.crossings} 次交叉`)
    swapped.set(a, stopsA).set(b, stopsB)
  }
  return swapped
}

const waysOf = (own: readonly Member[]): number[] => own.filter(({ type }) => type === 'way').map(({ ref }) => ref)

/** 把连着的一组轨道换成另一组；原来那组不全、不连着、次序不同就给 null */
function replace(own: readonly Member[], from: readonly number[], to: readonly number[]): Member[] | null {
  const ways = own.filter(({ type }) => type === 'way'), at = ways.findIndex((_, i) => from.every((id, k) => ways[i + k]?.ref === id))
  if (at < 0) return null
  return [...own.filter(({ type }) => type !== 'way'), ...ways.slice(0, at), ...to.map((ref): Member => ({ type: 'way', ref, role: ways[at]?.role ?? '' })), ...ways.slice(at + from.length)]
}

/** 换掉的轨道上的停靠点，改用对方关系里在新轨道上的同名点；名字和次序不变 */
function restop(own: readonly Member[], next: readonly Member[], other: readonly Member[], gone: readonly number[], world: SwapWorld): Member[] | null {
  const now = new Set(waysOf(next).flatMap((way) => [...world.nodesOf(way)])), left = new Set(gone.flatMap((way) => [...world.nodesOf(way)]))
  const stops = own.filter(({ type }) => type === 'node').map((stop) => {
    if (!left.has(stop.ref) || now.has(stop.ref)) return stop
    const name = world.nameOf(stop.ref), twin = other.find(({ type, ref }) => type === 'node' && now.has(ref) && name !== undefined && world.nameOf(ref) === name)
    return twin ? { ...stop, ref: twin.ref } : null
  })
  return stops.some((stop) => stop === null) ? null : [...stops.filter((stop) => stop !== null), ...next.filter(({ type }) => type === 'way')]
}

const endsOf = (way: number, { nodesOf }: SwapWorld): [number | undefined, number | undefined] => [nodesOf(way)[0], nodesOf(way).at(-1)]
const isJoined = (ways: readonly number[], world: SwapWorld): boolean => ways.slice(1).every((way, i) => { const before = ways[i]; return before !== undefined && endsOf(before, world).some((end) => endsOf(way, world).includes(end)) })

/** 每条轨道是顺着画的方向走，还是倒着走。看和下一条接在哪一头，末一条看和前一条 */
function orient(ways: readonly number[], world: SwapWorld): { way: number; travel: CityDirection }[] {
  return ways.map((way, i) => {
    const [from, to] = endsOf(way, world), next = ways[i + 1], before = ways[i - 1]
    const isForward = next !== undefined ? endsOf(next, world).includes(to) : before === undefined || endsOf(before, world).includes(from)
    return { way, travel: isForward ? 'forward' : 'backward' }
  })
}

/** 对向轨道在行车方向的哪一边：换的这一段、别的区段各看一次，再数换了几次边 */
function sidesOf(own: readonly Member[], other: readonly Member[], swappedWays: ReadonlySet<number>, world: SwapWorld) {
  const lineOf = (from: readonly Member[]) => orient(waysOf(from), world).flatMap(({ way, travel }) => { const nodes = [...world.nodesOf(way)]; return (travel === 'forward' ? nodes : nodes.reverse()).map((node) => ({ way, at: world.placeOf(node) })) })
  const twin = lineOf(other).map(({ at }) => at), points = lineOf(own).flatMap(({ way, at }, i, all) => {
    const from = all[i - 1]?.at, long = from ? metres(from, at) : 0
    return from && long > 0 ? Array.from({ length: Math.ceil(long / STEP_M) }, (_, k) => { const share = (k + 0.5) / Math.ceil(long / STEP_M); return { isInside: swappedWays.has(way), side: sideAt({ lat: from.lat + share * (at.lat - from.lat), lon: from.lon + share * (at.lon - from.lon) }, from, at, twin) } }) : []
  }).filter(({ side }) => side !== 0)
  const mostly = (list: typeof points) => { const right = list.filter(({ side }) => side > 0).length / list.length; return list.length === 0 ? null : right >= MOST ? 'right' : right <= 1 - MOST ? 'left' : null }
  const runs = points.reduce<{ side: number; length: number }[]>((all, { side }) => { const last = all.at(-1); if (last?.side === side) last.length++; else all.push({ side, length: 1 }); return all }, []).filter(({ length }) => length >= RUN)
  return { inside: mostly(points.filter(({ isInside }) => isInside)), outside: mostly(points.filter(({ isInside }) => !isInside)), crossings: runs.filter(({ side }, i) => i > 0 && runs[i - 1]?.side !== side).length }
}

/** 离这一点最近的对向轨道在右边是 1，在左边是 -1，分不清是 0 */
function sideAt(at: Place, from: Place, to: Place, twin: readonly Place[]): number {
  const k = Math.cos(at.lat * Math.PI / 180) * 111_320, flat = ({ lat, lon }: Place): [number, number] => [(lon - at.lon) * k, (lat - at.lat) * 111_320]
  const best = twin.slice(1).map((end, i): [number, number] => {
    const [ax, ay] = flat(twin[i] ?? end), [bx, by] = flat(end), long = (bx - ax) ** 2 + (by - ay) ** 2, share = long === 0 ? 0 : Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / long))
    return [ax + share * (bx - ax), ay + share * (by - ay)]
  }).sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0]
  if (!best || Math.hypot(...best) < NEAR_M || Math.hypot(...best) > FAR_M) return 0
  const [ux, uy] = flat(to), [vx, vy] = flat(from)
  return (ux - vx) * best[1] - (uy - vy) * best[0] < 0 ? 1 : -1
}
