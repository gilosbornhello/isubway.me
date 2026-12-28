import shanghaiConfig from '../../data/shanghai/metro-transfers.json'
import type { CitySplit } from './city-pack.ts'
import { cityHas, isFormat, perCity } from './city-facts.ts'
import type { Interchange } from './shanghai-route.ts'
import { createShanghaiRoutes } from './shanghai-route.ts'
import type { MetroStation, ShanghaiNetwork } from './shanghai-schema.ts'

// 站名不同、公开资料写明能换的站，和站名相同、要出站才能换的站。其余同名的仍在线网的 nameGroups 里。
// 单独放一份，是因为线网的哈希管着旧的回放，补一处换乘不该让回放作废。
// 上海这份是人写的；别的城由 tools/city-build.ts 照 pack.json 的 interchanges 生成。

export interface TransferSource { readonly title: string; readonly publisher: string; readonly url: string; readonly date: string; readonly accessed: string; readonly scope: string; readonly level: 'public' | 'inferred' }
export interface InterchangeRow extends Interchange {
  /** 各站中心最远隔多少米，照线网的停车位置量 */
  readonly spreadM: number
  readonly level: 'public' | 'inferred'; readonly source: string; readonly page?: string; readonly note: string
  /** 资料只说这两座站之间能换，没说和它们同名的别线也能。不用带全 */
  readonly isPair?: true
}
/** 怎么换，几份资料说法不一。只写进车站介绍，不改能不能换；by 是哪一种资料 */
export interface TransferDispute { readonly stations: readonly string[]; readonly claims: readonly { readonly by: string; readonly source: string; readonly note: string }[] }
export interface TransferFile { readonly schema: string; readonly note: string; readonly sources: Readonly<Record<string, TransferSource>>; /** 同名、挨得近，但几条线之间要出站的站。只有上海写在这里，读线网时才拆；别的城写在 pack.json，生成线网时就拆好了 */ readonly splits?: readonly CitySplit[]; readonly disputes?: readonly TransferDispute[]; readonly interchanges: readonly InterchangeRow[] }

const file = perCity('metro-transfers', shanghaiConfig, (raw) => {
  const own = raw as TransferFile // 下一行认格式，内容由 data:check 核对
  if (!isFormat(own.schema, 'transfers')) throw new Error(`换乘资料的格式不对：${String(own.schema)}`)
  return own
})
/** 现在这座城站名不同的换乘。没有这份资料的城是空的 */
export const interchangesNow = (): readonly InterchangeRow[] => (cityHas('metro-transfers') ? file().interchanges : [])
export const transferSourceOf = (key: string): TransferSource | null => (cityHas('metro-transfers') ? file().sources[key] ?? null : null)

/** 现在这座城读线网时要拆开的同名站 */
export const splitsNow = (): readonly CitySplit[] => (cityHas('metro-transfers') ? file().splits ?? [] : [])

/** 现在这座城换乘说法不一的站 */
export const disputesNow = (): readonly TransferDispute[] => (cityHas('metro-transfers') ? file().disputes ?? [] : [])

/** 不用出站的换乘，再远也在一个街区里 */
const INSIDE_M = 700
/** 出站要走半小时的，伦敦有一对。再远多半是写错了站 */
const OUTSIDE_M = 2500
type Net = Pick<ShanghaiNetwork, 'routes' | 'stations' | 'tracks' | 'nameGroups'>

/** 一组站里最远的两座隔多远 */
export function spreadOf(network: Net): (stations: readonly string[]) => number {
  const { routes: own, stations: all, tracks, nameGroups } = network
  // 相距多远照公开资料量，用地图上的原线，不带 hash 就是；画面上圆顺以后会差几十厘米
  const routes = createShanghaiRoutes({ routes: own, stations: all, tracks, nameGroups }), known = new Map<string, { readonly x: number; readonly z: number }>()
  const centreOf = (station: string) => {
    const old = known.get(station)
    if (old) return old
    const at = network.routes.flatMap(({ id, stops }) => stops.flatMap((stop) => (stop.station === station ? [routes.route(id).poseAt(stop.m)] : [])))
    if (at.length === 0) throw new Error(`没有车停 ${station}`)
    const made = { x: at.reduce((sum, { x }) => sum + x, 0) / at.length, z: at.reduce((sum, { z }) => sum + z, 0) / at.length }
    known.set(station, made)
    return made
  }
  return (stations) => { const all = stations.map(centreOf); return Math.round(Math.max(...all.flatMap((a) => all.map((b) => Math.hypot(a.x - b.x, a.z - b.z)))) * 10) / 10 }
}
/** 同名连通的站，连自己 */
export const alikeOf = ({ nameGroups }: Pick<Net, 'nameGroups'>, station: string): readonly string[] => nameGroups.find(({ near, stations }) => near && stations.includes(station))?.stations ?? [station]

/** 登记的线和停这个站名的线要正好对上，多一条少一条都报错，免得地图添了线以后悄悄漏掉 */
export function splitStation(name: string, own: readonly MetroStation[], splits: readonly CitySplit[]): (readonly [string, readonly MetroStation[]])[] {
  const [split] = splits
  if (!split) return [[name, own]]
  const lines = [...new Set(own.map(({ line }) => line))].sort(), said = split.groups.flat().sort()
  if (splits.length > 1 || split.groups.length < 2 || lines.join() !== said.join()) throw new Error(`${name} 拆开写的是 ${said.join('、')}，停这个站名的是 ${lines.join('、')}`)
  return split.groups.map((group) => [name, own.filter(({ line }) => group.includes(line))] as const)
}
/** 照登记把同名站拆开。线网文件和它的哈希都不动，旧的回放照样能放 */
export function splitGroups<T extends Net>(network: T, splits: readonly CitySplit[]): T {
  const gone = splits.find(({ name }) => !network.nameGroups.some((group) => group.near && group.name === name))
  if (gone) throw new Error(`${gone.name} 不是几条线共用的站，不用拆`)
  if (splits.length === 0) return network
  const measure = spreadOf(network), stations = new Map(network.stations.map((station) => [station.id, station]))
  const nameGroups = network.nameGroups.flatMap((group) => {
    const own = splits.filter(({ name }) => group.near && name === group.name)
    if (own.length === 0) return [group]
    return splitStation(group.name, group.stations.flatMap((id) => stations.get(id) ?? []), own).filter(([, part]) => part.length > 1).map(([, part]) => { const ids = part.map(({ id }) => id); return { ...group, stations: ids, spreadM: measure(ids) } })
  })
  return { ...network, nameGroups }
}

/** 逐条核对，合格的是空的。线网要先照 splits 拆好 */
export function transferProblems({ sources, interchanges, splits = [], disputes = [] }: Pick<TransferFile, 'sources' | 'interchanges' | 'splits' | 'disputes'>, network: Net): string[] {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), measure = spreadOf(network), seen = new Set<string>()
  // 拆开了又没写怎么换，玩家就看不到能换，所以每座都要有一条出站的
  const lone = splits.flatMap(({ name, source, note }) => {
    const own = network.stations.filter((station) => station.name.zh === name).map(({ id }) => id).sort().join()
    return [
      ...(sources[source] ? [] : [`拆开的 ${name} 没有来源 ${source}`]), ...(note.trim() === '' ? [`拆开的 ${name} 没有写缘由`] : []),
      ...(interchanges.some(({ stations, walk }) => walk === 'outside' && [...stations].sort().join() === own) ? [] : [`拆开的 ${name} 没有写怎么出站换乘`]),
    ]
  })
  const torn = disputes.flatMap(({ stations, claims }) => {
    const [first = ''] = stations, said = `换乘说法不一的 ${names.get(first) ?? first}`
    return [
      ...(stations.length > 1 && stations.every((id) => names.has(id)) && [...stations].sort().join() === [...alikeOf(network, first)].sort().join() ? [] : [`${said}：要正好是同名连通的那几座站`]),
      ...(new Set(claims.map(({ by }) => by)).size === claims.length && claims.length > 1 ? [] : [`${said}：至少写两种，各写明是哪种资料`]),
      ...claims.flatMap(({ by, source, note }) => (sources[source] && by.trim() !== '' && note.trim() !== '' ? [] : [`${said}：${by} 没有来源 ${source}，或没有写怎么说`])),
    ]
  })
  return [...lone, ...torn, ...interchanges.flatMap(({ stations, walk, spreadM, level, source, note, isPair }) => {
    const said = `换乘 ${stations.map((id) => names.get(id) ?? id).filter((name, i, all) => all.indexOf(name) === i).join('、')}`, lost = stations.filter((id) => !names.has(id)), key = [...stations].sort().join()
    if (lost.length > 0) return [`${said}：没有车站 ${lost.join('、')}`]
    const problems: string[] = [], real = measure(stations), most = walk === 'outside' ? OUTSIDE_M : INSIDE_M
    if (new Set(stations.map((id) => alikeOf(network, id).join())).size < 2) problems.push('本来就是同一座站，不用另写')
    if (isPair ? stations.length !== 2 : stations.some((id) => alikeOf(network, id).some((own) => !stations.includes(own)))) problems.push('同名连通的线没有带全')
    if (new Set(stations).size !== stations.length || seen.has(key)) problems.push('写重了')
    if (walk !== 'inside' && walk !== 'outside' && walk !== null) problems.push('walk 只能写 inside、outside 或 null')
    if (Math.abs(real - spreadM) > 0.05) problems.push(`相距写 ${spreadM} m，量得 ${real} m`)
    if (real > most) problems.push(`相距 ${Math.round(real)} m，超过 ${most} m`)
    if (note.trim() === '') problems.push('没有写怎么换')
    if (sources[source]?.level !== level) problems.push(`没有来源 ${source}，或等级和来源对不上`)
    seen.add(key)
    return problems.map((problem) => `${said}：${problem}`)
  })]
}
