import config from '../../data/dwell/dwell.json'
import { timedDwells } from './added-lines.ts'
import { cityId, isShanghai } from './city-facts.ts'
import type { ShanghaiRoutes } from './shanghai-route.ts'

// 每站停多久。各城的数很少，放在一份 data/dwell/dwell.json 里，没有另写的城用 default。
// 秒数和依据都在那份文件里，这里只按“有几条线可换”分档。

export interface CityDwell {
  /** 普通站、两条线的换乘站、三条线以上的大站，从停稳到起步，秒 */
  readonly ordinaryS: number; readonly transferS: number; readonly hubS: number
  readonly level: 'public' | 'inferred'
  readonly hand?: 'second'
  readonly source: string
  readonly note: string
  /** 查得到逐站数的，车站编号 → 秒 */
  readonly stations?: Readonly<Record<string, number>>
  readonly stationsNote?: string
}
export interface DwellSource { readonly title: string; readonly publisher: string; readonly url: string; readonly date: string; readonly accessed: string; readonly scope: string }
interface DwellFile { readonly sources: Readonly<Record<string, DwellSource>>; readonly default: CityDwell; readonly cities: Readonly<Record<string, CityDwell>> }
const file: DwellFile = config as DwellFile // JSON 里的字符串推不出字面量类型，由 metro-dwell.test.ts 逐项核对

export const dwellOfCity = (city: string = cityId()): CityDwell => file.cities[city] ?? file.default
export function dwellSourceOf({ source }: CityDwell): DwellSource {
  const own = file.sources[source]
  if (!own) throw new Error(`没有来源 ${source}`)
  return own
}

/** 参考时分要不要在短区间少留余量，见 TripSetup。只有上海逐段核过，别的城照旧 */
export const easesHere = (): { readonly eased?: true } => (isShanghai() ? { eased: true } : {})

/** 依次停的几站各停多久。能坐到几条线照换乘资料数，连自己在内；要出站走过去的不算，那样换车的人不会挤在这个站台上。查得到各站时刻的线照时刻排 */
export function dwellsOf(routes: Pick<ShanghaiRoutes, 'transfersAt'>, stations: readonly string[], city?: string): number[] {
  const { ordinaryS, transferS, hubS, stations: own } = dwellOfCity(city), timed = timedDwells(stations)
  if (timed) return [...timed]
  return stations.map((station) => { const lines = new Set(routes.transfersAt(station).filter(({ walk }) => walk !== 'outside').map(({ line }) => line)).size; return own?.[station] ?? (lines >= 3 ? hubS : lines === 2 ? transferS : ordinaryS) })
}
