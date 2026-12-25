import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Command, Sim, SimEvent, SimOptions, Snapshot } from '../../src/core/index.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'

// 测试用自动司机。只读快照、只发指令，和玩家能做的完全一样。

const readData = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
export const line = toLineData(await loadLine(readData('lines/cn-shanghai-1/line.json')))
export const vehicle = toVehicleData(await loadVehicle(readData('vehicles/sh-01a06.json')))
export const options: SimOptions = { load: 'AW2', difficulty: 'driver', fromStation: 0 }
export const IDLE: Command = { handle: 0, emergency: false, releaseEmergency: false, creep: false, door: 'none', horn: false }

export type Driver = (now: Snapshot) => Command
/** aimM：瞄准点相对停车点的偏移，只管每站第一次停车；补对标总是瞄准停车点 */
export interface DriverPlan { readonly aimM?: number }

const MARGIN_MS = 3 / 3.6
const CODE_DROP_MS2 = 0.5
const BRAKE_MS2 = 0.65
const FINAL_MS2 = 0.3
/** 最后一段改用较小的减速度，停下时不冲 */
const FINAL_SPEED_MS = 3
/** 补对标只差一两米，轻推轻刹 */
const CREEP_MS2 = 0.1
const FINAL_M = FINAL_SPEED_MS * FINAL_SPEED_MS / 2 / FINAL_MS2

export function createDriver({ aimM = 0 }: DriverPlan = {}): Driver {
  let isBraking = false
  return (now) => {
    const { phase, atc, doors, stop, train } = now
    const isCreeping = atc.codeKmh === 20 // 线路包里没有 20 码区，出现 20 就是慢速前行
    if (phase !== 'running') isBraking = false
    if (phase === 'dwell') return { ...IDLE, door: doors.closeReady ? 'close' : 'none' }
    if (phase === 'readyToDepart') return { ...IDLE, handle: 1000 }
    if (phase === 'stopped' && !isCreeping) {
      const door = stop.alignment === 'ok' && doors.state === 'closed' ? 'openLeft' : 'none'
      return { ...IDLE, handle: -1000, creep: stop.alignment === 'short', door }
    }
    const remainingM = stop.distanceM + (isCreeping ? 0 : aimM)
    const neededMs2 = brakingMs2(train.v, remainingM)
    isBraking ||= neededMs2 >= (isCreeping ? CREEP_MS2 : train.v > FINAL_SPEED_MS ? BRAKE_MS2 : FINAL_MS2)
    if (isBraking) return { ...IDLE, handle: toHandle(-neededMs2) }
    return { ...IDLE, handle: toHandle(Math.min(isCreeping ? CREEP_MS2 : 1, cruiseMs(now) - train.v)) }
  }
}

const toHandle = (ratio: number): number => Math.round(1000 * Math.max(-1, Math.min(1, ratio)))

/** 每步按剩余距离重算，误差会自己收敛 */
function brakingMs2(v: number, remainingM: number): number {
  if (remainingM <= 0) return 1
  const beforeFinalM = remainingM - FINAL_M
  return v > FINAL_SPEED_MS && beforeFinalM > 1
    ? (v * v - FINAL_SPEED_MS * FINAL_SPEED_MS) / 2 / beforeFinalM
    : v * v / 2 / remainingM
}

/** 比允许速度低 3 km/h，并提前为前方降码减速 */
function cruiseMs({ atc, train }: Snapshot): number {
  const hereMs = atc.codeKmh / 3.6
  if (!atc.next || atc.next.codeKmh >= atc.codeKmh) return hereMs - MARGIN_MS
  const nextMs = atc.next.codeKmh / 3.6
  const approachMs = Math.sqrt(nextMs * nextMs + 2 * CODE_DROP_MS2 * Math.max(0, atc.next.atM - train.x))
  return Math.min(hereMs, approachMs) - MARGIN_MS
}

/** 一直开到条件成立，返回期间全部事件。超过 15 分钟视为失败 */
export function drive(sim: Sim, driver: Driver, done: (now: Snapshot) => boolean): SimEvent[] {
  const events: SimEvent[] = []
  for (let i = 0; i < 45_000; i++) {
    const now = sim.snapshot()
    if (done(now)) return events
    events.push(...sim.step(driver(now)))
  }
  return assert.fail(`15 分钟内没有达到条件：${JSON.stringify(sim.snapshot())}`)
}
