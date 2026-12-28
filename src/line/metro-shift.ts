import type { WayId } from './metro-cabs.ts'
import type { RouteGeometry } from './shanghai-route.ts'
import { serviceOf, zonesOf } from './metro-traffic.ts'

// 一个班几点开哪一趟：折返、休息完，对上那个时段的行车间隔再走。没有车辆段资料，从终点站台接车，到终点站台交车。

/** 短班、半班、整班各几个来回；环线是几圈。4 个来回、趟间歇十来分钟出自宁波的报道（news.cnnb.com.cn 2015-05-02），别处照用是推定 */
export const SHIFT_ROUNDS = [1, 2, 4] as const
/** 第一次上班开哪条线。有人开的线里一个来回最短的就是它的支线，闵行开发区到莘庄，约 55 分，全程高架。资料里没有在东川路折返的车，不编 */
export const FIRST_SHIFT_LINE = '5'
const REST_S = 600
/** 查不到间隔时按几秒一趟。推定 */
const SOME_S = 300
/** 末班车没有查到、或通宵开的线，最晚几点发车。推定 */
const LATEST_S = 23 * 3600

/** 照平时的方式开一个班时，第 at 趟（从 0 数）改由玩家手动开。有司机值守的线只有第三趟；全自动的线玩家没有多少事，每次往回开都自己来。游戏约定 */
export const isByHandTrip = (way: WayId, at: number): boolean => (way === 'GoA2' ? at === 2 : (way === 'GoA3' || way === 'GoA4') && at % 2 === 1)

/** readyS 收拾好，下一趟几点开。isRest 是先歇一会儿 */
export function nextDepartS(route: RouteGeometry, readyS: number, isRest: boolean): number {
  const fromS = readyS + (isRest ? REST_S : 0), everyS = zonesOf(route, fromS).zones[0]?.headwayS || SOME_S
  return Math.ceil(Math.ceil(fromS / everyS) * everyS)
}
/** 开完第 done 趟以后歇不歇：一个来回歇一次，环线一圈歇一次 */
export const isRestAfter = (done: number, isLoop: boolean): boolean => isLoop || done % 2 === 0

export interface ShiftShape { readonly route: RouteGeometry; readonly back: RouteGeometry; readonly departS: number; /** 一趟从发车到终点 */ readonly tripS: number; readonly turnS: number; /** 一共几趟 */ readonly of: number }
/** 从头到尾要多久，秒。有一趟排在末班车以后就是 null，过了半夜的末班车写成 24 点以后 */
export function shiftS({ route, back, departS, tripS, turnS, of }: ShiftShape): number | null {
  let leavesS = departS
  for (let done = 0; ; done++) {
    const own = done % 2 === 0 ? route : back
    if (leavesS > (serviceOf(own)?.lastS ?? LATEST_S)) return null
    if (done + 1 === of) return leavesS + tripS - departS
    leavesS = nextDepartS(done % 2 === 0 ? back : route, leavesS + tripS + turnS, isRestAfter(done + 1, route.loop))
  }
}
