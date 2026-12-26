import '../styles/metro-events.css'
import type { Notice } from '../audio/params.ts'
import type { AutoAsk } from '../core/metro-auto.ts'
import type { SpeedLimit } from '../core/metro-atc.ts'
import { SHORT_M, type Busy, type EventMoment } from '../core/metro-events.ts'
import type { MetroSnapshot } from '../core/metro.ts'
import { levelName, lineCabOf } from '../line/metro-cabs.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { createBusyPick, createEventCard, describeEvents } from '../ui/metro-events.ts'
import { eventText } from '../ui/text.metro-events.zh.ts'
import { blockingOf, type EventWatch } from './metro-events-run.ts'
import { watchEvents, type EventTrain } from './metro-events-world.ts'

// 全网驾驶页上和路上的事有关的一切：选忙不忙、小牌子、说哪句话、到终点的几行。metro.ts 只接线。
// 选「平常」时 begin 返回 undefined，这一趟和没有这个文件时一样。

/** 放行、拿开以后，这句话再留这么久，步 */
const NEWS_TICKS = 200

export interface EventSay {
  /** 该说的话，没有为 null */
  readonly line: string | null
  /** 比「按关门」「按发车」要紧，系统在开时也先说这句 */
  readonly isFirst: boolean
}
export interface EventDesk {
  readonly busy: Busy
  /** 照存下的那一趟换回去 */
  set(busy: Busy): void
  /** 准备一趟。平常时没有 */
  begin(route: RouteGeometry, plan: TripPlan, train: EventTrain, /** 值守自己定忙不忙，平常也要有人看着 */ duty?: { readonly busy: Busy }): EventWatch | undefined
  /** 每画一次叫一次。asks 是系统正等玩家做的事 */
  update(now: MetroSnapshot, isAuto: boolean, asks: AutoAsk | null): EventSay
  /** 这一刻该有的提示音，换了才响。和上面那句话同时到 */
  readonly notice: Notice | null
  /** 到终点的几行。平常时没有 */
  result(): HTMLElement | null
  /** 回到选车 */
  leave(): void
}
/** 哪几样有提示音。扣车要等真的说出那句话才响，上下客时不打扰 */
const noticeOf = ({ kind, phase }: EventMoment, line: string | null): Notice | null => {
  if (kind === 'hold') return phase === 'released' ? 'released' : line === null ? null : 'held'
  if (kind === 'obstruct') return phase === 'stuck' ? 'blocked' : null
  return kind === 'ahead' && phase === 'waiting' ? 'ahead' : null
}
const NOTHING: EventSay = { line: null, isFirst: false }

/** 自动司机看的限速：离前车的界线留一点，不贴着停 */
export const aimLimits = (spans: readonly SpeedLimit[]): readonly SpeedLimit[] => (spans.some(({ kmh }) => kmh === 0) ? spans.map((own) => (own.kmh === 0 ? { ...own, fromM: own.fromM - SHORT_M } : own)) : spans)

export const freshSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0] ?? 1

export function createEventDesk(page: HTMLElement, window: HTMLElement, nameOf: (station: string) => string, more: readonly HTMLElement[] = []): EventDesk {
  let busy: Busy = 'calm', trip: { readonly watch: EventWatch; readonly plan: TripPlan; readonly line: string } | null = null
  let notice: Notice | null = null
  let news: { readonly key: string; readonly fromTick: number } | null = null
  const pick = createBusyPick((next) => { busy = next; pick.show(busy) }, more)
  const card = createEventCard(() => {
    if (!trip) return ''
    const { signal } = lineCabOf(trip.line)
    return `${eventText.signal(signal.value, levelName(signal.level))}${eventText.blocking[blockingOf(signal.value)]}`
  })
  pick.show(busy)
  page.querySelector('.metro-summary')?.before(pick.node)
  window.querySelector('.metro-limit')?.append(card.node)

  function sayOf(moment: EventMoment, now: MetroSnapshot, isAuto: boolean, asks: AutoAsk | null): EventSay {
    const { say } = eventText, isFresh = news !== null && now.tick - news.fromTick < NEWS_TICKS
    switch (moment.kind) {
      case 'ahead': return { line: say.ahead[moment.phase](moment.aheadM, now.v === 0), isFirst: false }
      case 'slow': return { line: moment.phase === 'inside' && !isFresh ? null : say.slow[moment.phase](moment.aheadM, moment.kmh), isFirst: false }
      // 人还在上下，照平常说；上完了才说等命令
      case 'hold': return moment.phase === 'held' ? { line: now.door.state === 'opening' || (now.door.state === 'open' && now.door.boarded < 1) || (isAuto && asks === 'close') ? null : say.hold.held, isFirst: true } : { line: isFresh && asks === null ? say.hold.released : null, isFirst: false }
      case 'obstruct': return moment.phase === 'stuck' ? { line: say.obstruct.stuck, isFirst: true } : { line: isAuto || now.door.state !== 'open' ? null : say.obstruct.free, isFirst: false }
      case 'crowd': return { line: say.crowd[moment.phase], isFirst: false }
      case 'fault': return { line: moment.phase === 'byHand' && !isFresh ? null : say.fault[moment.phase], isFirst: true }
    }
  }

  return {
    get busy() { return busy },
    set(next) { busy = next; pick.show(busy) },
    begin(route, plan, train, duty) {
      news = notice = null
      card.update(null)
      const watch = watchEvents(route, plan, train, duty?.busy ?? busy, duty !== undefined)
      trip = watch ? { watch, plan, line: route.info.line } : null
      return watch
    },
    update(now, isAuto, asks) {
      const moment = trip && !now.finished ? trip.watch.moment(now, isAuto) : null
      card.update(moment)
      if (!moment) { news = notice = null; return NOTHING }
      const key = `${moment.kind} ${moment.phase}`
      if (news?.key !== key || now.tick < news.fromTick) news = { key, fromTick: now.tick }
      const said = sayOf(moment, now, isAuto, asks)
      notice = noticeOf(moment, said.line)
      return said
    },
    get notice() { return notice },
    result() {
      if (!trip || trip.watch.events.length === 0) return null
      const { stations } = trip.plan, { where } = eventText.result, at = (i: number): string => nameOf(stations[i] ?? '')
      return describeEvents(trip.watch.outcomes(), ({ kind, stop }) => (kind === 'ahead' || kind === 'slow' || kind === 'fault' ? where.section(at(stop), at(stop + 1)) : where.station(at(stop))))
    },
    leave() { trip = null; news = notice = null; card.update(null) },
  }
}

/** 放在得分和建议后面、曲线前面。没有得分就放最前 */
export function withEvents(journey: HTMLElement, met: HTMLElement | null): HTMLElement {
  const advice = journey.querySelector('.result-advice')
  if (met && advice) advice.after(met)
  else if (met) journey.prepend(met)
  return journey
}
