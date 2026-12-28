import config from '../../data/shanghai/metro-rides.json'
import { cityCount, isShanghai, perCity } from './city-facts.ts'
import type { ServiceId } from './metro-fleet.ts'

// 首页上 19 条线各一趟的示范短程。首页要在读线网包之前就显示站名，所以这里只带这份小配置；
// 它和线网、车辆、开门资料对不对得上，由 metro-rides-check.ts 核对。

export const RIDES_CONFIG: unknown = config

/** 标题里说到的特色，每一种都能从资料核对，见 metro-rides.test.ts */
export type RideSight =
  | 'elevated' | 'underground' | 'descend' | 'climb' | 'underRiver' | 'overRiver' | 'sharedTrack' | 'branch' | 'hub'
  | 'origin' | 'terminus' | 'sameLevel' | 'fanRoof' | 'driverless' | 'express'

export interface Ride {
  /** 线路编号，也是地址 ?ride= 后面写的 */
  readonly id: string
  readonly line: string
  readonly name: string
  readonly colour: string
  readonly route: string
  /** 只有几种开法可选的线才有 */
  readonly service: ServiceId | null
  readonly from: string
  readonly to: string
  /** 依次停的站，中文站名，含起讫 */
  readonly stations: readonly string[]
  /** 开过去不停的站 */
  readonly passes: readonly string[]
  readonly km: number
  readonly title: string
  /** 开得久的才有：照提示开大约几分钟，首页写出来 */
  readonly minutes: number | null
  readonly sights: readonly RideSight[]
}

// JSON 里的字符串推不出字面量类型。内容由 rideProblems 逐项核对
type RawRide = Omit<Ride, 'line' | 'service' | 'minutes'> & { readonly service?: ServiceId; readonly line?: string; readonly minutes?: number }
interface RawConfig { readonly rides: readonly RawRide[]; readonly options?: readonly RawRide[] }
const listOf = (raws: readonly RawRide[] = []): readonly Ride[] => raws.map(({ service, line, minutes, ...ride }) => ({ ...ride, line: line ?? ride.id, service: service ?? null, minutes: minutes ?? null }))
/** 这座城的全部短程，次序就是首页的次序 */
export const rides = perCity('metro-rides', config, (raw) => listOf((raw as RawConfig).rides))
/** 首页另外列出的可选段，开得比短程久。没有的城是空表 */
export const optionalRides = perCity('metro-rides', config, (raw) => listOf((raw as RawConfig).options))

/** 能开的每条线各一趟：上海在 19 条后面接着磁浮、市域机场线。首页、练习、手册、车站介绍都照这个次序 */
export const lineRides = (): readonly Ride[] => [...rides(), ...optionalRides().filter(({ id, line }) => id === line)]

/** “21 条线”这样的一截：能开的都算上 */
export const lineCount = (): string => (isShanghai() ? `${lineRides().length} 条线` : cityCount())

/** 只认登记过的编号，一个字都不能差；别的一律 null */
export const rideOf = (id: string | null): Ride | null => [...rides(), ...optionalRides()].find((ride) => ride.id === id) ?? null
