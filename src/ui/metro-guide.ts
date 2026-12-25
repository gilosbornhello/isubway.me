import type { MetroRules, MetroSide, MetroSnapshot } from '../core/metro.ts'
import { METRO_RULES, type TripPlan } from '../line/metro-drive.ts'
import type { DeskAction } from './hud.ts'
import { text } from './text.zh.ts'

// 全网驾驶的一句话提示，和台面上该亮什么。只看快照，不记历史。rules 是这列车的，不给就按统一的示意值。

const { say } = text.metro
export type Tone = 'alarm' | 'caution' | 'hint' | 'plain'
/** 车速低于这个还没推满，就提示加速 */
const SLOW_MS = 5
/** 建议的减速度换成手柄百分比，取整到 5 */
const percentOf = (needMs2: number, { serviceBrakeMs2 }: MetroRules): number => Math.min(100, Math.max(20, Math.ceil(needMs2 / serviceBrakeMs2 * 20) * 5))
/** 以七成左右的力度，从多远开始刹 */
const brakeFromM = (v: number, { assistMs2 }: MetroRules): number => Math.round(v * v / (2 * assistMs2) / 10) * 10

/** 前面最近一座开过去不停的站 */
export const passAhead = (passes: TripPlan['passes'], x: number): TripPlan['passes'][number] | null => passes.find(({ m }) => m > x) ?? null
/** 离不停的站这么近，就说一声直接开过去 */
const PASS_SAY_M = 800

/** 这一站开哪一侧，是不是自己选。side 为 null 是没有资料 */
export interface DoorPlan { readonly side: MetroSide | null; readonly chooses: boolean }

export function guideOf(now: MetroSnapshot, handle: number, station: string, notice: string | null, rules: MetroRules = METRO_RULES, pass: { readonly station: string; readonly distanceM: number } | null = null, doors: DoorPlan | null = null, plan: string | null = null): readonly [Tone, string] {
  const { v, door, stop, needMs2 } = now, { distanceM } = stop
  if (now.finished) return ['plain', '']
  if (now.emergency) return ['alarm', notice ?? say.emergency]
  if (notice) return ['caution', notice]
  if (door.state !== 'closed') return doorsSay(now, handle, station, rules)
  if (now.creeping) return ['hint', say.creeping]
  if (v === 0) {
    if (stop.alignment === 'ok') return ['hint', doors ? (doors.chooses ? say.openChosen : say.openEasy)[doors.side ?? 'unknown'] : say.open]
    if (stop.alignment !== 'away') return handle > 0 ? ['caution', say.creepNeutral] : ['caution', distanceM > 0 ? say.short(distanceM) : say.over(-distanceM)]
    if (now.needNeutral) return ['caution', say.neutral]
    return ['hint', say.ready]
  }
  if (now.assisting) return ['hint', say.assisting]
  if (distanceM < 0) return ['caution', say.passed]
  const pulled = -handle / 1000 * rules.serviceBrakeMs2
  if (now.shouldBrake && pulled < needMs2 * 0.85) return ['caution', say.brake(percentOf(needMs2, rules))]
  // 快停下时差一点点就会显得「多」，不催
  if (pulled > 0 && v > 2) return pulled > Math.max(0.15, needMs2 * 1.5) ? ['hint', say.ease] : ['plain', say.hold]
  if (now.needNeutral) return ['caution', say.neutral]
  if (v < SLOW_MS && handle <= 0) return ['hint', say.push]
  if (pass && pass.distanceM <= PASS_SAY_M) return ['plain', say.passing(pass.station)]
  return ['plain', v >= SLOW_MS ? plan ?? say.plan(brakeFromM(v, rules)) : '']
}

function doorsSay({ door }: MetroSnapshot, handle: number, station: string, { boardS }: MetroRules): readonly [Tone, string] {
  if (door.state === 'opening') return ['plain', say.opening]
  if (door.state === 'closing') return ['plain', say.closing]
  if (handle > 0) return ['caution', say.pushedOpen]
  return door.boarded < 1 ? ['plain', say.boarding(station, Math.ceil((1 - door.boarded) * boardS))] : ['hint', say.close]
}

export interface MetroDesk {
  readonly lamps: { readonly overspeed: boolean; readonly aligned: boolean; readonly locked: boolean; readonly braking: boolean; readonly emergency: boolean }
  /** 现在按了有用的，和开着的辅助进站，亮起来 */
  readonly ready: readonly DeskAction[]
  /** 左上小窗：离停车点多远，照七成左右的力度现在最快多少；按限速开时不超过 mostKmh。太远、开着门时不显示 */
  readonly next: { readonly aheadM: number; readonly codeKmh: number } | null
}
/** 小窗只有三位数 */
const WINDOW_M = 999
const fastestKmh = (distanceM: number, { topSpeedMs, assistMs2 }: MetroRules): number => Math.min(Math.round(topSpeedMs * 3.6), Math.floor(Math.sqrt(2 * assistMs2 * distanceM) * 3.6 / 5) * 5)
export function deskOf({ v, door, stop, emergency, shouldBrake, isBraking }: MetroSnapshot, handle: number, assist: boolean, rules: MetroRules = METRO_RULES, doors: DoorPlan | null = null, mostKmh: number | null = null): MetroDesk {
  const isStill = v === 0 && door.state === 'closed', canCreep = isStill && handle <= 0 && (stop.alignment === 'short' || stop.alignment === 'over')
  const ready: DeskAction[] = []
  if (door.state === 'open' && door.boarded === 1) ready.push('close')
  if (isStill && stop.alignment === 'ok') {
    const only = doors?.chooses && doors.side !== 'both' ? doors.side : null
    if (only !== 'right') ready.push('openLeft')
    if (only !== 'left') ready.push('openRight')
  }
  if (canCreep) ready.push('creep')
  if (assist) ready.push('requestOverride')
  return { lamps: { overspeed: shouldBrake, aligned: stop.alignment === 'ok', locked: door.locked, braking: isBraking || emergency, emergency }, ready, next: door.state === 'closed' && stop.distanceM >= 0 && stop.distanceM <= WINDOW_M ? { aheadM: stop.distanceM, codeKmh: Math.min(fastestKmh(stop.distanceM, rules), mostKmh === null ? Infinity : Math.floor(mostKmh / 5 + 1e-9) * 5) } : null }
}
