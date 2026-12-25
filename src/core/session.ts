import { ATC_START, codeAt, createBlocks, readAtc, stepAtc, toDriveInput, type Blocks } from './atc.ts'
import { advanceDoors, DOORS_CLOSING, DOORS_OPEN, DOORS_OPENING, doorProgress, judgeOpening } from './doors.ts'
import { electricBrakeShare, stepTrain } from './dynamics.ts'
import { hashState } from './hash.ts'
import { createTrack, type Track } from './track.ts'
import type { Alignment, AtcInput, Command, MarkerM, Phase, RouteSpec, Sim, SimEvent, SimOptions, SimProgress, SimState, Snapshot, StationSpec, VehicleSpec } from './types.ts'
import { msToKmh } from './units.ts'
import { createTrain, maxTractionKN, type Train } from './vehicle.ts'

// 一趟车的流程，规则见 docs/02 第 7 节。每步顺序：车门 → 慢速前行 → 信号 → 列车 → 进站判断。

const TICKS_PER_S = 50
const HANDLE_FULL_BRAKE = -1000
const PLATFORM_BEHIND_M = 187
const OVERRUN_LIMIT_M = 1.5
/** 里程约一万米，相减会带来 1e-12 m 量级的误差，不能让它左右边界 */
const TOLERANCE_M = 1e-9
const EMERGENCY_LIMIT = 3
const MARKERS: readonly MarkerM[] = [350, 150, 25, 8]
/** 第一版玩法里没有前车 */
const NO_TRAIN_AHEAD = null

const NEXT_PHASES: Readonly<Record<Phase, readonly Phase[]>> = {
  dwell: ['readyToDepart', 'failed'],
  readyToDepart: ['running', 'failed'],
  running: ['stopped', 'failed'],
  stopped: ['running', 'dwell', 'finished', 'failed'],
  finished: [],
  failed: [],
}

interface World {
  readonly stations: readonly StationSpec[]
  /** 与 stations 对应，从上一站到本站的计划运行秒数；第一站没有 */
  readonly runS: readonly (number | null)[]
  readonly markers: readonly MarkerM[]
  readonly stopToleranceM: number
  readonly originStation: number
  readonly blocks: Blocks
  readonly track: Track
  readonly train: Train
}

export function createSim(route: RouteSpec, vehicle: VehicleSpec, options: SimOptions, state?: SimState): Sim {
  const world = createWorld(route, vehicle, options)
  let current = state ? copyState(state) : startState(world)
  return {
    step(command) {
      if (isTerminal(current.phase)) return []
      const events: SimEvent[] = []
      current = advance(current, command, world, events)
      return events
    },
    snapshot: () => readSnapshot(current, world),
    save: () => copyState(current),
    hash: () => hashState(current),
  }
}

/** 重开本区间：上一站发车前一刻，静止、手柄 0。步号也退回，所以 tick 不小于它的事件和采样都要丢掉。没发过车返回 null */
export function restartFromDeparture({ departure }: SimState): SimState | null {
  if (!departure) return null
  const ready: SimProgress = { ...departure, handle: 0, train: { x: departure.train.x, v: 0, a: 0, forceKN: 0 } }
  return copyState({ ...ready, departure: ready })
}

function createWorld(route: RouteSpec, vehicle: VehicleSpec, { load, fromStation }: SimOptions): World {
  const { stations, timetable, stopToleranceM } = route
  if (!Number.isInteger(fromStation) || fromStation < 0 || fromStation >= stations.length - 1) {
    throw new RangeError(`不能从这一站出发：${fromStation}`)
  }
  const runS = stations.map(({ id }, i) => {
    const from = stations[i - 1]
    if (!from) return null
    const run = timetable.find((item) => item.from === from.id && item.to === id)
    if (!run) throw new RangeError(`时刻表缺少 ${from.id} 至 ${id}`)
    return run.runS
  })
  const markers = route.stationMarkersM.map((distanceM) => {
    const known = MARKERS.find((marker) => marker === distanceM)
    if (known === undefined) throw new RangeError(`不认识的站前标：${distanceM}`)
    return known
  })
  return {
    stations, runS, markers, stopToleranceM, originStation: fromStation,
    blocks: createBlocks(route.blocks), track: createTrack(route), train: createTrain(vehicle, load),
  }
}

function startState(world: World): SimState {
  return {
    tick: 0, phase: 'dwell', stationIndex: world.originStation,
    train: { x: stationAt(world, world.originStation).stopM, v: 0, a: 0, forceKN: 0 },
    handle: 0, atc: ATC_START, doors: DOORS_OPEN, marker: null, creepActive: false, realigned: false,
    emergencyCount: 0, departedTick: null, arrivedTick: null, departure: null,
  }
}

const copyState = (state: SimState): SimState => JSON.parse(JSON.stringify(state)) as SimState // 状态只含数字、字符串、布尔和 null
const isTerminal = (phase: Phase): boolean => NEXT_PHASES[phase].length === 0

function stationAt({ stations }: World, index: number): StationSpec {
  const station = stations[index]
  if (!station) throw new RangeError(`没有这一站：${index}`)
  return station
}

function enter(state: SimState, phase: Phase): SimState {
  if (!NEXT_PHASES[state.phase].includes(phase)) throw new Error(`不允许从 ${state.phase} 转到 ${phase}`)
  return { ...state, phase }
}

function advance(state: SimState, command: Command, world: World, events: SimEvent[]): SimState {
  // 加 0 把 −0 归一成 0，否则存成 JSON 再读回来会不一样
  let next: SimState = { ...state, handle: command.handle + 0 }
  next = operateDoors(next, command.door, world, events)
  if (canStartCreep(next, command, world)) {
    next = { ...next, creepActive: true, realigned: next.realigned || alignmentOf(next, world) === 'short' }
  }
  if (!isTerminal(next.phase)) next = superviseSpeed(next, command, world, events)
  if (!isTerminal(next.phase)) next = moveTrain(next, state.doors.state === 'closed', world, events)
  return { ...next, tick: state.tick + 1 }
}

function operateDoors(state: SimState, request: Command['door'], world: World, events: SimEvent[]): SimState {
  const { tick, stationIndex: station } = state
  let doors = state.doors
  if (request === 'close' && doors.state === 'open') {
    events.push({ type: 'doorClosing', tick, station, early: !isCloseReady(state, world) })
    doors = DOORS_CLOSING
  } else if (request !== 'close' && request !== 'none') {
    const { doorSide } = stationAt(world, station)
    const verdict = judgeOpening(request, { speedMs: state.train.v, alignment: alignmentOf(state, world), doorSide, doors, phase: state.phase })
    if (verdict === 'open') doors = DOORS_OPENING
    else if (verdict !== 'ignore') events.push({ type: 'doorRefused', tick, station, request, reason: verdict })
  }
  const next = { ...state, doors: advanceDoors(doors) }
  if (next.doors.state === doors.state) return next
  if (next.doors.state === 'closed') {
    events.push({ type: 'doorClosed', tick, station })
    return enter(next, 'readyToDepart')
  }
  events.push({ type: 'doorOpened', tick, station, override: alignmentOf(state, world) === 'over' })
  if (station < world.stations.length - 1) return enter(next, 'dwell')
  events.push({ type: 'finished', tick })
  return enter(next, 'finished')
}

function isCloseReady({ doors, stationIndex }: SimState, world: World): boolean {
  if (doors.state !== 'open') return false
  return stationIndex === world.originStation || doors.ticks >= stationAt(world, stationIndex).dwellS * TICKS_PER_S
}

function canStartCreep(state: SimState, { creep }: Command, world: World): boolean {
  if (!creep || state.train.v !== 0 || state.handle !== HANDLE_FULL_BRAKE) return false
  return alignmentOf(state, world) === 'short' || codeAt(world.blocks, state.train.x, NO_TRAIN_AHEAD) === 0
}

function superviseSpeed(state: SimState, command: Command, world: World, events: SimEvent[]): SimState {
  const result = stepAtc(state.atc, atcInput(state, command), world.blocks)
  events.push(...result.events)
  const isEmergency = result.events.some((event) => event.type === 'intervention' && event.level === 'emergency')
  const next = { ...state, atc: result.state, emergencyCount: state.emergencyCount + (isEmergency ? 1 : 0) }
  if (next.emergencyCount < EMERGENCY_LIMIT) return next
  events.push({ type: 'failed', tick: state.tick, reason: 'emergencyLimit' })
  return enter(next, 'failed')
}

function atcInput({ tick, train: { x, v, a }, handle, creepActive }: SimState, { emergency, releaseEmergency }: Pick<Command, 'emergency' | 'releaseEmergency'>): AtcInput {
  return { tick, x, v, a, handle, emergency, releaseEmergency, creepActive, occupiedBlock: NO_TRAIN_AHEAD }
}

/** wasLocked 是这一步开始时门已锁闭。锁闭的下一步才给牵引，「门关好」总会先出现在快照里 */
function moveTrain(state: SimState, wasLocked: boolean, world: World, events: SimEvent[]): SimState {
  // 停在站台范围后，只有慢速前行能再动车
  const isReleased = wasLocked && state.doors.state === 'closed' && (state.phase !== 'stopped' || state.creepActive)
  const train = stepTrain(state.train, toDriveInput(state.atc, state.handle, isReleased), world.train, world.track)
  const isStarting = state.train.v === 0 && train.v > 0
  const next = { ...(isStarting ? startMoving(state, events) : state), train }
  return next.phase === 'running' ? followApproach(next, state.train, world, events) : next
}

function startMoving(state: SimState, events: SimEvent[]): SimState {
  if (state.phase === 'running') return state // 站间停车后再开
  if (state.phase === 'stopped') return { ...enter(state, 'running'), arrivedTick: null }
  const { departure: _previous, ...ready } = state
  events.push({ type: 'departed', tick: state.tick, station: state.stationIndex })
  return {
    ...enter(state, 'running'), stationIndex: state.stationIndex + 1, marker: null, realigned: false,
    departedTick: state.tick, arrivedTick: null, departure: ready,
  }
}

function followApproach(state: SimState, before: SimState['train'], world: World, events: SimEvent[]): SimState {
  const { tick, stationIndex: station, train } = state
  let marker = state.marker
  for (const distance of world.markers) {
    const markerM = stationAt(world, station).stopM - distance
    if (before.x >= markerM || train.x < markerM) continue
    marker = distance
    events.push({ type: 'marker', tick, station, distance })
  }
  const next = { ...state, marker }
  const errorM = errorOf(next, world)
  if (errorM > OVERRUN_LIMIT_M + TOLERANCE_M) {
    events.push({ type: 'missed', tick, station, errorM, kmh: msToKmh(train.v) }, { type: 'failed', tick, reason: 'missed' })
    return enter(next, 'failed')
  }
  if (train.v > 0 || before.v === 0) return next
  const halted = { ...next, creepActive: false }
  if (alignmentOf(halted, world) === 'none') return halted
  events.push({ type: 'arrived', tick, station, errorM, decelAtStop: -train.a, realigned: state.realigned })
  return { ...enter(halted, 'stopped'), arrivedTick: tick }
}

const errorOf = ({ train, stationIndex }: SimState, world: World): number => train.x - stationAt(world, stationIndex).stopM

function alignmentOf(state: SimState, world: World): Alignment {
  const errorM = errorOf(state, world)
  if (errorM > OVERRUN_LIMIT_M + TOLERANCE_M) return 'missed'
  if (state.train.v > 0 || errorM < -PLATFORM_BEHIND_M - TOLERANCE_M) return 'none'
  if (errorM < -world.stopToleranceM - TOLERANCE_M) return 'short'
  return errorM > world.stopToleranceM + TOLERANCE_M ? 'over' : 'ok'
}

function scheduleDeltaS({ tick, stationIndex, departedTick, arrivedTick }: SimState, { runS }: World): number | null {
  const plannedS = runS[stationIndex]
  if (departedTick === null || plannedS === null || plannedS === undefined) return null
  return ((arrivedTick ?? tick) - departedTick) / TICKS_PER_S - plannedS
}

function readSnapshot(state: SimState, world: World): Snapshot {
  const { tick, phase, stationIndex, train, handle, atc, doors, marker } = state
  const { spec, effectiveMassT } = world.train
  const errorM = errorOf(state, world)
  const alignment = alignmentOf(state, world)
  return {
    tick, phase,
    train: {
      ...train, handle,
      tractionRatio: ratioOf(train.forceKN, maxTractionKN(world.train, train.v)),
      brakeRatio: ratioOf(-train.forceKN, effectiveMassT * spec.fullServiceMs2),
      electricBrakeShare: electricBrakeShare(train.v, atc.intervention === 'emergency', world.train),
    },
    atc: readAtc(atc, atcInput(state, { emergency: false, releaseEmergency: false }), world.blocks),
    doors: { state: doors.state, progress: doorProgress(doors), locked: doors.state === 'closed', closeReady: isCloseReady(state, world) },
    stop: { stationIndex, distanceM: 0 - errorM, marker, alignment, errorM: alignment === 'none' ? null : errorM },
    clockS: tick / TICKS_PER_S,
    scheduleDeltaS: scheduleDeltaS(state, world),
  }
}

/** 刚加速完的一步，车速升高会让比例略大于 1 */
const ratioOf = (forceKN: number, fullKN: number): number => Math.max(0, Math.min(1, forceKN / fullKN))
