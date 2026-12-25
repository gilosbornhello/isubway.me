import { createRecorder, createSim, restartFromDeparture, score, type Command, type Recorder, type Replay, type Sample, type ScoreCard, type Sim, type SimEvent, type SimOptions, type SimState, type Snapshot } from '../core/index.ts'
import type { Action, ShellAction } from '../input/actions.ts'
import { createMapper, type HandleMotion } from '../input/mapper.ts'
import type { LineData, VehicleData } from '../line/load.ts'
import { createLoop, type FrameView, type Loop, type PauseReason } from './loop.ts'
import type { BestRun, Room, RunRecord, Section, Settings, Store, StoreProblem } from './store.ts'

// 应用控制层：一趟车从开始、暂停、重开到结算存盘。不碰 DOM，画面、声音和界面都经 subscribe 接进来。

const LOAD: SimOptions['load'] = 'AW2'

export interface GameView {
  readonly frame: FrameView
  /** 显示手柄用它：暂停清零后内核还没走步，快照里的是旧值 */
  readonly handle: number
  readonly difficulty: SimOptions['difficulty']
  readonly canRestartSection: boolean
  /** 到终点或失败后才有。没到终点时 isFinished 为 false */
  readonly card: ScoreCard | null
  /** 这趟成绩存下没有；没结束或没到终点为 null */
  readonly saved: boolean | null
  readonly history: History
  readonly problems: readonly StoreProblem[]
}

/** runs 由旧到新，best 是全程的 */
export interface History { readonly runs: readonly RunRecord[]; readonly best: BestRun | null }

export interface GameListener {
  readonly onFrame?: (view: GameView) => void
  readonly onEvents?: (events: readonly SimEvent[], current: Snapshot) => void
  /** view 和 report。暂停由控制层自己处理，report 到这里时已经暂停 */
  readonly onShellAction?: (action: ShellAction) => void
  /** 暂停、继续的当场就通知。切到后台后不再出帧，声音等不到下一次 onFrame */
  readonly onPauseChange?: (pausedBy: PauseReason | null) => void
}

export interface Game {
  /** 返回值用来退订 */
  subscribe(listener: GameListener): () => void
  frame(nowMs: number): void
  press(action: Action, source: string, timeMs: number): boolean
  release(action: Action, source: string, timeMs: number): void
  /** 触屏拉杆、手柄控制器的扳机 */
  move(motion: HandleMotion, timeMs: number): boolean
  /** 画面按钮点一下 */
  tap(action: Action, timeMs: number): void
  pause(): void
  /** 失焦、切到后台：暂停并把手柄清零 */
  interrupt(): void
  resume(): void
  restartTrip(): void
  /** 回到最近一次发车前。还没发过车返回 false */
  restartSection(): boolean
  /** 难度从下一次从头开始生效 */
  changeSettings(settings: Settings): boolean
  dismissProblem(area: StoreProblem['area']): void
  /** 有效的曲线，重开作废的部分已去掉 */
  samples(): readonly Sample[]
  /** 有效的事件，同样去掉了作废的部分 */
  events(): readonly SimEvent[]
  /** 规章档：玩家看过「门关好」灯。只在门锁好、还没发车时有效，管这一次发车 */
  confirmDoors(isConfirmed: boolean): void
  /** 写满了、这一趟没存下时，玩家同意后删掉最旧的成绩再存。dropped 是删了几趟 */
  makeRoom(): { readonly isSaved: boolean; readonly dropped: number }
  readonly settings: Settings
  readonly view: GameView
}

export interface GameOptions {
  readonly line: LineData; readonly vehicle: VehicleData; readonly store: Store; readonly build: string
  /** 界面上有确认按钮时才打开，否则规章档没法发车。只影响规章档 */
  readonly needsDoorConfirmation?: boolean
}

/** 相邻两站之间的一段，从发车到下一站开完门 */
interface Leg { readonly section: Section; readonly best: BestRun }

interface Trip {
  readonly options: SimOptions
  readonly sim: Sim
  readonly recorder: Recorder
  readonly loop: Loop
  /** 从发车存档重开的才有 */
  readonly start: SimState | null
  readonly events: SimEvent[]
  /** 重开点之前的曲线，之后的在 recorder 里 */
  readonly earlierSamples: readonly Sample[]
  /** 已开完的各段，到终点才一起存。重开时，作废的段不带过来 */
  readonly legs: Leg[]
  /** 最近一次发车那一步、还没动车时的真实状态：读入的手柄和已建立的牵引力都原样保留。这一趟还没发过车为 null */
  departure: SimState | null
  canRestartSection: boolean
  card: ScoreCard | null
  saved: boolean | null
}

export function createGame({ line, vehicle, store, build, needsDoorConfirmation = false }: GameOptions): Game {
  const listeners = new Set<GameListener>()
  let areDoorsConfirmed = false
  let announcedPause: PauseReason | null = null
  const whole = { from: 0, to: line.stations.length - 1 }
  let settings = store.loadSettings()
  let history = readHistory()

  const mapper = createMapper({
    onShellAction(action) {
      if (action === 'pause') {
        if (trip.loop.pausedBy === null) pause()
        else resume()
        return
      }
      if (action === 'report') pause()
      for (const listener of listeners) listener.onShellAction?.(action)
    },
  })
  let trip = openTrip({ load: LOAD, difficulty: settings.difficulty, fromStation: whole.from })

  function readHistory(): History {
    return { runs: store.loadRuns(), best: store.loadBest(line.id, whole) }
  }

  function openTrip(options: SimOptions, start: SimState | null = null, events: SimEvent[] = [], earlierSamples: readonly Sample[] = [], legs: Leg[] = []): Trip {
    const sim = createSim(line, vehicle, options, start ?? undefined)
    const recorder = createRecorder({ build, line, vehicle, options }, sim)
    const loop: Loop = createLoop({
      drive: { step: recorder.step, snapshot: sim.snapshot },
      input: { ...mapper, next: (timeMs) => holdUntilConfirmed(mapper.next(timeMs), loop.view.current, options) },
      onEvents: handleEvents,
      onFrame() {
        if (trip.loop !== loop) return // 这一帧里已经重开了
        const view = readView()
        for (const listener of listeners) listener.onFrame?.(view)
      },
    })
    return { options, sim, recorder, loop, start, events, earlierSamples, legs, departure: null, canRestartSection: start !== null, card: null, saved: null }
  }

  function readView(): GameView {
    return {
      frame: trip.loop.view, handle: mapper.handle, difficulty: trip.options.difficulty, canRestartSection: trip.canRestartSection,
      card: trip.card, saved: trip.saved, history, problems: store.problems,
    }
  }

  function handleEvents(events: readonly SimEvent[], current: Snapshot): void {
    trip.events.push(...events)
    for (const event of events) {
      if (event.type === 'departed') noteDeparture()
      if (event.type === 'doorOpened') finishLeg(event.station)
    }
    if (current.phase === 'finished' || current.phase === 'failed') settle()
    openDoorIfEasy(current)
    for (const listener of listeners) listener.onEvents?.(events, current)
  }

  function noteDeparture(): void {
    const { departure } = trip.sim.save()
    trip.departure = departure && { ...departure, departure: null } // 第一步就会发车，那时内核自己重记
    trip.canRestartSection = true
  }

  function finishLeg(to: number): void {
    const { departure: start, recorder, legs } = trip
    if (!start) return
    const section = { from: start.stationIndex, to }
    legs.push({ section, best: { total: totalOf(section, start.tick), start, replay: replayFrom(recorder.finish(), start.tick) } })
  }

  /** 失败的只给成绩，不存。写满时先不删旧成绩，由结算页说明 */
  function settle(): void {
    trip.card = score(trip.events, samples(), line)
    if (trip.card.isFinished) keep(trip.card, { keepsOld: true })
  }

  function keep(card: ScoreCard, room: Room): void {
    const { options, start, recorder } = trip
    const { items, total, medal, isFinished } = card
    trip.saved = store.addRun({
      lineId: line.id, lineHash: line.hash, vehicleId: vehicle.id, vehicleHash: vehicle.hash,
      section: whole, load: options.load, difficulty: options.difficulty, card: { items, total, medal, isFinished },
    }, room)
    // 中途重开过的，录像缺了前段，不能当作整趟
    if (!start || start.stationIndex === whole.from) {
      store.offerBest(whole, { total: totalOf(whole, start?.tick ?? 0), start, replay: recorder.finish() }, room)
    }
    for (const { section, best } of trip.legs) store.offerBest(section, best, room)
    history = readHistory()
  }

  /** 从 startTick 算到现在，只看这几站，好让分数与同一段回放相符。当成一条短线路，站号从 0 数起 */
  function totalOf({ from, to }: Section, startTick: number): number {
    const isOwn = ({ tick }: { readonly tick: number }): boolean => tick >= startTick
    const events = trip.events.filter(isOwn).map((event) => ('station' in event ? { ...event, station: event.station - from } : event))
    return score(events, samples().filter(isOwn), { ...line, stations: line.stations.slice(from, to + 1) }).total
  }

  /** 体验档停准后替玩家按门，见 docs/02 第 7 节。重复按内核会忽略 */
  function openDoorIfEasy({ phase, stop, doors }: Snapshot): void {
    if (trip.options.difficulty !== 'easy' || phase !== 'stopped' || stop.alignment !== 'ok' || doors.state !== 'closed') return
    tap(line.stations[stop.stationIndex]?.doorSide === 'right' ? 'openRight' : 'openLeft', -Infinity) // 下一步就生效
  }

  function samples(): readonly Sample[] {
    return [...trip.earlierSamples, ...trip.recorder.samples]
  }

  function tap(action: Action, timeMs: number): void {
    mapper.press(action, 'tap', timeMs)
    mapper.release(action, 'tap', timeMs)
  }

  function pause(): void {
    trip.loop.pause('player')
    announcePause()
  }

  function resume(): void {
    trip.loop.resume()
    openDoorIfEasy(trip.loop.view.current) // 失焦会清掉还没生效的自动开门
    announcePause()
  }

  function announcePause(): void {
    const { pausedBy } = trip.loop
    if (pausedBy === announcedPause) return
    announcedPause = pausedBy
    for (const listener of listeners) listener.onPauseChange?.(pausedBy)
  }

  /** 规章档没确认就不给牵引。每一步都查：锁门和发车可能在同一帧里 */
  function holdUntilConfirmed(command: Command, { phase }: Snapshot, { difficulty }: SimOptions): Command {
    if (!needsDoorConfirmation || difficulty !== 'rules') return command
    if (phase === 'dwell' || phase === 'stopped') areDoorsConfirmed = false
    return phase === 'readyToDepart' && !areDoorsConfirmed && command.handle > 0 ? { ...command, handle: 0 } : command
  }

  /** 先停旧循环：可能正在它的某一步里。输入也随之清零 */
  function replaceTrip(open: () => Trip): void {
    trip.loop.pause('interrupted')
    areDoorsConfirmed = false
    trip = open()
    mapper.resume()
    announcePause()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    frame: (nowMs) => trip.loop.frame(nowMs),
    press: mapper.press,
    release: mapper.release,
    move: mapper.move,
    tap, pause, resume, samples,
    events: () => [...trip.events],
    confirmDoors(isConfirmed) {
      areDoorsConfirmed = isConfirmed && trip.loop.view.current.phase === 'readyToDepart'
    },
    makeRoom() {
      const { card, saved } = trip, before = store.loadRuns().length
      if (card?.isFinished && saved === false) keep(card, {})
      return { isSaved: trip.saved === true, dropped: trip.saved ? Math.max(0, before + 1 - history.runs.length) : 0 }
    },
    interrupt() {
      trip.loop.pause('interrupted')
      announcePause()
    },
    restartTrip: () => replaceTrip(() => openTrip({ load: LOAD, difficulty: settings.difficulty, fromStation: whole.from })),
    restartSection() {
      const start = restartFromDeparture(trip.sim.save())
      if (!start) return false
      const isKept = ({ tick }: { readonly tick: number }): boolean => tick < start.tick
      const { options, events } = trip
      const earlier = samples().filter(isKept)
      const legs = trip.legs.filter(({ best }) => best.replay.finalTick <= start.tick)
      replaceTrip(() => openTrip(options, start, events.filter(isKept), earlier, legs))
      return true
    },
    changeSettings(next) {
      settings = next
      return store.saveSettings(next)
    },
    dismissProblem: store.dismiss,
    get settings() { return settings },
    get view() { return readView() },
  }
}

/** 去掉 fromTick 之前的录像。那时已按着的手柄等并成第一条，否则从中间放会少了它们 */
function replayFrom(replay: Replay, fromTick: number): Replay {
  const held = replay.commands.filter(([tick]) => tick <= fromTick).reduce<Partial<Command>>((merged, [, change]) => ({ ...merged, ...change }), {})
  return { ...replay, commands: [[fromTick, held], ...replay.commands.filter(([tick]) => tick > fromTick)] }
}
