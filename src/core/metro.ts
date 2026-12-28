import { fnv1a64 } from './hash.ts'
import { eddyStopM, emergencyOf, helpOf, liftStep, powerOf, resistOf, type Glide } from './metro-glide.ts'
import { gripped, type Grip, type Slip } from './metro-grip.ts'

// 全网驾驶的仿真：一维、平道、20 ms 一步，与三站任务的内核互不相干。
// 用的是统一的游戏参数，不含任何线路的限速和信号。各站开哪一侧由调用方给，不给就不分侧。
// 里程沿这一趟单调增加，环线由调用方展开，所以这里不必知道什么是环线。

const STEP_S = 0.02
const HANDLE_FULL = 1000
/** 牵引在快到上限的这一小段里收住，m/s */
const TOP_FADE_MS = 0.8
/** 慢速对位的加减速度 */
const CREEP_MS2 = 0.6
/** 离停车点这么近就算对上，不再挪 */
const ON_MARK_M = 0.05
/** 门关到这么多时碰到夹着的东西 */
const BLOCKED_AT = 0.6

export interface MetroRules {
  readonly topSpeedMs: number
  readonly startAccelMs2: number
  readonly fullForceToMs: number
  readonly serviceBrakeMs2: number
  readonly emergencyBrakeMs2: number
  readonly jerkMs3: number
  readonly rollingMs2: number
  readonly dragAtTopMs2: number
  readonly alignM: number
  readonly recoverM: number
  readonly creepMs: number
  readonly doorOpenS: number
  readonly doorCloseS: number
  readonly boardS: number
  /** 要制动出这么大的力，辅助进站就接手。磁浮的阻力不算在内，见 needMs2 */
  readonly assistMs2: number
  readonly adviseMs2: number
  readonly endMarginM: number
  /** 磁浮车才有。有了它，阻力和紧急制动照表算，先浮起来才走得动 */
  readonly glide?: Glide
}

/** 按行车方向分左右。both 是两侧一起开 */
export type MetroSide = 'left' | 'right' | 'both'

export interface MetroCommand {
  /** 整数，-1000..1000，正为牵引 */
  readonly handle: number
  readonly emergency: boolean
  /** 按住慢速对位 */
  readonly creep: boolean
  /** 边沿，只在一步里不为 none。open 由系统开对的一侧，openLeft、openRight 是自己选的一侧 */
  readonly door: 'none' | 'open' | 'openLeft' | 'openRight' | 'close'
  /** 辅助进站开着 */
  readonly assist: boolean
  /** 门里夹着东西，关到一半会自己再打开 */
  readonly blocked?: boolean
}

/** 这一趟另外的情形。不给就什么都没有，结果与以前逐位相同 */
export interface MetroWorld {
  /** 雨天的黏着 */
  readonly grip?: Grip
  /** 第几站上下客多花几步 */
  extraBoardTicks?(stop: number): number
  /** 第几站的站台门，停偏多少米以内才开。没有站台门的是 null */
  gateM?(stop: number): number | null
}

export type MetroDoor = 'closed' | 'opening' | 'open' | 'closing'
export type DoorRefusal = 'moving' | 'short' | 'over' | 'away' | 'boarding' | 'closed'
/** stop 是这一趟里第几站，从 0 数起 */
export type MetroEvent =
  | { readonly type: 'departed' | 'doorOpened' | 'doorClosed' | 'skipped' | 'endBrake' | 'finished' | 'doorBlocked'; readonly tick: number; readonly stop: number }
  | { readonly type: 'arrived'; readonly tick: number; readonly stop: number; readonly errorM: number }
  | { readonly type: 'doorRefused'; readonly tick: number; readonly stop: number; readonly reason: DoorRefusal }
  /** side 是站台在的那一侧 */
  | { readonly type: 'doorRefused'; readonly tick: number; readonly stop: number; readonly reason: 'wrongSide'; readonly side: MetroSide }

/** 可 JSON 往返 */
export interface MetroState {
  readonly tick: number
  readonly x: number
  /** 只有慢速对位时会是负的 */
  readonly v: number
  /** 动力和制动给出的加速度，不含阻力 */
  readonly drive: number
  /** 正停着的站；关好门之后就是下一站 */
  readonly stop: number
  readonly door: MetroDoor
  readonly doorTicks: number
  /** 没关好的是哪一侧。关好了，或这一站的侧没有资料又没指明，都是 null */
  readonly opened: MetroSide | null
  readonly boardTicks: number
  readonly emergency: boolean
  readonly creeping: boolean
  readonly assisting: boolean
  /** 手柄要先回到 0 或制动，牵引才有用 */
  readonly needNeutral: boolean
  readonly finished: boolean
  /** 夹到东西正在重新打开，开好了不用再等上下客。没有时不写这一项，旧的哈希才不变 */
  readonly reopening?: true
  /** 磁浮车浮起了几成，0 是落在滑橇上。别的车不写，旧的哈希才不变 */
  readonly lift?: number
}

export interface MetroSnapshot {
  readonly tick: number
  readonly timeS: number
  readonly x: number
  readonly v: number
  readonly door: { readonly state: MetroDoor; /** 1 为全开 */ readonly progress: number; readonly locked: boolean; /** 见 MetroState.opened */ readonly side: MetroSide | null; /** 上下客走了多少，1 为可以关门 */ readonly boarded: number }
  readonly stop: { readonly index: number; readonly isLast: boolean; /** 站在前方为正，冲过为负 */ readonly distanceM: number; readonly alignment: 'away' | 'short' | 'ok' | 'over' }
  /** 现在开始匀减速，正好停在站上要多大的减速度。站在后方时为 0。磁浮车扣掉了自己的阻力，是制动该出的那份；负的就是滑不到站 */
  readonly needMs2: number
  readonly shouldBrake: boolean
  readonly emergency: boolean
  readonly creeping: boolean
  readonly assisting: boolean
  readonly needNeutral: boolean
  readonly isBraking: boolean
  readonly finished: boolean
  /** 这一趟走了多少，0..1 */
  readonly progress: number
  /** 只有雨天才有：空转、滑行，或没有打滑 */
  readonly slip?: Slip | null
  /** 只有磁浮车才有，见 MetroState */
  readonly lift?: number
}

export interface MetroSim {
  step(command: MetroCommand): readonly MetroEvent[]
  snapshot(): MetroSnapshot
  save(): MetroState
  hash(): string
}

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value))
const ticksOf = (seconds: number): number => Math.round(seconds / STEP_S)

/** 停在第一站，那一侧的门开着，随时可以关 */
export function startOf(stopsM: readonly number[], opened: MetroSide | null = null): MetroState {
  const [x] = stopsM
  if (x === undefined) throw new RangeError('这一趟没有站')
  return {
    tick: 0, x, v: 0, drive: 0, stop: 0, door: 'open', doorTicks: 0, opened, boardTicks: Number.MAX_SAFE_INTEGER,
    emergency: false, creeping: false, assisting: false, needNeutral: false, finished: false,
  }
}

/** stopsM 递增，至少两站。sides 与 stopsM 一一对应，null 是没有资料，按哪侧都行 */
export function createMetroSim(stopsM: readonly number[], rules: MetroRules, from?: MetroState, sides?: readonly (MetroSide | null)[], world: MetroWorld = {}): MetroSim {
  if (stopsM.length < 2 || stopsM.some((m, i) => !Number.isFinite(m) || (i > 0 && m <= (stopsM[i - 1] ?? Infinity)))) throw new RangeError('站的里程要递增，至少两站')
  if (sides && sides.length !== stopsM.length) throw new RangeError('每一站都要写开门侧，没有资料写 null')
  const lastStop = stopsM.length - 1, firstM = stopsM[0] ?? 0, lastM = stopsM[lastStop] ?? 0
  const openTicks = ticksOf(rules.doorOpenS), closeTicks = ticksOf(rules.doorCloseS), boardTicks = ticksOf(rules.boardS)
  const { grip } = world, { glide } = rules, boardFor = (stop: number): number => boardTicks + (world.extraBoardTicks?.(stop) ?? 0)
  let state = from ?? startOf(stopsM, sides?.[0])
  const targetM = (index: number): number => stopsM[index] ?? lastM
  const distanceOf = ({ x, stop }: MetroState): number => targetM(stop) - x
  const needOf = ({ v }: MetroState, distanceM: number): number => (v > 0 && distanceM > 0 ? v * v / (2 * distanceM) - helpOf(rules, v) : 0)

  /** 站台门对不上就没有人上下，门开好了随时能关。最后一站照旧等，到时间就算开完 */
  const isShutOut = (now: MetroState): boolean => now.stop !== lastStop && Math.abs(distanceOf(now)) > (world.gateM?.(now.stop) ?? Infinity)

  function doorStep(now: MetroState, { door: request, blocked = false }: MetroCommand, events: MetroEvent[]): MetroState {
    const { tick, stop, door, doorTicks } = now
    const refuse = (reason: DoorRefusal): MetroState => { events.push({ type: 'doorRefused', tick, stop, reason }); return now }
    if (door === 'opening') {
      if (now.lift) return now // 磁浮车先落稳再开门
      if (doorTicks + 1 < openTicks) return { ...now, doorTicks: doorTicks + 1 }
      if (now.reopening) {
        const { reopening: _, ...rest } = now
        return { ...rest, door: 'open', doorTicks: 0 }
      }
      events.push({ type: 'doorOpened', tick, stop })
      return { ...now, door: 'open', doorTicks: 0, boardTicks: 0 }
    }
    if (door === 'closing') {
      if (blocked && doorTicks + 1 >= closeTicks * BLOCKED_AT) {
        events.push({ type: 'doorBlocked', tick, stop })
        return { ...now, door: 'opening', doorTicks: Math.round((1 - (doorTicks + 1) / closeTicks) * openTicks), reopening: true }
      }
      if (doorTicks + 1 < closeTicks) return { ...now, doorTicks: doorTicks + 1 }
      events.push({ type: 'doorClosed', tick, stop })
      return { ...now, door: 'closed', doorTicks: 0, opened: null, stop: stop + 1 }
    }
    if (door === 'open') {
      const boarded = now.boardTicks >= boardFor(stop) || isShutOut(now), next = boarded ? now : { ...now, boardTicks: now.boardTicks + 1 }
      if (stop === lastStop && boarded) {
        events.push({ type: 'finished', tick, stop })
        return { ...next, finished: true }
      }
      if (request !== 'close') return next
      return boarded ? { ...next, door: 'closing', doorTicks: 0 } : refuse('boarding')
    }
    if (request === 'close') return refuse('closed')
    if (request === 'none') return now
    if (now.v !== 0) return refuse('moving')
    const distanceM = distanceOf(now), awayM = Math.abs(distanceM)
    if (awayM > rules.recoverM) return refuse('away')
    if (awayM > rules.alignM) return refuse(distanceM > 0 ? 'short' : 'over')
    const side = sides?.[stop] ?? null, picked = request === 'openLeft' ? 'left' : request === 'openRight' ? 'right' : null
    if (picked && side && side !== 'both' && side !== picked) {
      events.push({ type: 'doorRefused', tick, stop, reason: 'wrongSide', side })
      return now
    }
    return { ...now, door: 'opening', doorTicks: 0, opened: side ?? picked, drive: 0 }
  }

  /** 慢速对位：朝停车点慢慢挪，到了自己停；松手也停 */
  function creepStep(now: MetroState, isHeld: boolean): MetroState {
    const distanceM = distanceOf(now), awayM = Math.abs(distanceM), direction = distanceM < 0 ? -1 : 1
    const wanted = isHeld && awayM > ON_MARK_M ? direction * Math.min(rules.creepMs, Math.sqrt(2 * CREEP_MS2 * 0.7 * awayM)) : 0
    const v = now.v + clamp(wanted - now.v, -CREEP_MS2 * STEP_S, CREEP_MS2 * STEP_S), moveM = (now.v + v) / 2 * STEP_S
    const isThere = awayM <= ON_MARK_M || (moveM * direction >= awayM)
    if (isHeld && isThere) return { ...now, x: targetM(now.stop), v: 0, drive: 0, creeping: false }
    return { ...now, x: now.x + moveM, v, drive: 0, creeping: v !== 0 || (isHeld && !isThere) }
  }

  function wantedDrive(now: MetroState, handle: number): number {
    if (now.emergency) return -emergencyOf(rules, now.v)
    const ratio = handle / HANDLE_FULL
    if (ratio > 0) {
      if (now.door !== 'closed' || now.needNeutral || now.assisting) return 0
      return ratio * rules.startAccelMs2 * powerOf(rules, now.v) * clamp((rules.topSpeedMs - now.v) / TOP_FADE_MS, 0, 1)
    }
    return ratio * rules.serviceBrakeMs2
  }

  function driveStep(now: MetroState, handle: number, needMs2: number): MetroState {
    const byHand = wantedDrive(now, handle), wanted = now.assisting && !now.emergency ? Math.min(byHand, -Math.min(needMs2, rules.serviceBrakeMs2)) : byHand
    const change = rules.jerkMs3 * STEP_S, drive = now.emergency ? wanted : now.drive + clamp(wanted - now.drive, -change, change)
    const resist = resistOf(rules, now.v)
    if (now.v === 0 && drive <= resist) return { ...now, drive }
    const a = (grip && now.v !== 0 ? gripped(grip, now.x, drive).driveMs2 : drive) - resist, v = now.v + a * STEP_S
    // 步内会停下时直接求停在哪里，停车点不受步长影响
    if (v <= 0) return { ...now, x: now.x + now.v * now.v / (-2 * a), v: 0, drive: 0 }
    return { ...now, x: now.x + (now.v + v) / 2 * STEP_S, v, drive }
  }

  const moveStep = (now: MetroState, { handle, creep }: MetroCommand): MetroState => (now.creeping ? creepStep(now, creep) : driveStep(now, handle, needOf(now, distanceOf(now))))
  /** 磁浮车：要走先浮起来，没浮到位推了手柄也不动；停稳了、不推了就落下去 */
  function glideStep(own: Glide, now: MetroState, command: MetroCommand): MetroState {
    const { lift = 0, v, door, creeping, needNeutral } = now, isUp = v !== 0 || (door === 'closed' && (creeping || (command.handle > 0 && !needNeutral))), next = { ...now, lift: v !== 0 ? 1 : liftStep(own, lift, isUp) }
    return v === 0 && next.lift < 1 ? { ...next, drive: 0 } : moveStep(next, command)
  }

  /** 手柄、紧急制动、辅助进站这些锁定，在动之前先定好 */
  function interlock(now: MetroState, { handle, emergency, assist, creep }: MetroCommand, events: MetroEvent[]): MetroState {
    const distanceM = distanceOf(now), needMs2 = needOf(now, distanceM), isLast = now.stop === lastStop
    const stopsAt = grip ? -gripped(grip, now.x, -rules.emergencyBrakeMs2).driveMs2 : rules.emergencyBrakeMs2, stopM = glide && now.v > 0 ? eddyStopM(glide, now.v) : now.v * now.v / (2 * stopsAt)
    let next = now
    const isTooLate = isLast && now.v > 0 && !now.creeping && !now.emergency && stopM >= distanceM + rules.endMarginM
    if (isTooLate) events.push({ type: 'endBrake', tick: now.tick, stop: now.stop })
    if ((emergency && now.v !== 0) || isTooLate) next = { ...next, emergency: true, creeping: false, assisting: false, needNeutral: true }
    if (next.emergency && next.v === 0) next = { ...next, emergency: false, drive: 0, needNeutral: true }
    if (next.door !== 'closed' && handle > 0) next = { ...next, needNeutral: true }
    if (next.needNeutral && !next.emergency && handle <= 0) next = { ...next, needNeutral: false }
    const canAssist = assist && !next.emergency && !next.creeping && next.v > 0 && distanceM > 0
    if (next.assisting && !canAssist) next = { ...next, assisting: false, needNeutral: handle > 0 }
    else if (canAssist && needMs2 >= rules.assistMs2) next = { ...next, assisting: true }
    if (!next.creeping && creep && next.v === 0 && next.door === 'closed' && handle <= 0 && Math.abs(distanceM) <= rules.recoverM && Math.abs(distanceM) > ON_MARK_M) next = { ...next, creeping: true }
    return next
  }

  /** 动过之后：离站、停在站上、开过了站 */
  function noteMotion(before: MetroState, now: MetroState, events: MetroEvent[]): MetroState {
    const { tick } = now, distanceM = distanceOf(now)
    if (before.v === 0 && now.v !== 0 && !now.creeping && distanceM > rules.recoverM) events.push({ type: 'departed', tick, stop: Math.max(0, now.stop - 1) })
    if (before.v !== 0 && now.v === 0 && Math.abs(distanceM) <= rules.recoverM) events.push({ type: 'arrived', tick, stop: now.stop, errorM: -distanceM })
    if (now.stop < lastStop && now.door === 'closed' && -distanceM > rules.recoverM) {
      events.push({ type: 'skipped', tick, stop: now.stop })
      return { ...now, stop: now.stop + 1, assisting: false }
    }
    return now
  }

  return {
    step(command) {
      const { handle } = command
      if (!Number.isInteger(handle) || Math.abs(handle) > HANDLE_FULL) throw new RangeError(`手柄值无效：${handle}`)
      if (state.finished) return []
      const events: MetroEvent[] = [], ready = interlock(doorStep(state, command, events), command, events)
      const went = glide ? glideStep(glide, ready, command) : moveStep(ready, command)
      // 辅助停稳的那一刻就锁住：推着的手柄先回零，车才会再走
      const moved = went.assisting && went.v === 0 ? { ...went, assisting: false, needNeutral: true } : went
      state = { ...noteMotion(state, moved, events), tick: state.tick + 1 }
      return events
    },
    snapshot() {
      const { tick, x, v, stop, door, doorTicks, emergency, creeping, assisting, needNeutral, finished, drive } = state
      const distanceM = distanceOf(state), awayM = Math.abs(distanceM), needMs2 = needOf(state, distanceM)
      const progress = { closed: 0, opening: doorTicks / openTicks, open: 1, closing: 1 - doorTicks / closeTicks }[door]
      return {
        tick, timeS: tick * STEP_S, x, v, needMs2, emergency, creeping, assisting, needNeutral, finished,
        door: { state: door, progress, locked: door === 'closed', side: state.opened, boarded: door !== 'open' ? 0 : isShutOut(state) ? 1 : Math.min(1, state.boardTicks / boardFor(stop)) },
        stop: { index: stop, isLast: stop === lastStop, distanceM, alignment: awayM <= rules.alignM ? 'ok' : awayM > rules.recoverM ? 'away' : distanceM > 0 ? 'short' : 'over' },
        shouldBrake: !creeping && needMs2 >= rules.adviseMs2, isBraking: v !== 0 && drive < 0,
        progress: clamp((x - firstM) / (lastM - firstM), 0, 1),
        ...(grip && { slip: v > 0 ? gripped(grip, x, drive).slip : null }), ...(glide && { lift: state.lift ?? 0 }),
      }
    },
    save: () => state,
    hash() {
      const { door, opened, ...rest } = state, values = [...Object.values(rest).map(Number), ['closed', 'opening', 'open', 'closing'].indexOf(door), [null, 'left', 'right', 'both'].indexOf(opened)]
      return fnv1a64(new Uint8Array(Float64Array.from(values, (value) => value + 0).buffer))
    },
  }
}
