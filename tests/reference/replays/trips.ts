import { createSim, type Command, type SimEvent, type Snapshot } from '../../../src/core/index.ts'
import { createRecorder, type Recorder, type Replay } from '../../../src/core/replay.ts'
import { createDriver, IDLE, line, options, vehicle, type Driver } from '../../helpers/autodriver.ts'

// 六份标准行程的开法。只读快照、只发指令；说明见 README.md。

export interface Trip { readonly replay: Replay; readonly events: readonly SimEvent[]; readonly samples: Recorder['samples'] }

/** 手柄每 0.2 秒最多动一次，取整到 1%，既像人开，记录也不会太长 */
const HOLD_TICKS = 10
const HANDLE_STEP = 10
/** 这样开正好接近时刻表。下标是下一站，始发站用不到 */
const CRUISE_KMH = [0, 66, 56.5]
/** 平均减速度需要这么大时先收回牵引，比自动司机开始制动早 1 秒以上 */
const COAST_MS2 = 0.48

const neededMs2 = ({ train, stop }: Snapshot): number => train.v * train.v / 2 / Math.max(1, stop.distanceM)

/** 平稳驾驶：不超过巡航速度，牵引和制动之间留足惰行 */
function idealDriver(): Driver {
  const base = createDriver()
  return (now) => {
    const command = base(now)
    if (now.phase !== 'running' || command.handle <= 0) return command
    const spareMs = (CRUISE_KMH[now.stop.stationIndex] ?? 0) / 3.6 - now.train.v
    const handle = neededMs2(now) >= COAST_MS2 ? 0 : Math.max(0, Math.min(command.handle, spareMs * 1000))
    return { ...command, handle }
  }
}

/** 站间一直满牵引，被自动制动后回一下零又推满，快到站才制动 */
function speedingDriver(): Driver {
  const base = createDriver()
  let isBraking = false
  return (now) => {
    const command = base(now)
    isBraking = now.phase === 'running' && (isBraking || neededMs2(now) >= 0.6)
    if (now.phase !== 'running' || isBraking) return command
    return { ...command, handle: now.atc.needHandleNeutral ? 0 : 1000 }
  }
}

/** 到衡山路完全不制动 */
function overrunDriver(): Driver {
  const base = createDriver()
  return (now) => {
    const command = base(now)
    return now.phase === 'running' ? { ...command, handle: Math.max(0, command.handle) } : command
  }
}

/** 第一区间途中拍紧急制动，停稳后缓解，再开完全程 */
function emergencyDriver(): Driver {
  const PRESS_TICKS = 15
  const base = createDriver()
  let pressed = 0
  return (now) => {
    const command = base(now)
    if (pressed < PRESS_TICKS && now.stop.stationIndex === 1 && now.stop.distanceM < 900) {
      pressed++
      return { ...command, handle: 0, emergency: true }
    }
    if (now.atc.intervention !== 'emergency') return command
    return { ...IDLE, handle: -1000, releaseEmergency: now.train.v === 0 }
  }
}

/** 每 0.2 秒来回推拉手柄，夹杂汽笛、慢速前行和不该按的开门键，最后几十米才好好开 */
function restlessDriver(): Driver {
  const base = createDriver()
  let triedStation = 0
  return (now) => {
    const command = base(now)
    const beat = Math.floor(now.tick / HOLD_TICKS)
    const extras: { horn: boolean; creep: boolean; door?: Command['door'] } = { horn: beat % 7 === 0, creep: beat % 5 === 0 }
    if (now.tick % 1000 === 500) extras.door = 'openLeft'
    if (now.phase === 'stopped' && triedStation !== now.stop.stationIndex) {
      triedStation = now.stop.stationIndex
      extras.door = 'openRight' // 每站先按错一次
    }
    if (now.phase !== 'running' || now.stop.distanceM < 60) return { ...command, ...extras }
    const swing = (beat % 2 === 0 ? 1 : -1) * (200 + beat * 37 % 5 * 100)
    return { ...command, ...extras, handle: Math.max(-1000, Math.min(1000, command.handle + swing)) }
  }
}

function steadyHands(driver: Driver): Driver {
  let held = 0
  return (now) => {
    const command = driver(now)
    if (now.phase !== 'running' || now.tick % HOLD_TICKS === 0) held = Math.round(command.handle / HANDLE_STEP) * HANDLE_STEP
    return { ...command, handle: held }
  }
}

const DRIVERS = {
  ideal: idealDriver,
  speeding: speedingDriver,
  overrun: overrunDriver,
  'short-realign': () => createDriver({ aimM: -1 }),
  emergency: emergencyDriver,
  restless: restlessDriver,
} satisfies Record<string, () => Driver>

export type TripName = keyof typeof DRIVERS
export const TRIP_NAMES = Object.keys(DRIVERS) as TripName[] // 键就是上面六个

export function driveTrip(name: TripName): Trip {
  const sim = createSim(line, vehicle, options)
  const recorder = createRecorder({ build: 'T06', line, vehicle, options }, sim)
  const driver = steadyHands(DRIVERS[name]())
  const events: SimEvent[] = []
  for (let now = sim.snapshot(); now.phase !== 'finished' && now.phase !== 'failed'; now = sim.snapshot()) {
    if (now.tick > 45_000) throw new Error(`${name}：15 分钟还没开完`)
    events.push(...recorder.step(driver(now)))
  }
  return { replay: recorder.finish(), events, samples: recorder.samples }
}

export const tripUrl = (name: TripName): URL => new URL(`./${name}.json`, import.meta.url)

/** 每条指令占一行，改动时看得出是哪一步 */
export function toText({ commands, ...head }: Replay): string {
  const { finalTick, finalHash, ...start } = head
  const rows = commands.map((entry) => `  ${JSON.stringify(entry)}`).join(',\n')
  const field = ([key, value]: [string, unknown]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`
  return `{\n${[...Object.entries(start).map(field), ` "commands": [\n${rows}\n ]`, ...Object.entries({ finalTick, finalHash }).map(field)].join(',\n')}\n}\n`
}
