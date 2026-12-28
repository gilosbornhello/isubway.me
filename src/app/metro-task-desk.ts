import '../styles/practice.css'
import type { AutoAsk } from '../core/metro-auto.ts'
import { approaches, isAligning, judgeDrill, rounded, TRIES, type DrillId, type TryResult } from '../core/metro-drill.ts'
import { scoreDuty } from '../core/metro-watch.ts'
import { createMeter, type Meter } from '../core/metro-meter.ts'
import { idealRunS, plannedRunS } from '../core/metro-score.ts'
import { startOf, type MetroRules, type MetroSnapshot, type MetroState } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { Pace } from '../ui/metro-guide.ts'
import type { Fleet } from '../line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../line/metro-limits.ts'
import { dutyStart, DUTY_STOPS, energyRuleOf, practiceRules } from '../line/metro-practice.ts'
import { lineRides } from '../line/metro-rides.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { createDrillCard, describeDuty, openDrillEnd } from '../ui/practice.ts'
import { practiceText as words } from '../ui/text.practice.zh.ts'
import { createDrillStore } from './drill-store.ts'
import { createDutyWatch, type DutyWatch } from './metro-watch-run.ts'
import { savingPace, softPace, steadyPace, tookS, type PacePlan } from './metro-pace.ts'
import type { EventWatch } from './metro-events-run.ts'
import { bestName, type MetroTask } from './metro-task.ts'

// 驾驶页上正在做的一项练习，或一次值守：从哪里开始、小牌子写什么、什么时候算完、成绩存哪。metro.ts 只接线。

/** 停稳以后让人看清差多少，再开始下一次，步 */
const SHOW_TICKS = 90
/** 还在提速、开得很慢时，按现在的车速算到站时间没有意思。一步快这么多算提速，m/s */
const GAIN_MS = 0.002
const MOVING_MS = 8

export interface TaskSay { /** 该说的话 */ readonly line: string | null; /** 连「该刹车了」也换掉 */ readonly isWhole: boolean; /** 还不该关门，键先不亮 */ readonly isEarly?: boolean; /** 按时到站和最省电：开到多快正好 */ readonly pace?: Pace }
export interface TaskDesk {
  readonly task: MetroTask
  /** 在哪条交路、从哪站附近、往前停几站 */
  readonly trip: { readonly route: string; readonly from: string; readonly calls: number }
  /** 从哪站开。值守时后面站数不够会往回挪 */
  startOf(route: RouteGeometry, only?: readonly string[]): string
  /** 离站多远不显示 */
  readonly isBlind: boolean
  /** 每次从头开始都问 */
  readonly begins: (() => MetroState) | undefined
  /** 准备一趟。值守时把看事件的人换成也看门的 */
  begin(route: RouteGeometry, plan: TripPlan, rules: MetroRules, fleet: Fleet): void
  watch(events: EventWatch, stops: number): EventWatch
  step(now: MetroSnapshot, driveMs2: number): void
  update(now: MetroSnapshot, isAuto: boolean, asks: AutoAsk | null): TaskSay
  /** 这一次停好了，看清了。next 是马上再来，end 是都做完了 */
  due(now: MetroSnapshot): 'next' | 'end' | null
  /** 重开这一趟 */
  restart(): void
  /** 练习的成绩 */
  openEnd(root: HTMLElement, actions: { readonly onAgain: () => void; readonly onBack: () => void }): () => void
  /** 值守的成绩，和路上的事放在一起 */
  result(met: HTMLElement | null): HTMLElement | null
}
const freshSeed = (): number => crypto.getRandomValues(new Uint32Array(1))[0] ?? 1
const SILENT: TaskSay = { line: null, isWhole: false }

export function createTaskDesk(page: HTMLElement, window: HTMLElement, task: MetroTask): TaskDesk {
  const ride = lineRides().find(({ line }) => line === task.line), store = createDrillStore(), card = createDrillCard()
  if (!ride) throw new Error(`${task.line} 没有短程`)
  const id: DrillId | null = task.kind === 'drill' ? task.id : null, isBlind = id === 'blind', name = bestName(id ?? 'duty', task.line, task.sky.weather)
  let plan: TripPlan | null = null, meter: Meter | null = null, last: MetroSnapshot | null = null, plannedS = 0, makeMeter = (): Meter | null => null
  let seed = freshSeed(), tries: TryResult[] = [], stoppedTick: number | null = null, hasMoved = false, duty: DutyWatch | null = null, pacing: PacePlan | null = null, isGaining = false, paceAt: ReturnType<typeof steadyPace> | null = null
  page.classList.toggle('is-blind', isBlind)
  if (id) window.querySelector('.metro-limit')?.append(card.node)

  const newTry = (): void => { stoppedTick = null; hasMoved = false; last = null; paceAt = !pacing?.rules.glide ? null : id === 'ontime' ? steadyPace(pacing, plannedS) : id === 'eco' ? savingPace(pacing, plannedS, mostS()) : id === 'smooth' ? softPace(pacing, plannedS) : null; meter = makeMeter() }
  const mostS = (): number => plannedS * practiceRules.timeShare
  /** 门已经关好，马上能走 */
  function begins(): MetroState {
    const stopsM = plan?.stopsM ?? [], start: MetroState = { ...startOf(stopsM), stop: 1, door: 'closed' }
    if (!id || !isAligning(id)) return start
    const { aheadM, speedMs } = approaches(seed, TRIES[id])[tries.length] ?? { aheadM: 200, speedMs: 12 }
    return { ...start, x: Math.max(start.x, (stopsM[1] ?? 0) - aheadM), v: speedMs }
  }

  function cardOf(drill: DrillId, now: MetroSnapshot): readonly [string, string, string] {
    const { card: of } = words, reading = meter?.read(), runS = reading?.runS ?? 0
    if (isAligning(drill)) { const done = tries.at(-1); return [words.names[drill], of.tries(Math.min(TRIES[drill], tries.length + (stoppedTick === null ? 1 : 0)), TRIES[drill]), done ? of.last(done.errorM) : of.first] }
    if (drill === 'ontime') return [words.names.ontime, of.ontime(plannedS - runS) + (pacing && !isGaining && now.v > MOVING_MS ? of.ahead(Math.round(plannedS - runS - tookS(now, pacing, now.v))) : ''), of.plan(plannedS)]
    return [words.names[drill], drill === 'eco' ? of.eco(reading?.kwh ?? 0) : of.smooth(reading?.rough ?? 0), now.stop.isLast ? of.limit(runS, mostS()) : '']
  }

  return {
    task, isBlind, startOf: (route, only) => (id ? ride.from : dutyStart(route, ride.from, only)), trip: { route: ride.route, from: ride.from, calls: id ? 1 : DUTY_STOPS - 1 },
    begins: id ? begins : undefined,
    begin(route, next, rules, fleet) {
      plan = next
      const { stopsM } = next, limits = tripLimits(limitsOf(route.id), next, route.loop)
      plannedS = plannedRunS(idealRunS(stopsM[0] ?? 0, stopsM[1] ?? 0, { limits, lengthM: fleet.lengthM }, rules), next.eased, rules)
      pacing = { rules, limits, lengthM: fleet.lengthM }
      makeMeter = () => createMeter(energyRuleOf(fleet))
      tries = []
      newTry()
    },
    watch: (events, stops) => (duty = createDutyWatch(events, freshSeed(), stops)),
    step(now, driveMs2) {
      if (!id) return
      if (last && stoppedTick === null) meter?.add(last, now, driveMs2)
      isGaining = now.v > (last?.v ?? 0) + GAIN_MS
      last = now
      if (now.v > 0) hasMoved = true
      if (!hasMoved || now.v !== 0 || now.creeping || stoppedTick !== null) return
      const { distanceM, alignment } = now.stop
      // 对标只看第一次停下；开一段的，停短了可以慢慢挪到位
      if (!isAligning(id) && alignment !== 'ok' && distanceM > 0) return
      if (!isAligning(id) && alignment === 'over') return
      stoppedTick = now.tick
      tries = [...tries, { errorM: isAligning(id) || alignment === 'ok' ? -distanceM : null }]
    },
    update(now, isAuto, asks) {
      if (id) {
        card.update(cardOf(id, now))
        const { say } = words
        // 地铁松了手自己滑，早晚看小牌子就行；磁浮一路推着，得说开多快
        const own = now.v > 0 && stoppedTick === null ? paceAt?.(now, meter?.read().runS ?? 0) : null
        if (!isAligning(id)) return { line: now.v === 0 && !hasMoved ? (pacing?.rules.glide ? say.beginGlide : say.begin)[id as 'eco' | 'smooth' | 'ontime'] : null, isWhole: false, ...(own && { pace: own }) }
        if (stoppedTick !== null) return { line: say.stopped(tries.at(-1)?.errorM ?? null), isWhole: true }
        return { line: say[id as 'align' | 'blind'](words.card.tries(tries.length + 1, TRIES[id])), isWhole: true }
      }
      if (!duty) return SILENT
      const at = duty.platform(now), moment = duty.moment(now, isAuto)
      page.classList.toggle('is-boarding', isAuto && !moment && at !== null && at !== 'clear')
      if (moment) return SILENT
      if (!isAuto) return now.v > 0 ? { line: words.watch.needless, isWhole: false } : SILENT
      return at && (asks === 'close' || at !== 'clear') ? { line: words.watch.platform[at], isWhole: true, isEarly: at !== 'clear' } : SILENT
    },
    due(now) {
      if (!id || stoppedTick === null || now.tick - stoppedTick < SHOW_TICKS) return null
      if (tries.length >= TRIES[id]) return 'end'
      newTry()
      return 'next'
    },
    restart() {
      if (!id) return
      tries = []
      seed = freshSeed()
      newTry()
    },
    openEnd(root, actions) {
      if (!id || !meter) throw new Error('没有在做练习')
      const reading = meter.read(), result = judgeDrill(id, { tries, reading, plannedS, mostS: mostS() }), score = result.score === null ? null : rounded(id, result.score), old = store.best(name)
      const { isBest, isSaved } = score === null ? { isBest: false, isSaved: true } : store.offer(name, score)
      return openDrillEnd(root, { id, result: { ...result, score }, tries, reading, plannedS, mostS: mostS(), best: isBest ? score : old, isBest, isFirst: old === null, isSaved }, actions)
    },
    result(met) {
      if (!duty) return met
      const faults = duty.outcomes().reduce((sum, { kind, faults: own }) => sum + (kind === 'fault' ? 0 : own), 0), score = scoreDuty(duty.duty, faults)
      store.offer(name, score.total, true)
      const box = document.createElement('div')
      box.append(describeDuty(duty.duty, score, store.best(name)), ...(met ? [met] : []))
      return box
    },
  }
}
