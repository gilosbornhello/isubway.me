// 一头是单向环：车到环口的站，接着往前绕一圈，再停一次这座站才开回去，地图画成一条关系。
// 登记过的从第二次停的那个停靠点截，环上的站先不收。环的轨道去掉，留下的一个点也不动。
import type { CityTrim, CityTrimLoop } from '../src/line/city-pack.ts'
import { walk } from './city-trims.ts'
import type { RawElement } from './shanghai-source.ts'

export interface LoopWorld {
  /** 照 corrections 改过的站名 */ readonly nameOf: (node: number) => string | undefined
  /** 跑这条关系的车多长 */ readonly trainM: (relation: number) => number
  /** 这条关系所在的线路，在 missing 里写的话 */ readonly missingOf: (relation: number) => string
}
const EARTH_M_PER_DEG = 111_320

/** raw 就地改：回程那条关系去掉环上的站和轨道，首站外面留够停一列车的轨道 */
export function leaveLoops(raw: RawElement[], trims: readonly CityTrim[], { nameOf, trainM, missingOf }: LoopWorld): void {
  const find = (type: string, id: number) => raw.find((own) => own.type === type && own.id === id)
  const refsOf = ({ members = [] }: RawElement, kind: string): number[] => members.filter(({ type }) => type === kind).map(({ ref }) => ref)
  const namesOf = (own: RawElement): string[] => refsOf(own, 'node').map((node) => nameOf(node) ?? String(node))
  for (const { relation, loop, arrive, depart, stations } of trims.filter((own): own is CityTrimLoop => 'loop' in own)) {
    const fail = (why: string): never => { throw new Error(`关系 ${relation} 在 ${loop} 截掉单向环：${why}`) }
    const own = find('relation', relation) ?? fail('没有这条关系'), stops = refsOf(own, 'node'), names = namesOf(own), at = names.lastIndexOf(loop)
    if (names[0] !== loop || names.filter((name) => name === loop).length !== 2) fail('要从这一站开出，绕一圈再停一次。地图改了就删掉这条')
    if (at === names.length - 1) fail('整条都是环，不是一头的环')
    if (names.slice(1, at).join() !== stations.join()) fail(`环上依次是 ${names.slice(1, at).join('、')}，登记的是 ${stations.join('、')}`)
    if (stops[0] !== arrive) fail(`头一次停在 ${stops[0]}，登记的是 ${arrive}`)
    if (stops[at] !== depart) fail(`绕完停在 ${stops[at]}，登记的是 ${depart}`)
    if (!missingOf(relation).includes(stations.join('、'))) fail('环上各站没有照次序写进这条线的 missing')
    // 往环口开的那条要正好到头一次停的站台为止，两个方向都在真的停车点
    const back = names.slice(at).reverse().join()
    if (!raw.some((other) => other.type === 'relation' && other.id !== relation && namesOf(other).join() === back && refsOf(other, 'node').at(-1) === arrive)) fail('没有正好开到头一次停的站台为止的对向')
    const paths = walk(refsOf(own, 'way'), (way) => find('way', way)?.nodes ?? []) ?? fail('轨道接不起来，先改好再截')
    const on = paths.flatMap(({ nodes }, i) => (nodes.includes(depart) ? [i] : [])), [first = -1] = on
    if (first < 0) fail(`停靠点 ${depart} 不在轨道上`)
    if (on.length > 2 || (on.length === 2 && (on[1] !== first + 1 || paths[first]?.nodes.at(-1) !== depart))) fail(`轨道不止一次经过停靠点 ${depart}`)
    const placeOf = (way: number, node: number) => { const { nodes = [], geometry = [] } = find('way', way) ?? {}; return geometry[nodes.indexOf(node)] ?? fail(`轨道 ${way} 缺点 ${node}`) }
    const lengthM = (way: number, nodes: readonly number[]): number => nodes.slice(1).reduce((sum, node, i) => { const a = placeOf(way, nodes[i] ?? node), b = placeOf(way, node); return sum + Math.hypot(b.lat - a.lat, (b.lon - a.lon) * Math.cos(a.lat * Math.PI / 180)) * EARTH_M_PER_DEG }, 0)
    let from = first, roomM = lengthM(paths[first]?.way ?? 0, (paths[first]?.nodes ?? []).slice(0, (paths[first]?.nodes.indexOf(depart) ?? 0) + 1))
    const needM = trainM(relation)
    while (roomM < needM && from > 0) { from -= 1; const { way = 0, nodes = [] } = paths[from] ?? {}; roomM += lengthM(way, nodes) }
    if (roomM < needM) fail(`停靠点后面只有 ${roomM.toFixed(0)} m，停不下 ${needM.toFixed(0)} m 的车`)
    own.members = [...stops.slice(at).map((ref) => ({ type: 'node', ref, role: 'stop' })), ...paths.slice(from).map(({ way }) => ({ type: 'way', ref: way, role: '' }))]
  }
}
