import type { RouteGeometry, ShanghaiRoutes, StopDistance, StopRef } from '../line/shanghai-route.ts'

// 全网漫游的那列车：沿真实路径从一站走到下一站，终点折返，环线一直绕。
// 只是游览：速度、加减速和停站时间都是给画面用的，不是任何线路的规则，也不进成绩。

export const ROAM_KMH = 72
export const DWELL_S = 4
export const RATES = [1, 4, 16] as const
export type Rate = (typeof RATES)[number]
const SPEED_MS = ROAM_KMH / 3.6
const ACCEL_MS2 = 1.1
/** 最后一点路不再减速，否则永远到不了 */
const CREEP_MS = 0.4
const STEP_S = 0.05
const AT_STOP_M = 0.5

export interface AtlasRide {
  readonly route: RouteGeometry
  /** 环线不归零，朝向才连续 */
  readonly m: number
  readonly speedMs: number
  readonly isPlaying: boolean
  readonly rate: Rate
  /** 正停着的站 */
  readonly at: StopRef | null
  /** 开放线路到了末站为 null */
  readonly next: StopDistance | null
  /** 沿这个方向走了多少，0 至 1 */
  readonly progress: number
  play(isPlaying: boolean): void
  setRate(rate: Rate): void
  goTo(station: string): void
  /** 跳到前一站或后一站。没有了返回 false */
  hop(direction: 1 | -1): boolean
  /** 换一条交路。不给站就留在原处附近 */
  choose(route: string, station?: string): void
  reverse(): void
  /** seconds 是真实时间，倍速在里面乘 */
  advance(seconds: number): void
}

export function createRide(routes: ShanghaiRoutes, firstRoute: string): AtlasRide {
  let route = routes.route(firstRoute), at: StopRef | null = route.info.stops[0] ? route.stop(route.info.stops[0].station) : null
  let m = at?.m ?? 0, speedMs = 0, waitedS = 0, isPlaying = false, rate: Rate = 1

  function standAt(stop: StopRef, atM = stop.m): void {
    at = stop
    m = atM
    speedMs = waitedS = 0
  }
  /** 环线上同一站，取离现在最近的那一圈 */
  const nearLap = (stopM: number) => (route.loop ? stopM + Math.round((m - stopM) / route.lengthM) * route.lengthM : stopM)

  function choose(id: string, station?: string): void {
    const from = route.poseAt(m), wanted = station ?? at?.station
    route = routes.route(id)
    const same = route.info.stops.some((stop) => stop.station === wanted) && wanted !== undefined ? route.stop(wanted) : null
    m = 0
    standAt(same ?? route.stop(route.nearestStop(route.project(from.x, from.z).m).station))
  }

  function leave(): void {
    if (route.nextStop(m)) at = null
    else {
      // 末站折返。两个方向的停靠点相差不远，车头换到另一头
      const { station } = at ?? route.nearestStop(m)
      choose(route.info.opposite, station)
    }
  }

  function step(seconds: number): void {
    if (at) {
      waitedS += seconds
      if (waitedS >= DWELL_S) leave()
      return
    }
    const next = route.nextStop(m)
    if (!next) { standAt(route.nearestStop(m)); return }
    const limit = Math.max(CREEP_MS, Math.min(SPEED_MS, Math.sqrt(2 * ACCEL_MS2 * next.distanceM)))
    speedMs = Math.min(limit, speedMs + ACCEL_MS2 * seconds)
    const moveM = speedMs * seconds
    if (next.distanceM - moveM <= AT_STOP_M) standAt(route.stop(next.station), m + next.distanceM)
    else m += moveM
  }

  return {
    get route() { return route },
    get m() { return m },
    get speedMs() { return speedMs },
    get isPlaying() { return isPlaying },
    get rate() { return rate },
    get at() { return at },
    get next() { return route.nextStop(m) },
    get progress() {
      const { stops } = route.info, firstM = route.loop ? 0 : stops[0]?.m ?? 0, lastM = route.loop ? route.lengthM : stops.at(-1)?.m ?? route.lengthM
      const local = route.loop ? m - Math.floor(m / route.lengthM) * route.lengthM : m
      return Math.max(0, Math.min(1, (local - firstM) / (lastM - firstM)))
    },
    play(next) { isPlaying = next },
    setRate(next) { rate = next },
    goTo(station) {
      const stop = route.stop(station)
      standAt(stop, nearLap(stop.m))
    },
    hop(direction) {
      const { stops } = route.info, near = at ?? route.nearestStop(m)
      // 途中：往后是刚过的那站，往前是正要到的那站
      const ahead = route.nextStop(m), from = at ? near.index + direction : direction > 0 ? ahead?.index ?? stops.length : (ahead?.index ?? stops.length) - 1
      const index = route.loop ? (from + stops.length) % stops.length : from, stop = stops[index]
      if (!stop) return false
      standAt(route.stop(stop.station), nearLap(stop.m))
      return true
    },
    choose,
    reverse() { choose(route.info.opposite) },
    advance(seconds) {
      if (!isPlaying) return
      for (let left = seconds * rate; left > 1e-9; left -= STEP_S) step(Math.min(STEP_S, left))
    },
  }
}
