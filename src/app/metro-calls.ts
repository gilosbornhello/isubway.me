import type { MetroSide } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { text } from '../ui/text.zh.ts'

// 报站说什么：照这一趟的停站表、开门侧和班次来，字幕和语音是同一句。三站和全网共用。

export interface CallTrip {
  readonly plan: TripPlan
  /** 与 plan.stations 对应，null 是没有资料，就不提哪一侧 */
  readonly sides: readonly (MetroSide | null)[]
  readonly lineName: string
  readonly loop: 'inner' | 'outer' | null
  /** 这条交路的末站。环线用不上 */
  readonly terminal: string
  /** 大站车、直达车才有 */
  readonly serviceName: string | null
  readonly nameOf: (station: string) => string
  /** 附近能换的线，线名 */
  readonly transfersAt: (station: string) => readonly string[]
}
export interface Calls {
  begin(): string
  /** 离站以后报第几站，从 0 数起 */
  next(stop: number): string
  arrived(stop: number): string
}

export function createCalls({ plan: { stations, stopsM, passes }, sides, lineName, loop, terminal, serviceName, nameOf, transfersAt }: CallTrip): Calls {
  const words = text.calls, last = stations.length - 1, at = (stop: number): string => nameOf(stations[stop] ?? ''), isLap = last > 0 && stations[0] === stations[last]
  return {
    // 几条支线往同一个末站开时，靠起点分得清
    begin: () => words.begin(lineName, serviceName, at(0), loop ? `开${text.metro.loop[loop]}` : `往${terminal}`, isLap ? null : at(last) === terminal ? null : at(last)),
    next(stop) {
      const fromM = stopsM[stop - 1] ?? -Infinity, toM = stopsM[stop] ?? Infinity
      return words.next(at(stop), sides[stop] ?? null, passes.filter(({ m }) => m > fromM && m < toM).map(({ station }) => nameOf(station)), transfersAt(stations[stop] ?? ''), stop === last)
    },
    arrived: (stop) => words.arrived(at(stop), stop === last, isLap),
  }
}

/** 字幕留多久，按仿真的步数算，暂停时不消失：先留 3 秒，每个字再加五分之一秒 */
const ticksFor = (words: string): number => 150 + words.length * 10

export interface CallerOptions {
  readonly trip: CallTrip
  readonly now: () => number
  /** null 是收起来 */
  readonly show: (words: string | null) => void
  readonly say: (words: string) => void
}
export interface Caller {
  begin(): void
  /** 站间停了再开也会来一次，同一站只报一次 */
  departed(next: number): void
  opened(stop: number): void
  /** 每帧一次，时间到了收走字幕 */
  update(): void
  /** 重开：收走字幕，报过的可以再报 */
  clear(): void
}
/** 什么时候报：一句话同时给字幕和语音 */
export function createCaller({ trip, now, show, say }: CallerOptions): Caller {
  const calls = createCalls(trip)
  let untilTick: number | null = null, called: number | null = null
  function call(words: string): void {
    untilTick = now() + ticksFor(words)
    show(words)
    say(words)
  }
  function hide(): void {
    if (untilTick === null) return
    untilTick = null
    show(null)
  }
  return {
    begin: () => call(calls.begin()),
    departed(next) {
      if (next === called || next >= trip.plan.stations.length) return
      called = next
      call(calls.next(next))
    },
    opened: (stop) => call(calls.arrived(stop)),
    update() { if (untilTick !== null && now() >= untilTick) hide() },
    clear() {
      called = null
      hide()
    },
  }
}
