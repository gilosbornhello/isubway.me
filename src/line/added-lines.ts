import { addFacts, type AddedFacts } from './city-facts.ts'
import type { RoundPack } from './round-tracks.ts'
import type { MetroNetwork, StationTrack } from './shanghai-schema.ts'
import type { TrackRise } from './track-rise.ts'

// 磁浮在线网包里单列，市域机场线线网包里没有，都不算在 19 条里。有了自己的资料才能开：各份资料并进来，线也并进能开的线。
// 线网包一个字不改，哈希不变，旧的存档、录像和曲线照样认。

interface Fact<T> { readonly value: T }
export interface AddedLine {
  readonly schema: 'itrain.shanghai-maglev/1' | 'itrain.shanghai-airport/1'
  readonly line: string
  readonly files: AddedFacts
  /** 线网包里没有的线自己带轨道。交路和下面各样里的轨道下标都从自己的第一股数起，并进来时往后挪 */
  readonly own?: Pick<MetroNetwork, 'lines' | 'stations' | 'routes' | 'tracks' | 'nameGroups' | 'sources'>
  /** 上面那些轨道圆顺以后的线，和画多高要用的几样 */
  readonly round?: Pick<RoundPack, 'tracks' | 'tails'>
  readonly rise?: Partial<Omit<TrackRise, 'schema' | 'network'>>
  /** 盾构是一个大洞走两股的一段，各交路自己的里程，和洞的内半径。露天的部分也写在里面，不起作用。wireM 是接触线离轨面，singleM 是别处一股一洞的内半径，照地铁画的线不写 */
  readonly bore?: Readonly<Record<string, { readonly fromM: number; readonly toM: number; readonly radiusM: number; readonly wireM?: number; readonly singleM?: number }>>
  /** 车头在各交路这一段里程时，旁边国铁站台的雨棚挡着侧后方，跟车的镜头改到正后方 */
  readonly hoods?: Readonly<Record<string, { readonly fromM: number; readonly toM: number }>>
  /** 查得到各站时刻的，各交路依次每站停多久，秒。按公开的发车时刻减去区间时分，见 tools/airport.ts */
  readonly dwells?: Readonly<Record<string, readonly number[]>>
  /** 没有车走的股道：进维修基地的一股 */
  readonly stationTracks?: readonly StationTrack[]
  /** 导轨梁的尺寸和道岔在哪里，画的时候才用。道岔照各交路自己的里程写，格式见 exterior-path.ts 的 BeamSwitch */
  readonly beam?: Readonly<Record<string, Fact<number>>>
  readonly switches?: Readonly<Record<string, readonly { readonly fromM: number; readonly toM: number; readonly reachM: number; readonly isBack?: true; readonly isMate?: true }[]>>
}
let opened: AddedLine | null = null
/** 加开着的磁浮，没有就是 null。走轮轨的加开线不算：梁、供电和车体的画法都照它认 */
export const addedLine = (): AddedLine | null => opened
/** 自己带轨道的那条线，和它的轨道接在第几股后面 */
let laid: { readonly fromTrack: number; readonly added: AddedLine } | null = null
export const laidLine = (): typeof laid => laid
/** 只给工具用：换城以前放掉加开的线 */
export function closeLines(): void { opened = laid = null }
export const hoodOf = (route: string): NonNullable<AddedLine['hoods']>[string] | undefined => laid?.added.hoods?.[route]
export const wideBoreOf = (route: string): NonNullable<AddedLine['bore']>[string] | undefined => laid?.added.bore?.[route]
/** 自己带轨道的线，站台从停车点往后、往前各多长：照公开的站台长画，比车长。别的线没有这个数，照车长画 */
export const laidPlatform = (line: string): readonly [behindM: number, aheadM: number] | undefined => (laid?.added.line === line ? laid.added.rise?.platforms?.[line] : undefined)

/** 照公开时刻排的线，依次停的几站各停多久。方向照先后认，只有一站认不出，不给 */
export function timedDwells(stations: readonly string[]): readonly number[] | null {
  const { own, dwells } = laid?.added ?? {}, [first, second] = stations
  for (const { id, stops } of own?.routes ?? []) {
    const at = (station: string | undefined): number => stops.findIndex((stop) => stop.station === station), table = dwells?.[id]
    if (table && at(first) >= 0 && at(second) > at(first)) return stations.map((station) => table[at(station)] ?? 0)
  }
  return null
}

/** 返回加开以后的线网。加在最后，原来各条线的次序不变 */
export function openLine(network: MetroNetwork, added: AddedLine): MetroNetwork {
  const { line, files, own, stationTracks } = added
  if (own) {
    const fromTrack = network.tracks.length, names = new Set(own.nameGroups.map(({ name }) => name))
    laid = { fromTrack, added }
    addFacts(line, files)
    return {
      ...network, lines: [...network.lines, ...own.lines], stations: [...network.stations, ...own.stations], tracks: [...network.tracks, ...own.tracks],
      routes: [...network.routes, ...own.routes.map((route) => ({ ...route, tracks: route.tracks.map((track) => track + fromTrack) }))],
      // 同名的一组换成带上新站的
      nameGroups: [...network.nameGroups.filter(({ name }) => !names.has(name)), ...own.nameGroups], sources: { ...network.sources, ...own.sources },
    }
  }
  const listed = network.separateLines.find(({ id }) => id === line)
  if (!listed) throw new Error(`线网里没有单列的 ${line}`)
  addFacts(line, files)
  opened = added
  return { ...network, lines: [...network.lines, listed], separateLines: network.separateLines.filter(({ id }) => id !== line), ...(stationTracks && { stationTracks: [...network.stationTracks ?? [], ...stationTracks] }) }
}

/** 每行头一个数是轨道下标的几样，并进来要往后挪；另两样是折线，原样接上 */
const BY_TRACK = ['roads', 'waters', 'cuts', 'topped', 'lids', 'gates', 'spans', 'levels', 'held'] as const, PLAIN = ['overs', 'yards'] as const
/** 画多高的资料也接上加开线的那几行。哪一样都接，漏挪一样就会记到别的线的轨道上 */
export function withAdded(base: TrackRise): TrackRise {
  const rise = laid?.added.rise
  if (!laid || !rise) return base
  const { fromTrack } = laid, more: Record<string, readonly unknown[]> = {}
  for (const key of BY_TRACK) if (rise[key]) more[key] = [...base[key] ?? [], ...rise[key].map(([track, ...rest]) => [track + fromTrack, ...rest])]
  for (const key of PLAIN) if (rise[key]) more[key] = [...base[key] ?? [], ...rise[key]]
  return { ...base, ...more, platforms: { ...base.platforms, ...rise.platforms }, grades: { ...base.grades, ...rise.grades } }
}
