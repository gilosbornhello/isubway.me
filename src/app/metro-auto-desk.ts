import '../styles/metro-auto.css'
import { aimOf, brakeOf, type AutoAim, type AutoAsk, type AutoLimit, type AutoPlan } from '../core/metro-auto.ts'
import { limitAt } from '../core/metro-atc.ts'
import { cruiseShares, LEAST_CRUISE, LEAST_TIMED_CRUISE } from '../core/metro-score.ts'
import type { MetroRules, MetroSnapshot } from '../core/metro.ts'
import { AUTO_PLAY, autoLevelOf, keepsHere, lineCabOf, shapeOfTrain, trainOf, trainsOf, wayOf, type Train } from '../line/metro-cabs.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import { rulesOf } from '../line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../line/metro-limits.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import { actionFor, type Bindings } from '../input/actions.ts'
import type { DeskAction } from '../ui/hud.ts'
import type { InputSource } from '../ui/key-words.ts'
import { createPilotDesk, createWayCard, wayLine } from '../ui/metro-auto.ts'
import { createPart, openPart } from '../ui/part.ts'
import { el } from '../ui/start.ts'
import { autoText } from '../ui/text.metro-auto.zh.ts'
import { text } from '../ui/text.zh.ts'
import { cabStyleOf, type CabStyleKind } from '../world/cab-styles.ts'
import type { CabStyle } from '../world/cab.ts'
import { createAutoPilot, type AutoPilot } from './metro-auto-run.ts'

// 全网驾驶页上和「各线怎么开」有关的一切：选车、选开法、自动运行的小台和提示、换驾驶室。metro.ts 只接线。

const basisPart = createPart('开法依据', () => import('../ui/metro-cab-basis.ts'))
/** 主按钮和接手。菜单里按下的键不会传到这里 */
const KEYS = { confirm: ['Enter', 'NumpadEnter'], toggle: ['KeyT'] } as const

/** 会车那一句多留这么久，擦过去只有一两秒 */
const MEET_TICKS = 150

export interface AutoDeskOptions {
  readonly root: HTMLElement
  readonly page: HTMLElement
  readonly window: HTMLElement
  readonly nameOf: (station: string) => string
  readonly lineNameOf: (line: string) => string
  /** 换了车：场景和选线页照新的重画 */
  readonly onTrain: () => void
  /** 换了开法。照平时的方式开时，手动的那两种选法不能选 */
  readonly onUsual: (isUsual: boolean) => void
  /** 暂停、到终点、选线时按键不算 */
  readonly isLive: () => boolean
  /** 玩家把回车或 T 改作别的用时，归那个用处 */
  readonly bindings: () => Bindings
  readonly say: (words: string) => void
}
export interface AutoMoment {
  /** 系统正在开 */
  readonly isAuto: boolean
  readonly aim: AutoAim
  /** 系统在开时说的话和该亮的键；玩家在开时为 null，照手动的提示 */
  readonly guide: { readonly line: string; readonly isAsking: boolean; readonly asks: AutoAsk | null } | null
}
export interface AutoHow {
  /** 会变的限速，不给就一直是推定的那一份 */
  readonly live?: (() => readonly AutoLimit[]) | undefined
  /** 值守：总是系统开，车门由人看 */
  readonly isDuty?: boolean
  /** 按时刻表开时几步关门，见 AutoPlan */
  readonly closeAtTick?: readonly number[]
  /** 按时刻表开时晚了多少秒，见 AutoPlan */
  readonly lateS?: (now: MetroSnapshot) => number
  /** 每站停多久，秒。按时刻表开时由 closeAtTick 管 */
  readonly dwellS?: readonly number[]
  /** 自动停车在哪几站短一点，见 AutoPlan */
  readonly misses?: readonly number[] | undefined
  /** 每站的站台门，见 TripSetup */
  readonly gatesM?: readonly (number | null)[]
}
export interface AutoDesk {
  trainOf(route: string): Train
  /** 画这条线的车和驾驶室要用的 */
  shapeOf(route: RouteGeometry): ReturnType<typeof shapeOfTrain>
  cabOf(route: RouteGeometry): CabStyle | undefined
  /** 选线页照这条交路重写 */
  show(route: RouteGeometry): void
  /** 准备一趟。手动开时没有自动司机。逐段限速照这条交路的推定限速 */
  begin(route: RouteGeometry, plan: TripPlan, how?: AutoHow): AutoPilot | undefined
  /** 现在选的开法和车。接着开上次那趟时照存的换回去 */
  readonly isUsual: boolean
  restore(isUsual: boolean, train: string): void
  /** 每画一次叫一次 */
  update(now: MetroSnapshot, /** 正和对面的车擦过 */ isMeeting?: boolean): AutoMoment
  /** 到终点时说明这一趟是谁开的。全是玩家自己开的为 null，照常算 */
  driven(now: MetroSnapshot): { readonly isAllAuto: boolean; readonly note: HTMLElement } | null
  /** 暂停页和到站页最下面那句。系统在开或开过才有 */
  note(now: MetroSnapshot): string | undefined
  /** 小台上写的键跟着玩家用的东西走 */
  setKeys(source: InputSource): void
  /** 给手柄控制器用。confirm 在系统开着时返回 true，这一下不再当回零 */
  readonly pilot: { confirm(): boolean; toggle(): void }
  leave(): void
  close(): void
}

/** 系统在开时，台面上该亮的只有要玩家按的门键 */
export const readyFor = (ready: readonly DeskAction[], ask: AutoAsk | null): DeskAction[] =>
  ready.filter((action) => (ask === 'open' && (action === 'openLeft' || action === 'openRight')) || (ask === 'close' && action === 'close'))

/** 这条线、这列车用哪一种驾驶台 */
export const cabStyleFor = (line: string, { fleet }: Train): CabStyle | undefined => { const kind: CabStyleKind = lineCabOf(line).cab.value; return cabStyleOf(kind, fleet.type === 'C') }

export function createAutoDesk({ root, page, window: view, nameOf, lineNameOf, onTrain, onUsual, isLive, bindings, say }: AutoDeskOptions): AutoDesk {
  let metTick = -Infinity, isUsual = false, train: string | null = null, shown: RouteGeometry | null = null, closeNow: (() => void) | null = null
  let trip: { readonly pilot: AutoPilot | null; readonly auto: AutoPlan; readonly plan: TripPlan; readonly route: RouteGeometry; wasOn: boolean } | null = null
  const closeCard = (): void => { closeNow?.(); closeNow = null }
  const card = createWayCard({
    onUsual(next) { isUsual = next; onUsual(next); redraw() },
    onTrain(id) { train = id; onTrain() },
    onBasis() {
      if (!shown) return
      const { id, info: { line } } = shown
      closeCard()
      closeNow = openPart(root, basisPart, ({ openCabBasis }) => openCabBasis(root, lineNameOf(line), line, trainsOf(id)), { onBack: closeCard })
    },
  })
  const confirm = (): void => { if (isLive()) trip?.pilot?.confirm(performance.now()) }, toggle = (): void => { if (isLive()) trip?.pilot?.toggle(performance.now()) }
  const desk = createPilotDesk(confirm, toggle), line = el('span', 'metro-wayline')
  page.querySelector('.metro-service')?.after(card.node)
  page.querySelector('.metro-train')?.after(line)
  // 放进缩放条那一层，横向位置才和它同一个算法
  ;(view.querySelector('.zoom') ?? view).append(desk.node)

  const isTaken = (code: string): boolean => actionFor(bindings(), code) !== null
  function setKeys(source: InputSource): void {
    const { padKeys } = autoText, free = (codes: readonly string[]): string => { const code = codes.find((own) => !isTaken(own)); return code ? text.hud.keyName(code) : '' }
    if (source === 'keys') desk.setKeys(free(KEYS.confirm), free(KEYS.toggle))
    else desk.setKeys(source === 'pad' ? padKeys.confirm : '', source === 'pad' ? padKeys.toggle : '')
  }
  setKeys('keys')

  function onKeyDown({ code, repeat, metaKey, ctrlKey, altKey, target }: KeyboardEvent): void {
    // 焦点在按钮上时，回车是按那个按钮
    if (repeat || metaKey || ctrlKey || altKey || !trip?.pilot || (target instanceof HTMLButtonElement && code !== 'KeyT')) return
    if (isTaken(code)) return
    if (KEYS.confirm.some((key) => key === code)) confirm()
    else if (KEYS.toggle.some((key) => key === code)) toggle()
  }
  window.addEventListener('keydown', onKeyDown)

  const chosen = (route: string): Train => trainOf(route, train)
  function redraw(): void { if (shown) card.show(shown.info.line, trainsOf(shown.id), chosen(shown.id).fleet.id, isUsual) }

  /** 磁浮一段要开八分钟，只用限速、车速和离站多远说现在走到哪一步 */
  function glideDoing(auto: AutoPlan, { x, v, tick, isBraking, stop: { distanceM } }: MetroSnapshot, station: string): string {
    const { limits = [] } = auto, { glide: words } = autoText, topKmh = Math.max(...limits.map(({ kmh }) => kmh)), here = limitAt(limits, x, auto.lengthM ?? 0), leftM = distanceM - v * v / 2 / brakeOf(auto)
    if (tick < metTick + MEET_TICKS && tick >= metTick) return words.meeting
    return isBraking && leftM < v * 5 ? words.slowing(station, distanceM / 1000) : here < topKmh ? words.bend(here) : v * 3.6 < topKmh - 8 ? words.gaining(topKmh) : words.keep(topKmh, Math.max(1, Math.ceil(leftM / 1000)))
  }
  /** 没有要玩家做的，就说列车自己在做什么 */
  function doing(pilot: AutoPilot, now: MetroSnapshot, asks: AutoAsk | null): string {
    const { v, door, stop, emergency, shouldBrake, isBraking, creeping } = now, restS = Math.ceil(pilot.closeInS(now) ?? 0)
    const station = nameOf(trip?.plan.stations[stop.index] ?? '')
    if (emergency) return autoText.stopping
    if (door.state === 'opening') return autoText.opening
    if (door.state === 'closing') return autoText.closing
    if (door.state === 'open') return restS === 0 ? autoText.boarding : asks === 'close' ? autoText.canClose(restS) : autoText.closesIn(restS)
    if (creeping) return autoText.aligning
    if (v === 0) return pilot.isHeld ? autoText.recovering : stop.alignment === 'ok' ? autoText.opening : autoText.leaving
    return (shouldBrake || isBraking) && stop.distanceM < 600 ? autoText.braking(station) : trip?.auto.rules.glide ? glideDoing(trip.auto, now, station) : autoText.going(station)
  }

  return {
    trainOf: chosen,
    shapeOf: (route) => shapeOfTrain(chosen(route.id), route.info.line),
    cabOf: (route) => cabStyleFor(route.info.line, chosen(route.id)),
    show(route) {
      shown = route
      basisPart.prefetch()
      redraw()
    },
    get isUsual() { return isUsual },
    restore(next, id) { isUsual = next; train = id; onUsual(next); redraw() },
    begin(route, plan, { live, isDuty = false, closeAtTick, lateS, dwellS, misses, gatesM } = {}) {
      closeCard()
      const { fleet } = chosen(route.id), rules: MetroRules = rulesOf(fleet), level = isDuty ? 'GoA3' : autoLevelOf(route.info.line)
      const fixed = tripLimits(limitsOf(route.id), plan, route.loop), auto: AutoPlan = { level, rules, play: AUTO_PLAY, stops: plan.stations.length, ...(gatesM && { gatesM }), ...keepsHere(rules), lengthM: fleet.lengthM, get limits() { return live ? live() : fixed }, 
        ...(closeAtTick ? { closeAtTick } : dwellS && { dwellS: dwellS.map((own, i) => (i === 0 ? 0 : own)) }), ...(lateS && { lateS }), ...(misses && level === 'GoA2' && { misses }), cruise: cruiseShares({ ...plan, limits: fixed, lengthM: fleet.lengthM }, rules, closeAtTick ? LEAST_TIMED_CRUISE : LEAST_CRUISE) }
      const pilot = isUsual || isDuty ? createAutoPilot(auto) : null
      trip = { pilot, auto, plan, route, wasOn: pilot !== null }
      line.textContent = wayLine(route.info.line, fleet)
      return pilot ?? undefined
    },
    update(now, isMeeting = false) {
      if (isMeeting) metTick = now.tick
      if (!trip) throw new Error('还没有发车')
      const { pilot, auto, route } = trip, isAuto = pilot?.isOn ?? false, asks = pilot?.ask(now) ?? null
      if (pilot && isAuto !== trip.wasOn) say(isAuto ? autoText.handedBack : autoText.tookOver)
      trip.wasOn = isAuto
      // 还没停够时间也可以关门，只是不催
      const isEarly = asks === 'close' && (pilot?.closeInS(now) ?? 0) > 0, isAsking = asks !== null && !isEarly
      desk.update(pilot && !now.finished ? { isOn: isAuto, ask: asks, kmh: Math.round(Math.abs(now.v) * 3.6), manualNote: wayOf(lineCabOf(route.info.line).way.value).manual?.value ?? null } : null)
      return { isAuto, aim: aimOf(now, auto, isAuto), guide: pilot && isAuto ? { line: asks && isAsking ? autoText.ask[asks] : doing(pilot, now, asks), isAsking, asks } : null }
    },
    driven(now) {
      if (!trip?.pilot) return null
      const { autoS, manualS } = trip.pilot.driven(now)
      if (autoS === 0) return null
      const { result } = autoText, isAllAuto = manualS === 0
      return { isAllAuto, note: el('p', 'metro-driven', isAllAuto ? result.all[trip.auto.level] : result.shared(autoS, manualS)) }
    },
    note: (now) => (trip?.pilot && (trip.pilot.isOn || trip.pilot.driven(now).autoS > 0) ? autoText.noScore : undefined),
    setKeys,
    pilot: {
      confirm() {
        if (!isLive() || !trip?.pilot?.isOn) return false
        confirm()
        return true
      },
      toggle,
    },
    leave() {
      closeCard()
      trip = null
      desk.update(null)
    },
    close() {
      closeCard()
      window.removeEventListener('keydown', onKeyDown)
    },
  }
}
