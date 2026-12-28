import { helpOf, powerOf, resistOf } from '../core/metro-glide.ts'
import type { MetroRules, MetroSide, MetroSnapshot } from '../core/metro.ts'
import { METRO_RULES, type TripPlan } from '../line/metro-drive.ts'
import { isShanghai } from '../line/city-facts.ts'
import type { DeskAction } from './hud.ts'
import { text } from './text.zh.ts'

// 全网驾驶的一句话提示，和台面上该亮什么。只看快照，不记历史。rules 是这列车的，不给就按统一的示意值。

const { say } = text.metro
export type Tone = 'alarm' | 'caution' | 'hint' | 'plain'
/** 车速低于这个还没推满，就提示加速 */
const SLOW_MS = 5
/** 什么时候叫人松，三个数依次是：慢到多少 m/s 就不催了；拉着的至少有多少 m/s²；又要比需要的多出几倍才催。上海照试玩改过，照着提示停不会短一两米；别的城照旧 */
const EASE = [1, 0.1, 1.2] as const, EASE_ELSEWHERE = [2, 0.15, 1.5] as const
/** 拉着刹车、离停车点这么近，就是在进站 */
const HOLD_M = 20
/** 上海离站还这么远、又远没到该刹的时候，是为弯道刹的：还没减够说稳住，减够了就叫人松到底，不然一直慢到快停下 */
const FAR_M = 200
/** 上海停得不冲：离站 SOFT_FROM_M 以内、已经拉着时，照“先慢到 END_MS，再松到两成左右停下”算要拉多少。慢过 SOFT_MS、不到三成就停得住时，说松到多少，留 SOFT_REACT_S 给人动手。照着做，练最平稳就不会又叫人“把制动松到两成” */
const SOFT_FROM_M = 150, END_MS = 1.2, END_GLIDE_MS = 1.1, SOFT_MS = 3, SOFT_SHARE = 0.2, SOFT_REACT_S = 0.8, SOFT_MOST = 28, SOFT_KEEP = 12, NUDGE_M = 5
function softSay({ v, needMs2, stop: { distanceM } }: MetroSnapshot, handle: number, rules: MetroRules): readonly [Tone, string] {
  const { serviceBrakeMs2: fullMs2 } = rules, percent = -handle / 10, endMs = rules.glide ? END_GLIDE_MS : END_MS, endM = endMs * endMs / (2 * SOFT_SHARE * fullMs2)
  // 前一段要刹得多重，才留得出最后松开的那一两米
  const want = needMs2 / fullMs2 * 100 * (v <= endMs || distanceM <= endM * 1.5 ? 1 : (1 - endMs * endMs / v / v) / (1 - endM / distanceM))
  if (percent > 0 && distanceM <= HOLD_M && v <= SOFT_MS) {
    // 听到到动手，车还照现在的力度慢下来一截
    const thenMs = Math.max(0, v - percent / 100 * fullMs2 * SOFT_REACT_S), thenM = Math.max(0.05, distanceM - v * SOFT_REACT_S)
    const soft = thenMs * thenMs / (2 * thenM) / fullMs2 * 100, to = Math.max(5, fives(soft))
    if (soft <= SOFT_MOST) return percent > to + 2 ? ['hint', say.soft(to)] : ['plain', say.hold]
    // 刚松下来差一点点，别又叫人拉
    if (v <= endMs || soft < percent + SOFT_KEEP) return ['plain', say.hold]
  }
  if (percent < Math.min(100, want) - 5) return ['caution', (percent > 0 ? say.more : say.brake)(Math.min(100, fives(want)))]
  if (percent <= want * 1.2 + 1) return ['plain', percent > 0 ? say.hold : '']
  return ['hint', rules.glide && want > GLIDE_EASE / 2 ? say.glide.ease(fives(want)) : say.ease]
}
/** 上海低限速的段（LEAD_KMH 以下）叫刹时，留给人动手和制动上来的时间，s。18 km/h 停下只要二十来米，不留就会冲过去；开得快时这一段占得少，照旧 */
const LEAD_S = 1.7, LEAD_KMH = 40
/** 和正好准点的速度差这么多以内不用管；开得慢时按一成算 */
const NEAR_KMH = 4
const nearOf = (kmh: number): number => Math.min(NEAR_KMH, kmh / 10)
/** 建议的减速度换成手柄百分比，取整到 5 */
const percentOf = (needMs2: number, { serviceBrakeMs2 }: MetroRules): number => Math.min(100, Math.max(20, Math.ceil(needMs2 / serviceBrakeMs2 * 20) * 5))
/** 以七成左右的力度，从多远开始刹。磁浮就是叫刹车的那一点，一路快，差一成就是几百米 */
const brakeFromM = (v: number, rules: MetroRules): number => Math.round(v * v / (2 * (rules.glide ? rules.adviseMs2 + helpOf(rules, v) : rules.assistMs2)) / 10) * 10

// 磁浮：松了手柄慢得很快，离站还远要一直推着；手柄的格数都说出来，照做就行
/** 比最快能开的低这么多，m/s。上下差出一点再叫人动，免得一直催 */
const GLIDE_UNDER_MS = 5 / 3.6
const GLIDE_LOW_MS = 2
const GLIDE_HIGH_MS = 1
/** 提前这么多秒说快要刹车了 */
const GLIDE_SOON_S = 15
/** 比该开的快出一截，照这么多秒慢下来算松到多少 */
const GLIDE_SLOW_S = 25
/** 拉得比要的多出百分之这么多，就叫人松 */
const GLIDE_EASE = 7.5
/** 练最平稳时推到这么多。推得满，加速度来回变得就多 */
const GLIDE_SOFT = 60
/** 离站这么近时只轻轻推，滑得到就不推，够了先松开再刹 */
const GLIDE_NEAR_M = 1500
const fives = (percent: number): number => Math.round(percent / 5) * 5
function glideSay({ v, needMs2, shouldBrake, stop: { distanceM } }: MetroSnapshot, handle: number, rules: MetroRules, mostKmh: number, pace: Pace | null, plan: string | null, saysBrake: boolean): readonly [Tone, string] {
  const { glide: words } = say, percent = handle / 10, brake = needMs2 / rules.serviceBrakeMs2 * 100, isNear = distanceM < GLIDE_NEAR_M
  // 轻轻拉着进站时，拉少了也早点说，别等到最后几米
  if (saysBrake && (shouldBrake || (handle < 0 && isNear)) && -percent < brake - 5) return ['caution', say.brake(Math.min(100, fives(brake)))]
  if (handle < 0) {
    if (-percent <= brake + GLIDE_EASE || distanceM <= HOLD_M) return ['plain', say.hold]
    if (brake > GLIDE_EASE / 2) return ['hint', words.ease(fives(brake))]
  }
  // 照限速开会早到，就按正好准点的车速说；练省电的，照省电的车速说
  const paceKmh = pace?.kmh ?? Infinity, saves = pace?.saves, topMs = mostKmh / 3.6 - GLIDE_UNDER_MS, isPaced = paceKmh / 3.6 < topMs, aimMs = isPaced ? paceKmh / 3.6 : topMs, fromM = brakeFromM(v, rules), leftM = distanceM - fromM
  const percentFor = (ms2: number): number => fives(ms2 / rules.startAccelMs2 / powerOf(rules, v) * 100), hold = percentFor(resistOf(rules, v))
  const half = rules.adviseMs2 / 2, isSlow = v < aimMs - GLIDE_LOW_MS, isFast = v > aimMs + GLIDE_HIGH_MS, slowTo = Math.max(0, isPaced ? Math.min(hold - 5, percentFor(resistOf(rules, v) - (v - aimMs) / GLIDE_SLOW_S)) : hold - 5)
  if (saysBrake && isNear && handle > 0 && needMs2 > half) return ['caution', words.off]
  const isCoasting = saves === 'coast' && (!isNear || needMs2 >= 0.03)
  if (isCoasting && handle > 0) return ['caution', words.coast]
  const push = !isSlow ? hold : v > aimMs - 2 * GLIDE_LOW_MS ? hold + 5 : isNear ? 40 : saves === 'soft' ? GLIDE_SOFT : 100
  if (saves === 'soft' && isSlow && percent > Math.max(push, GLIDE_SOFT) + GLIDE_EASE) return ['caution', words.gentle(Math.max(push, GLIDE_SOFT))]
  if (!isCoasting && needMs2 < (isNear ? 0.03 : half) && percent < (isSlow ? push : isFast ? slowTo - 5 : hold - 10)) return ['hint', words.push(push)]
  const most = isFast ? slowTo : hold + 10
  if (!isSlow && percent > most) return ['caution', isPaced && isFast && !saves ? words.slower(most, Math.round(paceKmh)) : words.enough(Math.min(hold, most), Math.round(isPaced ? paceKmh : mostKmh))]
  if (plan) return ['plain', plan]
  if (saysBrake && leftM < v * GLIDE_SOON_S) return ['hint', words.soon(Math.ceil(leftM / 100) * 100)]
  return ['plain', isSlow && !isCoasting ? words.gaining : (isCoasting ? words.coasting : isPaced ? (saves === 'soft' ? words.steady : saves ? words.saving : words.onTime)(Math.round(paceKmh)) : words.keep(Math.round(mostKmh))) + (saysBrake ? say.plan(Math.round(fromM / 50) * 50, leftM) : '')]
}

/** 前面最近一座开过去不停的站 */
export const passAhead = (passes: TripPlan['passes'], x: number): TripPlan['passes'][number] | null => passes.find(({ m }) => m > x) ?? null
/** 慢到多少就叫人推。上海离站还远时，easyKmh 是轻轻刹也赶得及前方降速的车速，滑到它的六成就叫，不然过了弯会一直滑到 18 */
const slowOf = (distanceM: number, easyKmh: number | null, rules: MetroRules): number => (easyKmh !== null && isShanghai() && distanceM > 2 * brakeFromM(easyKmh / 3.6, rules) ? Math.max(SLOW_MS, easyKmh / 6) : SLOW_MS)
/** 离不停的站这么近，就说一声直接开过去 */
const PASS_SAY_M = 800

/** 这一站开哪一侧，是不是自己选。side 为 null 是没有资料 */
export interface DoorPlan { readonly side: MetroSide | null; readonly chooses: boolean; /** 站台门停偏多少米以内才开，null 和没给都是没有站台门 */ readonly gateM?: number | null }
const isGateOff = ({ alignment, distanceM }: MetroSnapshot['stop'], doors: DoorPlan | null): boolean => alignment === 'ok' && Math.abs(distanceM) > (doors?.gateM ?? Infinity)

/** 按时刻表自己开：再过几秒该关门、发车，0 以下是到点了；开到多快正好准点，km/h。null 是不用管 */
export interface Pace { readonly closeS: number; readonly departS: number; readonly kmh: number | null; /** 练最省电：先保持这个车速，滑得到站了就松手。练最平稳是 soft：只轻轻推 */ readonly saves?: 'hold' | 'coast' | 'soft' }

export function guideOf(now: MetroSnapshot, handle: number, station: string, notice: string | null, rules: MetroRules = METRO_RULES, pass: { readonly station: string; readonly distanceM: number } | null = null, doors: DoorPlan | null = null, plan: string | null = null, saysBrake = true, pace: Pace | null = null, mostKmh: number | null = null, easyKmh: number | null = null): readonly [Tone, string] {
  const { v, door, stop, needMs2 } = now, { distanceM } = stop
  if (now.finished) return ['plain', '']
  if (now.emergency) return ['alarm', notice ?? say.emergency]
  if (notice) return ['caution', notice]
  if (door.state !== 'closed') return doorsSay(now, handle, station, rules, isGateOff(stop, doors), pace)
  if (now.creeping) return ['hint', say.creeping]
  if (v === 0) {
    if (isGateOff(stop, doors)) return ['caution', handle > 0 ? say.creepNeutral : say.gateOff(distanceM)]
    if (stop.alignment === 'ok') return ['hint', doors ? (doors.chooses ? say.openChosen : say.openEasy)[doors.side ?? 'unknown'] : say.open]
    if (stop.alignment !== 'away') return handle > 0 ? ['caution', say.creepNeutral] : ['caution', distanceM > 0 ? say.short(distanceM) : say.over(-distanceM)]
    if (now.needNeutral) return ['caution', say.neutral]
    if (pace && pace.departS > 0) return ['plain', say.early(Math.ceil(pace.departS))]
    return ['hint', say.ready]
  }
  if (now.assisting) return ['hint', say.assisting]
  const pulled = -handle / 1000 * rules.serviceBrakeMs2, [crawlMs, leastMs2, share] = isShanghai() ? EASE : EASE_ELSEWHERE
  // 就要停在停准的范围里了，别叫人再拉，也别说开过了
  if (stop.alignment === 'ok' && pulled > 0 && v <= crawlMs) return ['plain', say.hold]
  if (distanceM < 0) return ['caution', say.passed]
  // 没拉着、只剩 NUDGE_M 还在走：也说拉多少，别叫人加速，会冲过去
  if (isShanghai() && saysBrake && distanceM < (handle < 0 ? SOFT_FROM_M : NUDGE_M)) return softSay(now, handle, rules)
  if (rules.glide && !now.needNeutral) return glideSay(now, handle, rules, mostKmh ?? rules.topSpeedMs * 3.6, pace, plan, saysBrake)
  const leadMs2 = isShanghai() && v * 3.6 <= LEAD_KMH ? v * v / (2 * Math.max(1, distanceM - v * LEAD_S)) : 0, isLead = leadMs2 >= rules.adviseMs2
  if (saysBrake && (isLead || (now.shouldBrake && pulled < needMs2 * 0.85))) return ['caution', say.brake(percentOf(isLead ? leadMs2 : needMs2, rules))]
  // 快停下时差一点点就会显得「多」，不催
  const isForBend = isShanghai() && distanceM > FAR_M && needMs2 < rules.assistMs2 / 2
  if (pulled > 0 && v > crawlMs) return isForBend && plan ? ['plain', say.hold] : pulled > (isForBend ? 0 : Math.max(leastMs2, needMs2 * share)) ? ['hint', say.ease] : ['plain', say.hold]
  // 已经刹到站台边上了，别又叫人推
  if (pulled > 0 && distanceM <= HOLD_M) return ['plain', say.hold]
  if (now.needNeutral) return ['caution', say.neutral]
  // 限速很低的长段，准点的速度本来就慢，差不多到了就不叫人推
  const enough = pace?.kmh == null ? null : Math.round(pace.kmh), isUp = v >= slowOf(distanceM, enough === null ? easyKmh : null, rules) || (enough !== null && v * 3.6 > enough - nearOf(enough))
  if (!isUp && handle <= 0) return ['hint', say.push]
  if (enough !== null && handle > 0 && v * 3.6 >= enough) return ['caution', say.enough]
  if (enough !== null && v * 3.6 > enough + nearOf(enough)) return ['hint', say.slower(enough)]
  if (pass && pass.distanceM <= PASS_SAY_M) return ['plain', say.passing(pass.station)]
  const fromM = brakeFromM(v, rules), usual = handle > 0 ? (enough === null ? say.gaining : '') : say.plan(fromM, distanceM - fromM)
  return ['plain', isUp ? (enough === null ? '' : say.pace(enough)) + (plan ?? (saysBrake ? usual : '')) : '']
}

function doorsSay({ door, stop }: MetroSnapshot, handle: number, station: string, { boardS }: MetroRules, isOff: boolean, pace: Pace | null): readonly [Tone, string] {
  if (door.state === 'opening') return ['plain', say.opening]
  if (door.state === 'closing') return ['plain', say.closing]
  if (handle > 0) return ['caution', say.pushedOpen]
  if (isOff && !stop.isLast) return ['caution', say.gateShut]
  return door.boarded < 1 ? ['plain', say.boarding(station, Math.ceil((1 - door.boarded) * boardS))] : pace && pace.closeS > 0 ? ['plain', say.wait(Math.ceil(pace.departS))] : ['hint', say.close]
}

export interface MetroDesk {
  readonly lamps: { readonly overspeed: boolean; readonly aligned: boolean; readonly locked: boolean; readonly braking: boolean; readonly emergency: boolean }
  /** 现在按了有用的，和开着的辅助进站，亮起来 */
  readonly ready: readonly DeskAction[]
  /** 左上小窗：离停车点多远，照七成左右的力度现在最快多少，不超过 mostKmh。太远、开着门时不显示 */
  readonly next: { readonly aheadM: number; readonly codeKmh: number } | null
}
/** 小窗只有三位数 */
const WINDOW_M = 999
// 磁浮要先猜个车速才查得到阻力：这个力度刹一公里以内，车速正好约是距离的平方根
const fastestKmh = (distanceM: number, rules: MetroRules): number => Math.min(Math.round(rules.topSpeedMs * 3.6), Math.floor(Math.sqrt(2 * (rules.assistMs2 + helpOf(rules, Math.sqrt(distanceM))) * distanceM) * 3.6 / 5) * 5)
export function deskOf({ v, door, stop, emergency, shouldBrake, isBraking }: MetroSnapshot, handle: number, assist: boolean, rules: MetroRules = METRO_RULES, doors: DoorPlan | null = null, mostKmh: number | null = null, pace: Pace | null = null): MetroDesk {
  const isStill = v === 0 && door.state === 'closed', isOff = isGateOff(stop, doors), canCreep = isStill && handle <= 0 && (isOff || stop.alignment === 'short' || stop.alignment === 'over')
  const ready: DeskAction[] = []
  // 站台门没打开就没有人上车，不用等到点；关好了仍会叫人等一等
  if (door.state === 'open' && door.boarded === 1 && (isOff || !(pace && pace.closeS > 0))) ready.push('close')
  if (isStill && stop.alignment === 'ok' && !isOff) {
    const only = doors?.chooses && doors.side !== 'both' ? doors.side : null
    if (only !== 'right') ready.push('openLeft')
    if (only !== 'left') ready.push('openRight')
  }
  if (canCreep) ready.push('creep')
  if (assist) ready.push('requestOverride')
  return { lamps: { overspeed: shouldBrake, aligned: stop.alignment === 'ok' && !isOff, locked: door.locked, braking: isBraking || emergency, emergency }, ready, next: door.state === 'closed' && stop.distanceM >= 0 && stop.distanceM <= WINDOW_M ? { aheadM: stop.distanceM, codeKmh: Math.min(fastestKmh(stop.distanceM, rules), mostKmh === null ? Infinity : Math.floor(mostKmh / 5 + 1e-9) * 5) } : null }
}
