import type { SpeedLimit } from './metro-atc.ts'
import type { MetroCommand, MetroEvent, MetroSnapshot } from './metro.ts'

// 全网驾驶路上会遇到的事。发生什么、在哪里，由种子定；什么时候开始、处理得怎样，看这一趟的快照。
// 都是游戏约定，不是任何一条线的作业规程，也不照真实的故障记录。没有伤亡，每一件都等得过去。
// 状态可 JSON 往返，同样的种子和操作，结果逐位一致。平常时一件都没有，这里什么也不做。

const TICKS_PER_S = 50
export type Busy = 'calm' | 'some' | 'peak'
/** 同一趟最多几件 */
export const MOST_EVENTS: Readonly<Record<Busy, number>> = { calm: 0, some: 1, peak: 2 }
/** 列车之间怎么隔开：固定的分区、只有后界跳着走的准移动、跟着前车走的移动 */
export type Blocking = 'fixed' | 'quasi' | 'moving'

/** stop 是在第几站；路上的事，是从第几站开出后的那一段 */
export type PlannedEvent =
  /** 前车尾巴停在 tailM。关好门再过 clearTicks 它才开走 */
  | { readonly kind: 'ahead'; readonly stop: number; readonly tailM: number; readonly clearTicks: number }
  | { readonly kind: 'slow'; readonly stop: number; readonly fromM: number; readonly toM: number; readonly kmh: number }
  /** 开门后过这么久才放行 */
  | { readonly kind: 'hold'; readonly stop: number; readonly releaseTicks: number }
  /** 夹住后过这么久才拿开 */
  | { readonly kind: 'obstruct'; readonly stop: number; readonly clearTicks: number }
  | { readonly kind: 'crowd'; readonly stop: number; readonly extraTicks: number }
  /** 只在值守时有：自动运行退出，要人开到下一站 */
  | { readonly kind: 'fault'; readonly stop: number; readonly atM: number }
export type EventKind = PlannedEvent['kind']

// ---- 由种子排 ----

/** 32 位整数的伪随机，各浏览器结果相同。返回 0..1，不含 1 */
export function createDice(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000
  }
}

/** 固定闭塞一个分区这么长。推定 */
export const BLOCK_M = 200
/** 移动闭塞留在前车后面的距离。推定 */
const BEHIND_M = 50
/** 允许速度按这么大的减速度往回推。推定，比进站建议的力度小 */
const CURVE_MS2 = 0.6
/** 移动、准移动闭塞的允许速度按这几档显示，km/h */
const STEPS_KMH = [0, 15, 30, 45, 60] as const
/** 固定闭塞的速度码，前面空着 0、1、2、3 个分区 */
const CODES_KMH = [0, 20, 45, 65] as const
/** 前车尾巴离下一站停车点：一列车长，再加这么多 */
const TAIL_ROOM_M = 20
/** 起步后先有一段不受影响 */
const FREE_M = 200
const SLOW_KMH = 45
/** 两件事之间至少隔两站 */
const GAP = 4

export interface EventOptions {
  readonly seed: number
  readonly busy: Busy
  readonly stopsM: readonly number[]
  readonly limits: readonly SpeedLimit[]
  readonly lengthM: number
  readonly blocking: Blocking
  /** 值守：第一件固定是自动运行退出 */
  readonly isDuty?: boolean
}
const reachM = (blocking: Blocking): number => (blocking === 'fixed' ? 4 * BLOCK_M : (blocking === 'quasi' ? BLOCK_M : BEHIND_M) + curveM(75))
const curveM = (kmh: number): number => kmh / 3.6 * (kmh / 3.6) / (2 * CURVE_MS2)
/** 沿途的先后：站是双数，站间是单数 */
const placeOf = ({ kind, stop }: PlannedEvent): number => (kind === 'ahead' || kind === 'slow' || kind === 'fault' ? 2 * stop + 1 : 2 * stop)

export function planEvents({ seed, busy, stopsM, limits, lengthM, blocking, isDuty = false }: EventOptions): PlannedEvent[] {
  const dice = createDice(seed), between = (least: number, most: number): number => Math.round(least + (most - least) * dice()), last = stopsM.length - 1
  const stops = Array.from({ length: Math.max(0, last - 1) }, (_, i) => i + 1)
  const sections = stopsM.slice(0, -1).map((fromM, stop) => ({ stop, fromM, toM: stopsM[stop + 1] ?? fromM }))
  const makers: Readonly<Record<EventKind, () => PlannedEvent[]>> = {
    ahead: () => sections.flatMap(({ stop, fromM, toM }): PlannedEvent[] => {
      const tailM = toM - lengthM - TAIL_ROOM_M, openM = tailM - reachM(blocking) - fromM
      // 照平常开，到前车后面还要多久，再让它多停一会儿
      return openM < FREE_M ? [] : [{ kind: 'ahead', stop, tailM, clearTicks: Math.round(((tailM - fromM) / 15 + 15 + 20 * dice()) * TICKS_PER_S) }]
    }),
    slow: () => sections.flatMap(({ stop, fromM, toM }): PlannedEvent[] => {
      const long = between(20, 40) * 10, room = toM - fromM - 400 - 350 - long
      if (room < 0) return []
      const at = fromM + 400 + Math.round(room * dice()), end = at + long
      const isFree = limits.every((own) => own.toM <= at || own.fromM >= end || own.kmh >= SLOW_KMH + 15)
      return isFree ? [{ kind: 'slow', stop, fromM: at, toM: end, kmh: SLOW_KMH }] : []
    }),
    hold: () => stops.map((stop) => ({ kind: 'hold', stop, releaseTicks: between(22, 38) * TICKS_PER_S })),
    obstruct: () => stops.map((stop) => ({ kind: 'obstruct', stop, clearTicks: between(5, 8) * TICKS_PER_S })),
    crowd: () => stops.map((stop) => ({ kind: 'crowd', stop, extraTicks: between(8, 15) * TICKS_PER_S })),
    fault: () => sections.filter(({ stop, fromM, toM }) => stop > 0 && toM - fromM >= 900).map(({ stop, fromM, toM }) => ({ kind: 'fault', stop, atM: fromM + Math.round((toM - fromM) * (0.35 + 0.15 * dice())) })),
  }
  const picked: PlannedEvent[] = []
  let kinds: EventKind[] = isDuty ? ['fault'] : ['ahead', 'slow', 'hold', 'obstruct', 'crowd']
  while (picked.length < MOST_EVENTS[busy] && kinds.length > 0) {
    const kind = kinds[Math.floor(dice() * kinds.length)] ?? 'hold'
    const fits = makers[kind]().filter((own) => picked.every((other) => Math.abs(placeOf(own) - placeOf(other)) >= GAP)), event = fits[Math.floor(dice() * fits.length)]
    if (event) picked.push(event)
    kinds = kind === 'fault' ? ['ahead', 'slow', 'hold', 'obstruct', 'crowd'] : kinds.filter((own) => own !== kind)
  }
  return picked.sort((a, b) => placeOf(a) - placeOf(b))
}

// ---- 前车和允许速度 ----

/** 前车开走以后，尾巴走到哪里：1 m/s² 加到约 58 km/h */
const LEAVE_MS = 16
/** 叫人停在界线前这么远：贴着界线停，差半米就过线了。过了界线才自动制动 */
export const SHORT_M = 10
export function tailAt({ tailM, clearTicks }: Extract<PlannedEvent, { kind: 'ahead' }>, sinceTicks: number): number {
  const seconds = Math.max(0, sinceTicks - clearTicks) / TICKS_PER_S, rampS = Math.min(seconds, LEAVE_MS)
  return tailM + rampS * rampS / 2 + (seconds - rampS) * LEAVE_MS
}
/** 前车后面的允许速度，由近到远，最后一段是 0。gridM 是分区的一条分界 */
export function aheadSpans(blocking: Blocking, tailM: number, gridM: number): SpeedLimit[] {
  const occupiedM = gridM + Math.floor((tailM - gridM) / BLOCK_M) * BLOCK_M
  if (blocking === 'fixed') return CODES_KMH.map((kmh, free) => ({ fromM: occupiedM - (free + 1) * BLOCK_M, toM: free === 0 ? tailM : occupiedM - free * BLOCK_M, kmh })).reverse()
  const endM = blocking === 'quasi' ? occupiedM : tailM - BEHIND_M
  return STEPS_KMH.map((kmh, i) => ({ fromM: endM - curveM(STEPS_KMH[i + 1] ?? 75), toM: i === 0 ? tailM : endM - curveM(kmh), kmh })).reverse()
}
/** 把另加的限速并进原来的，仍由近到远。重叠的地方谁低听谁的 */
export const overlay = (base: readonly SpeedLimit[], extra: readonly SpeedLimit[]): readonly SpeedLimit[] => (extra.length === 0 ? base : [...base, ...extra].sort((a, b) => a.fromM - b.fromM))

// ---- 一趟里走到哪一步 ----

/** startTick 是这件事开始的那一步，doneTick 是过去了；faults 是做错几次 */
export interface EventMark { readonly startTick: number | null; readonly doneTick: number | null; readonly faults: number }
export interface EventState { readonly marks: readonly EventMark[]; /** 上一步推着手柄、超速着，免得一次算成好多次 */ readonly wasPushing: boolean; readonly wasOver: boolean }
export const eventsStart = (events: readonly PlannedEvent[]): EventState => ({ marks: events.map(() => ({ startTick: null, doneTick: null, faults: 0 })), wasPushing: false, wasOver: false })
const isLive = ({ startTick, doneTick }: EventMark): boolean => startTick !== null && doneTick === null
const since = ({ startTick }: EventMark, tick: number): number => (startTick === null ? 0 : tick - startTick)

/** 这一刻另加的限速。临时限速一开始就知道，前车要等到了那一段才算 */
export function eventSpans(events: readonly PlannedEvent[], { marks }: EventState, blocking: Blocking, tick: number): SpeedLimit[] {
  return events.flatMap((event, i) => {
    const mark = marks[i]
    if (event.kind === 'slow') return [{ fromM: event.fromM, toM: event.toM, kmh: event.kmh }]
    return event.kind === 'ahead' && mark && isLive(mark) ? aheadSpans(blocking, tailAt(event, since(mark, tick)), event.tailM) : []
  })
}

/** 仿真动之前：没放行就没有牵引，夹着东西门关不上，自动运行退出时系统只管停下。不改传入的状态 */
export function guardEvents(events: readonly PlannedEvent[], state: EventState, command: MetroCommand, now: MetroSnapshot, isAuto: boolean): MetroCommand {
  let next = command
  events.forEach((event, i) => {
    const mark = state.marks[i]
    if (!mark || event.stop !== now.stop.index - (now.door.state === 'closed' && mark.startTick !== null && event.kind !== 'obstruct' ? 1 : 0)) return
    if (event.kind === 'hold' && isLive(mark) && since(mark, now.tick) < event.releaseTicks && next.handle > 0) next = { ...next, handle: 0 }
    // 系统自己不会夹着东西就再关门
    if (event.kind === 'obstruct' && isAuto && next.door === 'close' && isLive(mark) && since(mark, now.tick) < event.clearTicks) next = { ...next, door: 'none' }
    if (event.kind === 'obstruct' && mark.doneTick === null && (mark.startTick === null || since(mark, now.tick) < event.clearTicks)) next = { ...next, blocked: true }
    if (event.kind === 'fault' && isLive(mark) && isAuto) next = { ...next, handle: now.v > 0 ? -700 : 0 }
  })
  return next
}

/** 仿真动之后记一步。handle 是人推的手柄，系统在开时给 0 */
export function noteEvents(planned: readonly PlannedEvent[], state: EventState, now: MetroSnapshot, happened: readonly MetroEvent[], { handle, isOver, lengthM }: { readonly handle: number; readonly isOver: boolean; readonly lengthM: number }): EventState {
  if (planned.length === 0) return state
  const { tick, x, v } = now, isPushing = handle > 0, pushes = isPushing && !state.wasPushing ? 1 : 0, overs = isOver && !state.wasOver ? 1 : 0
  const has = (type: MetroEvent['type'], stop: number, reason?: string): boolean => happened.some((own) => own.type === type && own.stop === stop && (reason === undefined || ('reason' in own && own.reason === reason)))
  const marks = planned.map((event, i): EventMark => {
    const mark = state.marks[i] ?? { startTick: null, doneTick: null, faults: 0 }, { stop } = event
    if (mark.doneTick !== null) return mark
    const start = (isNow: boolean): EventMark => (mark.startTick === null && isNow ? { ...mark, startTick: tick } : mark)
    const settle = (own: EventMark, isDone: boolean, faults: number): EventMark => (own.startTick === null || (!isDone && faults === 0) ? own : { ...own, faults: own.faults + faults, doneTick: isDone ? tick : null })
    switch (event.kind) {
      case 'ahead': return settle(start(has('doorClosed', stop)), now.stop.index > stop + 1 || has('doorOpened', stop + 1), overs)
      case 'slow': return settle(start(x >= event.fromM - 600), x - lengthM >= event.toM, overs)
      case 'hold': {
        const own = start(has('doorOpened', stop)), isHeld = since(own, tick) < event.releaseTicks
        return settle(own, !isHeld && now.stop.index > stop && v > 0, isHeld && now.door.state === 'closed' ? pushes : 0)
      }
      case 'obstruct': {
        const isAgain = mark.startTick !== null && has('doorBlocked', stop)
        return settle(start(has('doorBlocked', stop)), has('doorClosed', stop), (isAgain ? 1 : 0) + (now.stop.index === stop ? pushes : 0))
      }
      case 'crowd': return settle(start(has('doorOpened', stop)), has('doorClosed', stop), has('doorRefused', stop, 'boarding') ? 1 : 0)
      case 'fault': return settle(start(x >= event.atM && now.stop.index === stop + 1), now.stop.index > stop + 1 || (now.stop.index === stop + 1 && v === 0 && now.stop.alignment === 'ok'), 0)
    }
  })
  // 什么也没变就还是原来那一份，外面靠它省下重算
  return { marks: marks.every((own, i) => own === state.marks[i]) ? state.marks : marks, wasPushing: isPushing, wasOver: isOver }
}

// ---- 给界面看的 ----

/** 现在正在经历哪一件、到了哪一步。界面照它说话 */
export type EventMoment =
  | { readonly kind: 'ahead'; readonly phase: 'waiting' | 'clearing'; /** 离该停下的地方，在界线前 SHORT_M。过了是负的 */ readonly aheadM: number }
  | { readonly kind: 'slow'; readonly phase: 'coming' | 'inside'; readonly aheadM: number; readonly kmh: number }
  | { readonly kind: 'hold'; readonly phase: 'held' | 'released' }
  | { readonly kind: 'obstruct'; readonly phase: 'stuck' | 'free' }
  | { readonly kind: 'crowd'; readonly phase: 'boarding' }
  | { readonly kind: 'fault'; readonly phase: 'stopping' | 'stopped' | 'byHand' }
export function eventNow(events: readonly PlannedEvent[], { marks }: EventState, blocking: Blocking, { tick, x, v, door }: MetroSnapshot, isAuto = false): EventMoment | null {
  for (const [i, event] of events.entries()) {
    const mark = marks[i]
    if (!mark || !isLive(mark)) continue
    const past = since(mark, tick)
    switch (event.kind) {
      case 'ahead': {
        const endM = aheadSpans(blocking, tailAt(event, past), event.tailM).at(-1)?.fromM ?? event.tailM
        // 前车走远了就不再提
        if (endM - x > 1500) continue
        return { kind: 'ahead', phase: past < event.clearTicks ? 'waiting' : 'clearing', aheadM: endM - SHORT_M - x }
      }
      case 'slow': return { kind: 'slow', phase: x < event.fromM ? 'coming' : 'inside', aheadM: event.fromM - x, kmh: event.kmh }
      case 'hold': return { kind: 'hold', phase: past < event.releaseTicks ? 'held' : 'released' }
      case 'obstruct': return { kind: 'obstruct', phase: past < event.clearTicks ? 'stuck' : 'free' }
      case 'crowd': if (door.state !== 'open' || door.boarded === 1) continue; return { kind: 'crowd', phase: 'boarding' }
      case 'fault': return { kind: 'fault', phase: !isAuto ? 'byHand' : v > 0 ? 'stopping' : 'stopped' }
    }
  }
  return null
}

/** 结算的一行 */
export interface EventOutcome { readonly kind: EventKind; readonly stop: number; readonly isMet: boolean; readonly faults: number; /** 从开始到过去，秒 */ readonly tookS: number | null }
export const outcomes = (events: readonly PlannedEvent[], { marks }: EventState): EventOutcome[] => events.map(({ kind, stop }, i) => {
  const { startTick = null, doneTick = null, faults = 0 } = marks[i] ?? {}
  return { kind, stop, isMet: startTick !== null, faults, tookS: startTick === null || doneTick === null ? null : (doneTick - startTick) / TICKS_PER_S }
})
