// 地图把对面轨道上的停靠点误连进这条轨道，线在那里折回去一截。由人写明去掉哪个点，核对过才去；停车位置改到地图画的站台中心。
import type { CityStray } from '../src/line/city-pack.ts'
import type { RawElement } from './shanghai-source.ts'
import { metres, pathBetween, type Place } from './city-stops.ts'

/** 折角超过这个数算画错，和线网那边的关卡一样 */
export const FOLD_DEG = 60
/** 去掉以后，和对向同一段最多差这么多 */
export const TWIN_GAP = 0.01
/** 新停靠点在地图上没有编号，从这里起自己编 */
export const STRAY_NODE = 910_000_000_000

/** platformOf 给出地图上那座站台的轮廓。raw 就地改，返回每个新停靠点离站台中心多少米 */
export function dropStrays(raw: RawElement[], strays: readonly CityStray[], platformOf: (way: number) => readonly Place[]): Map<number, number> {
  const awayOf = new Map<number, number>()
  strays.forEach((stray, i) => {
    const fail = (why: string): never => { throw new Error(`轨道 ${stray.way} 误连的 ${stray.node} ${stray.name}：${why}`) }
    const find = (type: string, id: number) => raw.find((own) => own.type === type && own.id === id), nameOf = (id: number) => find('node', id)?.tags?.['name']
    const way = find('way', stray.way) ?? fail('没有这条轨道'), at = way.nodes?.indexOf(stray.node) ?? -1
    if (at < 0) fail('轨道上已经没有这个点，应删掉这条')
    if (nameOf(stray.node) !== stray.name) fail(`地图上叫 ${nameOf(stray.node) ?? '没有名称'}`)
    const relation = find('relation', stray.relation) ?? fail(`没有关系 ${stray.relation}`), waysOf = (own: RawElement) => (own.members ?? []).filter(({ type }) => type === 'way').flatMap(({ ref }) => find('way', ref) ?? []), stopsOf = (own: RawElement) => (own.members ?? []).filter(({ type }) => type === 'node').map(({ ref }) => ref)
    if (!waysOf(relation).includes(way)) fail(`关系 ${stray.relation} 不走这条轨道`)
    const stops = stopsOf(relation), here = stops.indexOf(stray.node), prev = stops[here - 1], next = stops[here + 1]
    if (here < 0 || prev === undefined || next === undefined) return fail('不是这条关系中间的停靠点')
    const twin = raw.find((own) => own.type === 'relation' && own.id !== stray.relation && own.tags?.['ref'] === relation.tags?.['ref'] && waysOf(own).some((other) => other !== way && other.nodes?.includes(stray.node))) ?? fail('这个点不在对向的轨道上')
    const foldOf = () => Math.max(...[at - 2, at - 1, at, at + 1, at + 2].map((own) => turnAt(way.geometry ?? [], own)))
    const before = foldOf()
    if (before <= FOLD_DEG) fail(`折角只有 ${before.toFixed(0)}°，应删掉这条`)
    way.nodes?.splice(at, 1); way.geometry?.splice(at, 1)
    const after = foldOf()
    if (after > FOLD_DEG) fail(`去掉以后折角还有 ${after.toFixed(0)}°`)
    // 对向的前后两站按站名找，里程应当差不多
    const twinStop = (id: number) => stopsOf(twin).find((own) => nameOf(own) === nameOf(id)) ?? fail(`对向不停 ${nameOf(id) ?? id}`)
    const ownM = pathBetween(waysOf(relation), prev, next)?.lengthM ?? fail('去掉以后轨道断了'), twinM = pathBetween(waysOf(twin), twinStop(next), twinStop(prev))?.lengthM ?? fail('对向轨道不连着')
    if (Math.abs(ownM / twinM - 1) > TWIN_GAP) fail(`去掉以后 ${ownM.toFixed(0)} m，对向 ${twinM.toFixed(0)} m，相差超过 1%`)
    const ring = platformOf(stray.platform), spot = nearest(way.geometry ?? [], centreOf(ring.length > 0 ? ring : fail(`没有站台 ${stray.platform}`))) ?? fail('轨道不到两个点'), id = STRAY_NODE + i + 1
    way.nodes?.splice(spot.index + 1, 0, id); way.geometry?.splice(spot.index + 1, 0, spot.place)
    raw.push({ type: 'node', id, ...spot.place, tags: { ...find('node', stray.node)?.tags } })
    relation.members = (relation.members ?? []).map((own) => (own.type === 'node' && own.ref === stray.node ? { ...own, ref: id } : own))
    awayOf.set(id, spot.awayM)
  })
  return awayOf
}

/** 折线在第几个点拐了多少度 */
export function turnAt(line: readonly Place[], i: number): number {
  const [a, b, c] = [line[i - 1], line[i], line[i + 1]]
  if (!a || !b || !c) return 0
  const flat = (from: Place, to: Place): [number, number] => [(to.lon - from.lon) * Math.cos(b.lat * Math.PI / 180), to.lat - from.lat], [ax, ay] = flat(a, b), [bx, by] = flat(b, c)
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180 / Math.PI
}
/** 站台轮廓的中间：东西、南北各取最远两点的正中，不受哪边点多影响 */
function centreOf(ring: readonly Place[]): Place {
  const mid = (all: readonly number[]) => (Math.min(...all) + Math.max(...all)) / 2
  return { lat: mid(ring.map(({ lat }) => lat)), lon: mid(ring.map(({ lon }) => lon)) }
}
/** 折线上离这个点最近的地方 */
function nearest(line: readonly Place[], at: Place): { index: number; place: Place; awayM: number } | undefined {
  const k = Math.cos(at.lat * Math.PI / 180)
  return line.slice(1).map((to, index) => {
    const from = line[index] ?? to, [dx, dy] = [(to.lon - from.lon) * k, to.lat - from.lat], long = dx * dx + dy * dy
    const share = long === 0 ? 0 : Math.min(1, Math.max(0, ((at.lon - from.lon) * k * dx + (at.lat - from.lat) * dy) / long)), place = { lat: from.lat + share * (to.lat - from.lat), lon: from.lon + share * (to.lon - from.lon) }
    return { index, place, awayM: metres(at, place) }
  }).sort((a, b) => a.awayM - b.awayM)[0]
}
