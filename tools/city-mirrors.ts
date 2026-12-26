// 地图把一个方向的关系画断了，另一个方向是完整的。登记过的照对向那条反着走，两个方向画在同一条轨道上。
import type { CityMirror } from '../src/line/city-pack.ts'
import { BESIDE_M, offTrackM } from './city-stops.ts'
import type { SwapWorld } from './city-swaps.ts'
import { chainWays } from './city-ways.ts'

type Member = { readonly type: string; readonly ref: number; readonly role: string }
const waysOf = (own: readonly Member[]): number[] => own.filter(({ type }) => type === 'way').map(({ ref }) => ref)

/** 换完返回新的成员表，原来的不动。停靠点还用自己的，离照走的轨道太远、登记过的才用对向那一站的 */
export function mirrorTracks(members: ReadonlyMap<number, readonly Member[]>, mirrors: readonly CityMirror[], { nameOf, nodesOf, placeOf }: Omit<SwapWorld, 'tagsOf'>): Map<number, readonly Member[]> {
  const mirrored = new Map(members), copied = new Set(mirrors.map(({ relation }) => relation))
  const endsOf = (way: number): [number, number] => { const nodes = nodesOf(way), [from = Number.NaN, to = Number.NaN] = [nodes[0], nodes.at(-1)]; return [from, to] }
  const isJoined = (ways: readonly number[]): boolean => ways.length > 0 && ways.slice(1).every((way, i) => endsOf(ways[i] ?? way).some((end) => endsOf(way).includes(end)))
  /** 换个次序就接得上的，是列错次序，不是画断 */
  const isSortable = (ways: readonly number[]): boolean => { try { chainWays(ways, endsOf, '', () => true); return true } catch { return false } }
  for (const { relation, of, stopsFrom = [] } of mirrors) {
    const fail = (why: string): never => { throw new Error(`关系 ${relation} 照 ${of} 反着走：${why}`) }
    const own = members.get(relation) ?? fail(`没有关系 ${relation}`), other = members.get(of) ?? fail(`没有关系 ${of}`)
    if (copied.has(of)) fail('对向那条自己也是照别的走的')
    if (isJoined(waysOf(own))) fail('这个方向的轨道已经接得上，应删掉这条')
    if (isSortable(waysOf(own))) fail('只是次序列错，应改写 ways:order')
    if (!isJoined(waysOf(other))) fail('对向那条也接不起来')
    const names = (list: readonly Member[]): string[] => list.filter(({ type }) => type === 'node').map(({ ref }) => nameOf(ref) ?? String(ref))
    if (names(own).join() !== names(other).reverse().join()) fail('两个方向的站名不是正好倒序')
    const paths = waysOf(other).map((way) => nodesOf(way).map(placeOf)), awayM = (node: number): number => offTrackM(placeOf(node), paths), stops = own.filter(({ type }) => type === 'node')
    for (const name of stopsFrom) {
      const stop = stops.find(({ ref }) => nameOf(ref) === name) ?? fail(`没有 ${name} 这一站`)
      if (awayM(stop.ref) <= BESIDE_M) fail(`${name} 自己的停靠点离轨道只有 ${awayM(stop.ref).toFixed(0)} m，不用对向的`)
    }
    const stopAt = (stop: Member): Member => ({ ...stop, ref: stopsFrom.includes(nameOf(stop.ref) ?? '') ? other.find(({ type, ref }) => type === 'node' && nameOf(ref) === nameOf(stop.ref))?.ref ?? stop.ref : stop.ref })
    mirrored.set(relation, [...stops.map(stopAt), ...other.filter(({ type }) => type === 'way').reverse()])
  }
  return mirrored
}
