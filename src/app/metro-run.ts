import type { MetroTape, TapeTurn } from '../core/metro-tape.ts'
import { createMetroSim, type MetroCommand, type MetroEvent, type MetroRules, type MetroSide, type MetroSim, type MetroSnapshot, type MetroState, type MetroWorld } from '../core/metro.ts'
import { actionFor, DEFAULT_BINDINGS, type Action, type Bindings } from '../input/actions.ts'
import { createMapper, type HandleMotion } from '../input/mapper.ts'
import { METRO_RULES, type TripPlan } from '../line/metro-drive.ts'
import type { MetroVisit } from '../world/metro-crowd.ts'
import type { AutoPilot } from './metro-auto-run.ts'
import type { LimitMark, LimitWatch } from './metro-limits-run.ts'

// 正在开的这一趟：固定步长推进仿真，收按键，管暂停和重开。不碰页面和画面，时刻由外面给。

const STEP_MS = 20
/** 卡顿后最多补这么久，多出的丢掉 */
const MAX_FRAME_MS = 250

/** 比三站任务多一个 G：开关辅助进站。开门的两个键平时一样，自己选开门侧时才分左右 */
export const METRO_BINDINGS: Bindings = { ...DEFAULT_BINDINGS, requestOverride: ['KeyG'], horn: [] }
/** 玩家改过的键位。没给辅助进站另配键、G 又空着，就还用 G */
export function metroBindings(bindings: Bindings): Bindings {
  const own = { ...bindings, horn: [] }
  return own.requestOverride.length > 0 || actionFor(own, 'KeyG') ? own : { ...own, requestOverride: ['KeyG'] }
}

export type MetroPause = 'player' | 'interrupted'
/** 自己离站的流水，只往后加：前车照它让路。closing 开始关门，reopened 又开了，closed 关好，passed 没停就过去了 */
export interface LeaveNote { readonly kind: 'closing' | 'reopened' | 'closed' | 'passed'; readonly stop: number; readonly timeS: number }
export interface TripTally { readonly served: number; readonly skipped: readonly number[] }
export interface MetroRunOptions {
  readonly plan: TripPlan
  /** 这列车的动力、制动和上限。不给就按统一的示意值 */
  readonly rules?: MetroRules
  /** 与 plan.stations 一一对应，null 是没有资料。不给就不分侧 */
  readonly sides?: readonly (MetroSide | null)[]
  /** 自己选开门侧：Q 左、E 右。不选就两个键都开对的一侧 */
  readonly choosesSide?: boolean
  readonly assist: boolean
  /** 照这条线平时的方式开时才有 */
  readonly pilot?: AutoPilot | undefined
  /** 看着限速的人，见 metro-limits-run.ts。不给就没有限速这回事 */
  readonly watch?: LimitWatch
  /** 录下每一步送进去的指令，回看和接着开都靠它。不给就不录 */
  readonly tape?: MetroTape
  /** 雨天的黏着、哪一站人多。不给就都没有 */
  readonly world?: MetroWorld
  /** 从哪里开始，每次从头再开都现问一次。不给就停在第一站、门开着 */
  readonly begins?: () => MetroState
  readonly onEvent: (event: MetroEvent) => void
  /** 每走一步、事件之后。记曲线用，不要在里面改动这一趟 */
  readonly onStep?: (now: MetroSnapshot, handle: number, isAuto: boolean) => void
  readonly onPause: (pausedBy: MetroPause | null) => void
  readonly onView: () => void
  readonly onAssist: (assist: boolean) => void
  /** 按了挑错。暂停由外面做 */
  readonly onReport?: () => void
}
export interface MetroRun {
  readonly plan: TripPlan
  readonly now: MetroSnapshot
  readonly handle: number
  readonly assist: boolean
  readonly pausedBy: MetroPause | null
  readonly tally: TripTally
  /** 开过门的每一次停站，站台上的人照它走动。没有新动作时是同一个数组 */
  readonly visits: readonly MetroVisit[]
  readonly leaves: readonly LeaveNote[]
  /** 有上一站的发车点可以回 */
  readonly canSection: boolean
  /** 插值后的里程、车门开度和正在动的那一侧，画面用。侧为 null 时开着的门不分侧 */
  motion(): { readonly x: number; /** 和里程对得上的那一刻，别的车照它摆 */ readonly timeS: number; readonly doorProgress: number; readonly doorSide: MetroSide | null }
  press(action: Action, source: string, timeMs: number): boolean
  release(action: Action, source: string, timeMs: number): void
  move(motion: HandleMotion, timeMs: number): boolean
  frame(nowMs: number): void
  pause(by: MetroPause): void
  resume(): void
  restartTrip(): void
  /** 回到最近一次关好门、准备发车的时候 */
  restartSection(): void
  save(): MetroState
  hash(): string
  /** 照录带一口气走到底，不等时间。事件和 onStep 照常报。刚创建时用，录带自己不再录 */
  catchUp(turns: Iterable<TapeTurn>): void
}

export function createMetroRun({ plan, rules = METRO_RULES, sides, choosesSide = false, assist: isAssisted, pilot, watch, tape, world, begins, onEvent, onStep, onPause, onView, onAssist, onReport }: MetroRunOptions): MetroRun {
  const { stopsM } = plan
  let sim: MetroSim = createMetroSim(stopsM, rules, begins?.(), sides, world), now = sim.snapshot(), before = now
  let assist = isAssisted, pausedBy: MetroPause | null = null, waitingMs = 0, lastMs: number | null = null
  /** 开局门就开着 */
  const setOut = (): readonly MetroVisit[] => [{ frontM: now.x, side: now.door.side, alignS: now.timeS - rules.doorOpenS, openS: now.timeS, closeS: null, isStart: true }]
  let visits = setOut(), leaves: readonly LeaveNote[] = []
  let tally: TripTally = { served: 0, skipped: [] }, section: { readonly state: MetroState; readonly tally: TripTally; readonly visits: readonly MetroVisit[]; readonly leaves: readonly LeaveNote[]; readonly watched: LimitMark | null } | null = null
  const mapper = createMapper({
    onShellAction(action) {
      if (action === 'view') { if (pausedBy === null) onView() } else if (action === 'pause') { if (pausedBy === null) pause('player'); else resume() } else if (action === 'report') onReport?.()
    },
  })

  function pause(by: MetroPause): void {
    if (now.finished) return
    if (by === 'interrupted') mapper.reset()
    else mapper.suspend()
    waitingMs = 0
    lastMs = null
    before = now
    if (pausedBy !== null) return
    pausedBy = by
    onPause(by)
  }
  function resume(): void {
    if (pausedBy === null) return
    pausedBy = null
    mapper.resume()
    onPause(null)
  }

  function step(timeMs: number): void {
    const wasHandle = mapper.handle, { handle, emergency, creep, door } = mapper.next(timeMs)
    const command: MetroCommand = { handle, emergency, creep, assist, door: door === 'openLeft' || door === 'openRight' ? (choosesSide ? door : 'open') : door === 'close' ? 'close' : 'none' }
    const given = pilot?.step({ timeMs, command, wasHandle, now, drive: sim.save().drive }) ?? command
    if (pilot?.isOn) mapper.take(given.handle)
    const isAuto = pilot?.isOn ?? false
    tape?.add(given, isAuto)
    drive(given, isAuto)
  }
  /** 指令定了以后的那一半。录带重放只走这一半 */
  function drive(given: MetroCommand, isAuto: boolean): void {
    // 限速最后把关：自动司机给的指令也要过这一道
    const events = sim.step(watch?.before(given, now, isAuto) ?? given)
    before = now
    now = sim.snapshot()
    watch?.after(before, now, events, given.handle)
    noteDoors(before.door.state, now)
    noteLeaves(before, now)
    for (const event of events) {
      if (event.type === 'doorOpened') tally = { ...tally, served: tally.served + 1 }
      if (event.type === 'skipped') leaves = [...leaves, { kind: 'passed', stop: event.stop, timeS: now.timeS }]
      if (event.type === 'skipped') tally = { ...tally, skipped: [...tally.skipped, event.stop] }
      if (event.type === 'doorClosed') section = { state: sim.save(), tally, visits, leaves, watched: watch?.mark() ?? null }
      onEvent(event)
    }
    onStep?.(now, given.handle, isAuto)
  }

  /** 门的状态变了就记一笔。只看，不影响仿真 */
  function noteDoors(was: MetroSnapshot['door']['state'], { x, timeS, door: { state, side } }: MetroSnapshot): void {
    const last = visits.at(-1)
    if (state === was) return
    // 夹了东西重新打开的，仍是同一次停站
    if (state === 'opening' && was === 'closing' && last) visits = [...visits.slice(0, -1), { ...last, closeS: null }]
    else if (state === 'opening') visits = [...visits, { frontM: x, side, alignS: timeS, openS: null, closeS: null }]
    else if (last && state === 'open' && last.openS === null) visits = [...visits.slice(0, -1), { ...last, openS: timeS }]
    else if (last && state === 'closing') visits = [...visits.slice(0, -1), { ...last, closeS: timeS }]
  }

  function noteLeaves({ door: { state: was }, stop: { index: stop } }: MetroSnapshot, { door: { state }, timeS }: MetroSnapshot): void {
    if (state === was) return
    const kind = state === 'closing' ? 'closing' : was !== 'closing' ? null : state === 'closed' ? 'closed' : 'reopened'
    if (kind) leaves = [...leaves, { kind, stop, timeS }]
  }

  function restart(state?: MetroState): void {
    sim = createMetroSim(stopsM, rules, state, sides, world)
    now = before = sim.snapshot()
    tape?.cut(now.tick)
    waitingMs = 0
    lastMs = null
    mapper.reset()
    if (pausedBy === null) { mapper.resume(); return }
    resume()
  }

  return {
    plan,
    get now() { return now },
    get handle() { return mapper.handle },
    get assist() { return assist },
    get pausedBy() { return pausedBy },
    get tally() { return tally },
    get visits() { return visits },
    get leaves() { return leaves },
    get canSection() { return section !== null },
    motion() {
      const t = pausedBy === null ? waitingMs / STEP_MS : 1
      // 停下的那一步不再补，与三站的 interpolate 相同
      return { x: now.v === 0 ? now.x : before.x + (now.x - before.x) * t, timeS: before.timeS + (now.timeS - before.timeS) * t, doorProgress: before.door.progress + (now.door.progress - before.door.progress) * t, doorSide: now.door.side ?? before.door.side }
    },
    press(action, source, timeMs) {
      if (now.finished) return false
      if (action === 'releaseEmergency') return mapper.press('pause', source, timeMs) // 台面上那颗键是暂停
      if (action !== 'requestOverride') return mapper.press(action, source, timeMs)
      if (pausedBy !== null) return false
      assist = !assist
      onAssist(assist)
      return true
    },
    release: mapper.release,
    move: (motion, timeMs) => !now.finished && mapper.move(motion, timeMs),
    frame(nowMs) {
      if (pausedBy !== null || now.finished) return
      waitingMs += Math.max(0, Math.min(nowMs - (lastMs ?? nowMs), MAX_FRAME_MS))
      lastMs = nowMs
      // 事件里可能暂停或结束，循环随之停下
      while (waitingMs >= STEP_MS && pausedBy === null && !now.finished) {
        waitingMs -= STEP_MS
        step(nowMs - waitingMs)
      }
    },
    pause, resume,
    restartTrip() {
      tally = { served: 0, skipped: [] }
      section = null
      watch?.rewind(null)
      restart(begins?.())
      pilot?.rewind(now, true)
      visits = setOut()
      leaves = []
    },
    restartSection() {
      if (!section) return
      tally = section.tally
      visits = section.visits
      leaves = section.leaves
      watch?.rewind(section.watched)
      restart(section.state)
      pilot?.rewind(now, false)
    },
    save: () => sim.save(),
    hash: () => sim.hash(),
    catchUp(turns) {
      for (const { command, isAuto } of turns) {
        if (now.finished) break
        assist = command.assist
        drive(command, isAuto)
      }
      before = now
    },
  }
}
