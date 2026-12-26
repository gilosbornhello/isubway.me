import config from '../../data/shanghai/metro-rides.json'
import { perCity } from './city-facts.ts'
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
  readonly sights: readonly RideSight[]
}

// JSON 里的字符串推不出字面量类型。内容由 rideProblems 逐项核对
interface RawConfig { readonly rides: readonly (Omit<Ride, 'line' | 'service'> & { readonly service?: ServiceId })[] }
/** 这座城的全部短程，次序就是首页的次序 */
export const rides = perCity('metro-rides', config, (raw): readonly Ride[] => (raw as RawConfig).rides.map(({ service, ...ride }) => ({ ...ride, line: ride.id, service: service ?? null })))

/** 只认登记过的编号，一个字都不能差；别的一律 null */
export const rideOf = (id: string | null): Ride | null => rides().find((ride) => ride.id === id) ?? null
