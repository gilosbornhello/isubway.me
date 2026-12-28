import '../styles/metro-limits.css'
import { endOf, fastestAt, limitAt, untilEnd, type SpeedLimit } from '../core/metro-atc.ts'
import type { MetroRules, MetroSnapshot } from '../core/metro.ts'
import type { ScoreCard } from '../core/score.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { inferredOf, limitPack, limitsOf, tripLimits, type RouteLimits } from '../line/metro-limits.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { createLimitSign, createModePicker } from '../ui/metro-limits.ts'
import type { Evidence } from '../ui/report.ts'
import { limitText } from '../ui/text.metro-limits.zh.ts'
import { createLimitWatch, createWhy, dropFirst, limitEvidence, mostShownKmh, ruledBy, type DriveMode, type LimitSight, type LimitWatch } from './metro-limits-run.ts'

// 全网驾驶页上和限速有关的一切：选开法、挂限速牌、说哪句提示、到终点给成绩单。metro.ts 只接线。

/** 提示至少留这么久，刚好踩在线上时不会一闪一闪 */
const HOLD_TICKS = 60
const ENOUGH = 0.85
/** 前方限速还需要这么大的减速度，就还算在为它减速 */
const SLOWING_MS2 = 0.2
/** 轻轻刹，m/s² */
const EASY_MS2 = 0.15

export interface LimitMoment {
  /** 红针指哪里。限速未知时停在车速上限，不归零 */
  readonly needleKmh: number
  /** 超速灯：超了，或正在自动制动 */
  readonly isOver: boolean
  /** 该说的话。没有为 null */
  readonly say: string | null
  /** 到站之前先要为降速减速时，代替「离站约多少米开始刹车」。没有为 null */
  readonly plan: string | null
  /** 小屏上的「最快」最多写多少，两种开法都不高于限速牌。系统在开时为 null */
  readonly mostKmh: number | null
  /** 轻轻刹也赶得及前方每一处降速，现在能开多快。比它慢得多才值得叫人推 */
  readonly easyKmh: number
}
export interface LimitedTrain { readonly rules: MetroRules; readonly lengthM: number; readonly pilot?: { readonly isOn: boolean } | undefined; /** 练习指定的开法，不管选线页上选了什么 */ readonly mode?: DriveMode | undefined; /** 路上有事时另有人看守，限速会变，也会是 0。不给就照旧 */ readonly events?: (LimitWatch & { spans(): readonly SpeedLimit[] }) | undefined }
export interface LimitDesk {
  /** 照平时的方式开：总是守限速，「轻松开、按限速开」不能选 */
  setAuto(isAuto: boolean): void
  /** 选的是磁浮就给交路号：它的限速有公开的，说明另写。别的线给 null */
  setGlide(route: string | null): void
  /** 市域机场线也另写，同上 */
  setMixed(route: string): void
  readonly mode: DriveMode
  setMode(mode: DriveMode): void
  /** 准备一趟，返回交给 metro-run.ts 的看守。lengthM 是选中的那种车整列多长；有 pilot 就是照平时的方式开 */
  begin(route: RouteGeometry, plan: TripPlan, train: LimitedTrain): LimitWatch
  /** 每画一次叫一次 */
  update(now: MetroSnapshot, handle: number): LimitMoment
  /** 这一刻整列车的允许速度，没有资料为 null */
  limitKmh(now: MetroSnapshot): number | null
  /** 这一趟的限速里有没有推定的 */
  readonly isInferred: boolean | 'partly'
  /** 挑错时附上的限速和等级 */
  evidence(now: MetroSnapshot): Evidence
  /** 按限速开才有成绩单 */
  card(): ScoreCard | null
  /** 暂停页和到站页最下面那句。不给就用原来的「不计成绩」 */
  readonly note: string | undefined
  /** 回到选车 */
  leave(): void
}

export function createLimitDesk(page: HTMLElement, window: HTMLElement): LimitDesk {
  let mode: DriveMode = 'easy', isAuto = false, trip: { readonly watch: LimitWatch; readonly limits: RouteLimits; readonly spans: () => readonly SpeedLimit[]; /** 这一趟在哪里结束 */ readonly endM: number; readonly lengthM: number; readonly rules: MetroRules; readonly pilot: LimitedTrain['pilot']; readonly hasZero: boolean } | null = null
  let held: { readonly say: string; readonly untilTick: number } | null = null
  let whyOf: (now: MetroSnapshot) => string | null = () => null
  const sign = createLimitSign(), picker = createModePicker((next) => { mode = next; picker.show(mode, isAuto) })
  picker.show(mode, isAuto)
  page.querySelector('.metro-go')?.append(picker.node)
  window.append(sign.node)

  /** 正拉着刹车为前方降速减速。进站的提示只看停车点，会嫌这一把刹多了，两种开法都要拦 */
  const slowing = (now: MetroSnapshot, handle: number, { drop, needMs2, isOver, limitKmh: nowKmh }: LimitSight): string | null => {
    if (handle >= 0 || now.v <= 0 || (now.shouldBrake && now.needMs2 >= needMs2)) return null
    return drop && needMs2 > SLOWING_MS2 ? limitText.say.hold(drop.kmh) : isOver ? limitText.say.over(nowKmh) : null
  }

  /** 只有按限速开才催。进站要刹得更急时让给进站的提示 */
  function sayOf(now: MetroSnapshot, handle: number, sight: LimitSight, { serviceBrakeMs2 }: MetroRules): string | null {
    const { say } = limitText, { drop, needMs2 } = sight
    if (sight.intervention !== 'none') return sight.intervention === 'emergency' ? say.emergency : say.service(sight.limitKmh)
    if (sight.needHandleNeutral && handle > 0) return say.neutral
    if (now.v <= 0 || now.assisting || (now.shouldBrake && now.needMs2 >= needMs2)) return null
    if (sight.shouldBrake && drop && -handle / 1000 * serviceBrakeMs2 < needMs2 * ENOUGH) return say.brake(drop.aheadM, drop.kmh, Math.min(100, Math.max(20, Math.ceil(needMs2 / serviceBrakeMs2 * 20) * 5)))
    return slowing(now, handle, sight) ?? (sight.isNear && handle > 0 ? say.near(sight.soonKmh) : null)
  }

  const limitKmh = ({ x }: MetroSnapshot): number | null => { const kmh = trip && limitAt(trip.spans(), x, trip.lengthM); return trip?.hasZero ? kmh : kmh || null }

  return {
    get mode() { return mode },
    setMode(next) { mode = next; picker.show(mode, isAuto) },
    setAuto(next) { isAuto = next; picker.show(mode, isAuto) },
    setGlide(route) { const kmh = route === null ? [] : limitsOf(route).rows.map((row) => row[1]); picker.setSource(route === null ? undefined : limitText.glideSource(Math.max(...kmh), Math.min(...kmh))) },
    setMixed(route) {
      const { rows } = limitsOf(route), { sources } = limitPack(), kmhOf = (is: (source: string | undefined) => boolean): string => [...new Set(rows.flatMap(([, kmh, , source]) => (is(source) ? [kmh] : [])))].sort((a, b) => b - a).join('、'), isSecond = (source: string): boolean => sources[source]?.level === 'secondary'
      picker.setSource(limitText.mixedSource(kmhOf((source) => source !== undefined && !isSecond(source)), kmhOf((source) => source !== undefined && isSecond(source)), kmhOf((source) => source === undefined)))
    },
    begin(route, plan, { rules, lengthM, pilot, events, mode: fixed }) {
      const limits = limitsOf(route.id), spans = tripLimits(limits, plan, route.loop), watch = events ?? createLimitWatch({ mode: pilot ? 'limits' : fixed ?? mode, plan, limits: spans, lengthM, rules }), endM = plan.stopsM.at(-1) ?? Infinity
      held = null
      whyOf = createWhy(limits)
      trip = { watch, limits, spans: () => untilEnd(events ? events.spans() : spans, endM), endM, lengthM, rules, pilot, hasZero: events !== undefined }
      return watch
    },
    update(now, handle) {
      if (!trip) throw new Error('还没有发车')
      const { watch, limits, rules, pilot, hasZero } = trip, isDriven = pilot?.isOn ?? false, sight = watch.sight(now), first = dropFirst(now, sight, rules), isGuarded = watch.mode === 'limits', fresh = isDriven ? null : isGuarded ? sayOf(now, handle, sight, rules) : slowing(now, handle, sight)
      // 系统在开时由自动运行那边说话，这些「按 X、按 S」不是给它听的
      if (isDriven) held = null
      else if (fresh) held = { say: fresh, untilTick: now.tick + HOLD_TICKS }
      // 已经照做了、停下了就不必留着；重开后步数倒回去，也不留
      else if (held && (now.tick >= held.untilTick || now.tick < held.untilTick - HOLD_TICKS || now.v <= 0 || handle <= 0)) held = null
      const why = whyOf(now), isOver = isGuarded && (sight.isOver || sight.intervention !== 'none'), isSoon = isGuarded && !isDriven && (sight.shouldBrake || sight.isNear), source = ruledBy(limits, trip.spans(), now.x, trip.lengthM)
      sign.update({ limitKmh: sight.limitKmh, isZero: hasZero, next: sight.next, end: endOf(now, trip.endM), mode: pilot ? (isDriven ? 'auto' : 'taken') : watch.mode, isCited: source !== null, isSecondary: source?.level === 'secondary', tone: isOver ? 'over' : isSoon ? 'soon' : 'plain' })
      return { needleKmh: hasZero ? sight.limitKmh : sight.limitKmh || limits.topKmh, isOver, say: held?.say ?? why, plan: !isDriven && first ? limitText.say.ahead(first.aheadM, first.kmh) : null, mostKmh: isDriven ? null : watch.mostKmh(now) ?? mostShownKmh(trip.spans(), now, trip.lengthM, rules), easyKmh: fastestAt(trip.spans(), now.x, trip.lengthM, EASY_MS2) }
    },
    limitKmh,
    get isInferred() { return trip ? inferredOf(trip.limits) : true },
    evidence: (now) => limitEvidence(limitKmh(now), trip !== null && ruledBy(trip.limits, trip.spans(), now.x, trip.lengthM) !== null),
    card: () => trip?.watch.report().score ?? null,
    get note() { return trip?.watch.mode === 'limits' ? limitText.scoredNote : undefined },
    leave() {
      trip = held = null
      sign.update(null)
    },
  }
}
