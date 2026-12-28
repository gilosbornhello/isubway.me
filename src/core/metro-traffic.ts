import { idealRun, plannedRunS, type IdealRun, type MetroTrip } from './metro-score.ts'
import { tailAt, type PlannedEvent } from './metro-events.ts'
import type { MetroRules } from './metro.ts'

// 路上别的车在哪里：由发车时刻、行车间隔和几点钟直接算出，不一步一步推，所以什么时候问都一样。
// 只给画面和声音看，不进仿真：自己开快开慢，对向车的时刻不变；别的车也碰不到自己这一趟。
// 时分照自己那张时刻表的算法推定，不是任何一条线真实的运行图。

/** 没有另给时，停一站多久，和自己的时刻表相同。推定 */
const DWELL_S = 25
/** 停稳到开门、关好门到起步，各留这么久。推定 */
const SETTLE_S = 1
/** 被后车赶着走时，最短停这么久：开门、上下客、关门各走一遍，和自己最快时一样 */
const LEAST_DWELL_S = 11.5
/** 从终点站发车前，在站台上最多开着门等这么久。推定 */
const STAND_S = 120
/** 被赶着走时把理想驾驶留的 3 km/h 也用上 */
const PRESSED = 0.96
/** 两趟车进同一座终点站，至少空出这么久 */
const CLEAR_S = 40
/** 折返没有资料：车从站外这么远开进来，收车时开出去停在那里，不在站台上凭空出现、消失。画面上的线路在两头各延长 400 m。示意 */
const YARD = { longM: 380, speedMs: 10, rateMs2: 0.8 } as const
/** 前车停在终点站外时，车尾离后车的停车点至少这么远。推定 */
const PARK_GAP_M = 64
const YARD_S = YARD.longM / YARD.speedMs + YARD.speedMs / YARD.rateMs2
/** 出现和撤掉各用这么久，不一下子跳出来 */
const FADE_S = 2

// ---- 一条线走一遍 ----

export interface LineRun {
  /** 环线最后接上第一站，里程加一圈 */
  readonly stopsM: readonly number[]
  readonly legs: readonly { readonly ideal: IdealRun; readonly runS: number }[]
  /** 从第一站开车算起，秒 */
  readonly arriveS: readonly number[]
  readonly departS: readonly number[]
  readonly dwellS: number
  readonly rules: Pick<MetroRules, 'doorOpenS' | 'doorCloseS'>
  readonly breaks?: Breaks | undefined
}
/**
 * 走不过去的一段：站台上没有画轨道，或两股道是同一股。键是第几站，车在 inM 收住，换到 outM 接着开；时刻不变，也不开门。
 * 只跨一座站的，停站到一半时换；toStop 是跨好几座站的最后一座，中间几站都不出现。
 */
export interface Cut { readonly inM: number; readonly outM: number; readonly toStop?: number }
export type Breaks = ReadonlyMap<number, Cut>
/** lapS 只给环线：一圈要凑成它的整数倍，圈上的车才首尾相接。差的几秒摊到每站的停站里。dwells 是每站停多久，不给就都是 DWELL_S */
export function planLine(trip: Pick<MetroTrip, 'stopsM' | 'limits' | 'lengthM' | 'eased'>, rules: MetroRules, lapS?: number, breaks?: Breaks, dwells?: readonly number[]): LineRun {
  const { stopsM } = trip, outs = new Map([...breaks ?? []].map(([stop, cut]) => [cut.toStop ?? stop, cut] as const)), legs = stopsM.slice(1).map((toM, i) => {
    const fromM = stopsM[i] ?? 0, whole = idealRun(fromM, toM, trip, rules), out = outs.get(i), into = breaks?.get(i + 1)
    return { ideal: out || into ? idealRun(out?.outM ?? fromM, into?.inM ?? toM, trip, rules) : whole, runS: plannedRunS(whole.atS.at(-1) ?? 0, trip.eased, rules) }
  })
  const runS = legs.reduce((sum, leg) => sum + leg.runS, 0), wantS = legs.map((_, i) => dwells?.[i + 1] ?? DWELL_S), wantedS = wantS.reduce((sum, own) => sum + own, 0), usualS = runS + wantedS
  const leastS = runS + legs.length * LEAST_DWELL_S, laps = lapS === undefined ? 0 : Math.max(Math.round(usualS / lapS), Math.ceil(leastS / lapS))
  // 环线按比例伸缩，长的仍比短的长；dwellS 是第一站的，环线是平均的
  const dwellS = lapS === undefined ? dwells?.[0] ?? DWELL_S : (laps * lapS - runS) / legs.length, scale = lapS === undefined ? 1 : (laps * lapS - runS) / wantedS
  const arriveS = [-dwellS], departS = [0]
  for (const [i, leg] of legs.entries()) {
    const at = (departS.at(-1) ?? 0) + leg.runS
    arriveS.push(at)
    departS.push(at + (wantS[i] ?? DWELL_S) * scale)
  }
  return { stopsM, legs, arriveS, departS, dwellS, rules, breaks }
}
/** 环线一圈多久 */
export const lapOf = ({ departS }: LineRun): number => departS.at(-1) ?? 0

/** 一趟别的车现在的样子 */
export interface Place {
  /** 车头在自己那条交路上的里程 */
  readonly x: number
  readonly v: number
  /** 停着时是哪一站，走着时是下一站 */
  readonly stop: number
  readonly isStopped: boolean
  /** 0 关好，1 全开 */
  readonly door: number
  /** 画出几分。只在站外出现、撤掉，和换到断口另一头时小于 1 */
  readonly shown?: number
}

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value))
/** 停在站上：sinceS 是停稳了多久，leftS 是还有多久开车 */
const standing = (x: number, stop: number, sinceS: number, leftS: number, { doorOpenS, doorCloseS }: LineRun['rules']): Place =>
  ({ x, v: 0, stop, isStopped: true, door: Math.min(clamp01((sinceS - SETTLE_S) / doorOpenS), clamp01((leftS - SETTLE_S) / doorCloseS)) })

/** 开出 sinceS 秒，这一段一共走 runS 秒。形状照理想驾驶，按比例放慢 */
function running({ fromM, stepM, atS }: IdealRun, runS: number, sinceS: number, stop: number): Place {
  const whole = atS.at(-1) ?? 0, at = clamp01(sinceS / runS) * whole
  let low = 0, high = atS.length - 2
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((atS[middle] ?? 0) <= at) low = middle
    else high = middle - 1
  }
  const startS = atS[low] ?? 0, tookS = (atS[low + 1] ?? startS) - startS, dt = at - startS
  // 每一小段是匀加速，两头的速度由走这一小段用的时间推回来
  const before = low === 0 ? 0 : speedAt(atS, low, stepM), after = low === atS.length - 2 ? 0 : speedAt(atS, low + 1, stepM), mean = tookS > 0 ? stepM / tookS : 0
  const sum = before + after, first = sum > 0 ? 2 * mean * before / sum : mean, last = sum > 0 ? 2 * mean * after / sum : mean, t = tookS > 0 ? dt / tookS : 0
  return { x: fromM + low * stepM + (first + (last - first) * t / 2) * dt, v: (first + (last - first) * t) * whole / runS, stop, isStopped: false, door: 0 }
}
/** 第 i 个分点上的速度，取前后两小段的平均 */
const speedAt = (atS: readonly number[], i: number, stepM: number): number => 2 * stepM / Math.max(1e-9, (atS[i + 1] ?? 0) - (atS[i - 1] ?? 0))

/** 站外那一段：开出 sinceS 秒时离停车点多远、多快。两头各是匀加速、匀减速 */
export function yardAt(sinceS: number, longM: number = YARD.longM): { readonly awayM: number; readonly v: number } {
  // 尾轨太短，加速到一半就得减速
  const { rateMs2 } = YARD, speedMs = Math.min(YARD.speedMs, Math.sqrt(rateMs2 * longM)), rampS = speedMs / rateMs2, leftS = longM / speedMs + rampS - sinceS
  if (sinceS <= 0) return { awayM: 0, v: 0 }
  if (leftS <= 0) return { awayM: longM, v: 0 }
  if (sinceS < rampS) return { awayM: rateMs2 * sinceS * sinceS / 2, v: rateMs2 * sinceS }
  return leftS < rampS ? { awayM: longM - rateMs2 * leftS * leftS / 2, v: rateMs2 * leftS } : { awayM: speedMs * (sinceS - rampS / 2), v: speedMs }
}
/** 站台上没有轨道的站：停在断口前，到一半换到断口后 */
function broken({ inM, outM }: { readonly inM: number; readonly outM: number }, stop: number, sinceS: number, leftS: number): Place {
  const isPast = sinceS > leftS
  return { x: isPast ? outM : inM, v: 0, stop, isStopped: true, door: 0, shown: clamp01(Math.abs(sinceS - leftS) / 2 / FADE_S) }
}
/** 跨好几座站的断口：到第一站停满就撤掉，最后一站开车前再出现。不在里面的站是 undefined */
function spanned({ arriveS, departS, breaks }: LineRun, stop: number, isLeft: boolean, atS: number, from: number, to: number): Place | null | undefined {
  for (const [first, { inM, outM, toStop: last = first }] of breaks ?? []) {
    if (last === first || stop < first || stop > last || (stop === last && isLeft)) continue
    const goS = (departS[first] ?? 0) - atS, comeS = atS - (arriveS[last] ?? 0), still = { v: 0, isStopped: true, door: 0 }
    return from < first && goS > 0 ? { ...still, x: inM, stop: first, shown: clamp01(goS / FADE_S) } : to > last && comeS > 0 ? { ...still, x: outM, stop: last, shown: clamp01(comeS / FADE_S) } : null
  }
  return undefined
}
/** 上线以前从站外开进来，收车以后开出去。断口的站没有站外，就停在断口前。goneS 是收车以后最多留多久 */
function outside({ stopsM, breaks }: LineRun, from: number, to: number, beforeS: number, afterS: number, goneS: number): Place | null {
  const isBefore = beforeS > 0, stop = isBefore ? from : to, cut = breaks?.get(stop), m = isBefore ? cut?.outM ?? stopsM[stop] ?? 0 : cut?.inM ?? stopsM[stop] ?? 0
  if ([...breaks ?? []].some(([first, { toStop: last = first }]) => last > first && stop >= first && stop <= last)) return null
  const shown = clamp01((isBefore ? YARD_S + FADE_S - beforeS : goneS - afterS) / FADE_S)
  if (shown <= 0) return null
  const { awayM, v } = cut ? { awayM: 0, v: 0 } : yardAt(isBefore ? beforeS : afterS)
  return { x: m + (isBefore ? -awayM : awayM), v, stop, isStopped: v === 0, door: 0, ...(shown < 1 && { shown }) }
}

/** 只跑 from 到 to 这几站的一趟车，在自己的钟 atS 时的样子。还没上线或已经收车为 null */
export function placeAt(run: LineRun, atS: number, from = 0, to = run.stopsM.length - 1, standS = run.dwellS, goneS = 0): Place | null {
  const { stopsM, legs, arriveS, departS, dwellS, rules, breaks } = run, openS = (departS[from] ?? 0) - standS, closeS = departS[to] ?? 0
  if (atS < openS || atS >= closeS) return goneS > 0 ? outside(run, from, to, openS - atS, atS - closeS, goneS) : null
  let low = from, high = to
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((middle === from ? openS : arriveS[middle] ?? 0) <= atS) low = middle
    else high = middle - 1
  }
  const leaveS = low === to ? closeS : departS[low] ?? 0, leg = legs[low]
  const skipped = spanned(run, low, atS >= leaveS, atS, from, to)
  if (skipped !== undefined) return skipped
  const cut = breaks?.get(low)
  if (cut && atS < leaveS) return low === from ? { x: cut.outM, v: 0, stop: low, isStopped: true, door: 0 } : low === to ? { x: cut.inM, v: 0, stop: low, isStopped: true, door: 0 } : broken(cut, low, atS - (arriveS[low] ?? 0), leaveS - atS)
  // 起点站上早早开着门等的，不必再开一次
  if (atS < leaveS) return standing(stopsM[low] ?? 0, low, low === from ? (standS === dwellS ? atS - openS : Infinity) : atS - (arriveS[low] ?? 0), leaveS - atS, rules)
  return leg ? running(leg.ideal, leg.runS, atS - leaveS, low + 1) : null
}

// ---- 一个方向上的车流 ----

/** 一段路上的平均间隔。站是交路上的第几站，由前到后首尾相接 */
export interface Zone { readonly from: number; readonly to: number; readonly headwayS: number }
export interface FlowOptions {
  readonly run: LineRun
  readonly zones: readonly Zone[]
  readonly isLoop: boolean
  /** 0..1，这一颗种子把整张图往后推几成间隔 */
  readonly shift: number
  /** 和别的线共用一段轨道 */
  readonly shared?: Share
  /** 首末班车：只有这段时间里从第一站开的车。过半夜的写成 24 点以后 */
  readonly service?: { readonly firstS: number; readonly lastS: number }
  /** 补在另一股车流空着的格子里：那股车流的各段，和从空格子里拿哪一份（0..1）。时刻和那股车流同一张图，不会撞上 */
  readonly fill?: { readonly zones: readonly Zone[]; readonly low: number; readonly high: number }
  /** 收车开出去就撤掉，不停在站外等：同一股道上还有补进来的车要用 */
  readonly isBrief?: boolean
}
/** 两条线的车合起来每 slotS 一格，在第 stop 站进来时对齐。平均每 ratio 格有一格归前一条线，isRest 是拿剩下的那条 */
export interface Share { readonly stop: number; readonly slotS: number; readonly ratio: number; readonly isRest: boolean }
/** 两条线各自的间隔合成一格一格的次序。cycleS 是这个次序多久重复一次，环线的一圈要凑成它的整数倍 */
export function shareSlots(firstS: number, restS: number): { readonly slotS: number; readonly ratio: number; readonly cycleS: number } {
  const slotS = firstS * restS / (firstS + restS), ratio = firstS / slotS
  let count = 1
  while (count < 60 && Math.abs(count / ratio - Math.round(count / ratio)) > 1e-6) count++
  return { slotS, ratio, cycleS: count * slotS }
}
export interface Flowing extends Place { /** 第几趟，同一趟车一直是同一个号 */ readonly id: number }

/** 平均每 ratio 趟里有一趟，尽量排匀 */
export const picks = (n: number, ratio: number): boolean => Math.floor((n + 1) / ratio + 1e-9) > Math.floor(n / ratio + 1e-9)

/** 黄金分割的小数部分：一个接一个地加，落点总是匀的 */
export const evenAt = (n: number): number => { const all = n * 0.6180339887; return all - Math.floor(all) }

/** 第 n 趟车从第几站开到第几站。车最密的一段都到，再往外按间隔分出一部分 */
export function reachOf(zones: readonly Zone[], n: number): { readonly from: number; readonly to: number } {
  const least = Math.min(...zones.map(({ headwayS }) => headwayS)), core = zones.findIndex(({ headwayS }) => headwayS === least), own = zones[core]
  if (!own) throw new RangeError('没有写间隔')
  const reach = (outward: readonly Zone[], start: number, end: (zone: Zone) => number): number => {
    let at = start, inner = least, index = n
    for (const zone of outward) {
      const ratio = Math.max(1, zone.headwayS / inner)
      if (!picks(index, ratio)) return at
      index = Math.floor(index / ratio + 1e-9)
      inner = Math.max(inner, zone.headwayS)
      at = end(zone)
    }
    return at
  }
  return { from: reach(zones.slice(0, core).reverse(), own.from, ({ from }) => from), to: reach(zones.slice(core + 1), own.to, ({ to }) => to) }
}

const DAY_S = 86400
/** 钟过了半夜照样往上数，也可能从零点重新数，两种都对得上 */
const isInService = ({ firstS, lastS }: NonNullable<FlowOptions['service']>, atS: number): boolean => { const s = ((atS - firstS) % DAY_S + DAY_S) % DAY_S; return s <= lastS - firstS }
/** 第 n 格在这一段上空着，又轮到这一份 */
function fills({ zones: main, low, high }: NonNullable<FlowOptions['fill']>, zones: readonly Zone[], n: number): boolean {
  const own = reachOf(zones, n), taken = reachOf(main, n), at = evenAt(n)
  return at >= low && at < high && (taken.to <= own.from || taken.from >= own.to)
}
/** 这一刻线上所有的车，按里程由小到大 */
export function flowAt({ run, zones, isLoop, shift, shared, service, fill, isBrief = false }: FlowOptions, clockS: number): Flowing[] {
  const grid = fill?.zones ?? zones, least = Math.min(...grid.map(({ headwayS }) => headwayS)), slotS = shared?.slotS ?? least
  const anchor = shared?.stop ?? grid.find(({ headwayS }) => headwayS === least)?.from ?? 0
  const sinceS = clockS - shift * slotS + (run.departS[anchor] ?? 0), lap = lapOf(run), found: Flowing[] = []
  const standS = isLoop ? run.dwellS : Math.max(run.dwellS, Math.min(STAND_S, slotS - run.dwellS - CLEAR_S))
  // 第 n 格的车已经从第一站开出 sinceS - n × slotS 秒。环线正好留一圈，首尾相接
  const edgeS = isLoop ? 0 : YARD_S + FADE_S, goneS = isLoop ? 0 : Math.min(slotS - FADE_S, isBrief ? YARD_S + FADE_S : Infinity)
  const last = Math.floor((sinceS + standS + edgeS) / slotS), count = isLoop ? Math.round(lap / slotS) : Math.ceil((lap + standS + edgeS + goneS) / slotS)
  for (let n = last - count + 1; n <= last; n++) {
    if (shared && picks(n, shared.ratio) === shared.isRest) continue
    if (service && !isInService(service, clockS - sinceS + n * slotS)) continue
    if (fill && !fills(fill, zones, n)) continue
    const { from, to } = isLoop ? { from: 0, to: run.stopsM.length - 1 } : reachOf(zones, n), place = placeAt(run, sinceS - n * slotS, from, to, standS, goneS)
    if (place) found.push({ ...place, id: n })
  }
  return found.sort((a, b) => a.x - b.x)
}

// ---- 前车 ----

export interface AheadOptions {
  /** 和自己同一条交路、同样的停法，站数从自己出发的那一站算起。环线接着往后排 */
  readonly run: LineRun
  /** 自己计划几点从第一站开 */
  readonly departS: number
  readonly headwayS: number
  readonly lengthM: number
  /** 终点停车点往前，图上还有多长的轨道。不给就照 YARD */
  readonly tailM?: number
}
/** 前车到了终点停在停车点前多远。尾轨放不下整列车，再让出 PARK_GAP_M，就是 null：到站以后不再画 */
export function parkOf({ tailM = YARD.longM, lengthM }: Pick<AheadOptions, 'tailM' | 'lengthM'>): number | null {
  const longM = Math.min(YARD.longM, tailM)
  return tailM === YARD.longM || longM - lengthM >= PARK_GAP_M ? longM : null
}
/** 自己在每一站几点开始关门，还没关的不写 */
export type LeftAt = readonly number[]
/** 前车的尾巴至少离后车的停车点这么远，后车才进站 */
const CLEAR_M = 330
const wholeS = ({ atS }: IdealRun): number => atS.at(-1) ?? 0
const leads = new WeakMap<LineRun, readonly number[]>()
/**
 * 自己从后一站开出来时，前车该已经从这一站走了多少秒，才不会在前面慢的路段里被追上。平常不用早，是负无穷。
 * 前车一站一站停得已经最短，到了跟前才赶来不及，所以从慢的那一段往回推，前面几站就早一点走。
 */
function leadsOf(run: LineRun, lengthM: number): readonly number[] {
  const known = leads.get(run)
  if (known) return known
  const { legs } = run, found = legs.map(() => -Infinity)
  for (let stop = legs.length - 1; stop > 0; stop--) {
    const next = legs[stop], behind = legs[stop - 1]
    if (!next || !behind) continue
    // 前车没有被赶着走时照参考时分，比理想驾驶慢
    const { ideal, runS } = next, outS = ideal.atS[Math.ceil((CLEAR_M + lengthM) / ideal.stepM)], own = outS === undefined ? 0 : outS * runS / wholeS(ideal) - wholeS(behind.ideal) * PRESSED
    found[stop] = Math.max(own > 0 ? own : -Infinity, (found[stop + 1] ?? -Infinity) + (wholeS(ideal) - wholeS(behind.ideal)) * PRESSED)
  }
  leads.set(run, found)
  return found
}
/**
 * 前车比自己早一个间隔。平时照它自己的时刻走；自己开得太快，从后一站开出来时它还在前一站，它就提早走，
 * 所以前面总空着一个区间。有「前车未走」时停在信号说的地方，开走也照信号的算法，两边对得上。
 */
export function aheadAt({ run, departS, headwayS, lengthM, tailM }: AheadOptions, clockS: number, left: LeftAt, hold?: { readonly event: Extract<PlannedEvent, { kind: 'ahead' }>; readonly startS: number | null }): Place {
  const { stopsM, legs, rules } = run, endM = stopsM.at(-1) ?? 0, parkM = parkOf({ lengthM, ...(tailM !== undefined && { tailM }) }), planned = (i: number): number => departS - headwayS + (run.departS[i] ?? 0)
  const place = (): Place => {
    let leaveS = planned(0)
    if (clockS < leaveS) return standing(stopsM[0] ?? 0, 0, clockS - leaveS + run.dwellS, leaveS - clockS, rules)
    for (const [i, { ideal, runS }] of legs.entries()) {
      const stop = i + 1, isPressed = leaveS < planned(i) - 1, tookS = isPressed ? (ideal.atS.at(-1) ?? runS) * PRESSED : runS, arriveS = leaveS + tookS
      if (clockS < arriveS) return running(ideal, tookS, clockS - leaveS, stop)
      const chasedS = left[i] === undefined ? Infinity : left[i] + rules.doorCloseS + SETTLE_S
      // 要早走就得早知道：自己从再后一站开出来，最快多久以后会从后一站开，算得出来
      const early = leadsOf(run, lengthM)[stop] ?? 0, before = legs[i - 1]?.ideal, from = left[i - 1]
      const soonS = early > 0 && before && from !== undefined ? from + wholeS(before) * PRESSED + LEAST_DWELL_S + SETTLE_S - early : Infinity
      leaveS = Math.max(arriveS + LEAST_DWELL_S, Math.min(planned(stop), chasedS, soonS))
      // 终点站停够 25 秒就让开，后面的车才不会贴上来
      if (stop === legs.length) leaveS = arriveS + Math.min(DWELL_S, (run.departS[stop] ?? 0) - (run.arriveS[stop] ?? 0))
      const shown = stop === legs.length && parkM === null ? clamp01((leaveS - clockS) / FADE_S) : 1
      if (clockS < leaveS) return { ...standing(stopsM[stop] ?? 0, stop, clockS - arriveS, leaveS - clockS, rules), ...(shown < 1 && { shown }) }
    }
    // 到了终点就开到尾轨上停着，自己进站时它还在前面，不会忽然没了。尾轨放不下的，在站台上就撤掉，不开到图外面去
    const { awayM, v } = yardAt(clockS - leaveS, parkM ?? YARD.longM), stop = legs.length
    return { x: endM + awayM, v, stop, isStopped: v === 0, door: 0, ...(parkM === null && { shown: 0 }) }
  }
  const own = place()
  if (!hold) return own
  const { event, startS } = hold, x = tailAt(event, startS === null ? 0 : Math.round((clockS - startS) * 50)) + lengthM
  if (own.x <= x) return own
  const movingS = startS === null ? 0 : Math.max(0, clockS - startS - event.clearTicks / 50), v = Math.min(16, movingS), beyondM = parkM === null ? x - endM : 0
  return { x, v, stop: event.stop + 1, isStopped: movingS === 0, door: 0, ...(beyondM > 0 && { shown: clamp01(1 - beyondM / 16 / FADE_S) }) }
}
