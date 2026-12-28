import type { MetroSnapshot } from '../core/metro.ts'
import { isShanghai } from '../line/city-facts.ts'
import { lineCabOf } from '../line/metro-cabs.ts'
import type { CurveStop } from '../ui/curve.ts'
import { el } from '../ui/start.ts'
import { brakeText as words } from '../ui/text.brake.zh.ts'
import type { JournalStore } from './journal-store.ts'

// 司机自己开的线：头三趟照旧提示什么时候刹车，以后默认不提示，由玩家自己看；随时能开。
// 上海没有这样的线，玩家选手动驾驶时也给同一个开关，默认一直提示，可以关。
// 不管哪条线，自己开的每站停稳后都说一句从哪里开始刹、分几把。只看仿真，不改它。游戏约定，不是哪家的培训办法。

const FREE_TRIPS = 3
/** 平时由司机自己开，或没有查到等级、先按有司机开的 */
export const isByHand = (line: string): boolean => { const { value } = lineCabOf(line).way; return value === 'GoA1' || value === 'unknown' }
/** 存的是玩家选的开或关；没选过就是手动线开完了几趟 */
export const saysBrake = (kept: number | boolean): boolean => (typeof kept === 'boolean' ? kept : kept < FREE_TRIPS)

/** 停在这么多以内算准，连着这么多站才说。游戏约定 */
const CLOSE_M = 0.3
const ROW_FROM = 3
/** 到第 stop 站为止连着停准了几站。offs 按站记停偏多少，重开的一站后来的算 */
export function rowOf(offs: ReadonlyMap<number, number>, stop: number): number {
  let count = 0
  while (Math.abs(offs.get(stop - count) ?? Infinity) <= CLOSE_M) count++
  return count
}

export interface StopTale { readonly fromM: number; readonly pulls: number; readonly coastM: number }
/** 离站这么近还推一把，是在往前挪，前面的刹车照算。只在上海 */
const NUDGE_M = 5
/** 一站一站地看手柄。最后一次牵引以后第一把从哪里开始，一共几把，不推不刹滑了多远 */
export function createStopLog() {
  let fromM: number | null = null, pulls = 0, coastM = 0, before = 0, lastM = 0, offM: number | null = null
  return {
    reset(): void { fromM = offM = null; pulls = coastM = before = 0 },
    note({ v, x, stop }: Pick<MetroSnapshot, 'v' | 'x' | 'stop'>, handle: number): void {
      if (v > 0) {
        if (handle === 0) coastM += Math.max(0, x - lastM)
        if (handle > 0 && (fromM === null || !isShanghai() || stop.distanceM > NUDGE_M)) { fromM = offM = null; pulls = 0 }
        if (handle < 0 && before >= 0) { pulls++; fromM ??= stop.distanceM }
      } else if (fromM !== null) offM ??= -stop.distanceM
      before = handle
      lastM = x
    },
    /** 第一次停下时差多少，正为停过了。后来慢慢挪的不算 */
    get offM(): number | null { return offM },
    get tale(): StopTale | null { return fromM === null ? null : { fromM, pulls, coastM } },
  }
}

export function createBrakeDesk(store: JournalStore | null) {
  let kept: number | boolean = store?.loadBrake() ?? 0, isOwn = false, counts = false, isTrip = false, isTold = false
  const offs = new Map<number, number>()
  const log = createStopLog()
  const isSaying = (): boolean => (counts ? saysBrake(kept) : kept !== false)
  function toggle(): HTMLElement {
    const box = el('input', '')
    box.type = 'checkbox'
    box.checked = isSaying()
    box.addEventListener('change', () => { kept = box.checked; store?.saveBrake(kept); draw() })
    return el('label', 'metro-assist metro-brake', box, el('strong', '', words.choose), el('span', '', words.note(counts && typeof kept === 'number' ? FREE_TRIPS - kept : 0)))
  }
  const node = el('div', 'metro-brakes')
  const draw = (): void => node.replaceChildren(...(isOwn ? [toggle()] : []))
  function show(line: string, isUsual: boolean): void {
    counts = isByHand(line)
    isOwn = counts || (isShanghai() && !isUsual)
    draw()
  }
  return {
    /** 选线页上的开关。照平时的方式开、别的城平时系统开的线没有 */
    node,
    show,
    /** isFree 是 false 时照旧提示，也不算一趟：短程、练习、系统在开 */
    begin(line: string, isFree: boolean): void { show(line, !isFree); isTold = isFree; isTrip = isOwn && isFree; offs.clear(); log.reset() },
    /** 暂停页上的同一个开关 */
    get extra(): HTMLElement[] { return isTrip ? [toggle()] : [] },
    get says(): boolean { return !isTrip || isSaying() },
    departed: log.reset, note: log.note,
    /** 停稳开门时说的话 */
    opened({ stop }: Pick<MetroSnapshot, 'stop'>): string {
      if (!isTold) return ''
      const offM = (isShanghai() ? log.offM : null) ?? -stop.distanceM
      offs.set(stop.index, offM)
      const row = rowOf(offs, stop.index)
      return `${log.tale ? words.stopped({ ...log.tale, offM, moved: offM !== -stop.distanceM }) : ''}${row >= ROW_FROM ? words.row(row) : ''}`
    },
    /** 上海每站第一次停下时差多少，按站记。别的城市照旧看开门时的，这里是空的 */
    get offs(): ReadonlyMap<number, number> { return isShanghai() ? offs : new Map() },
    /** 逐站表写第一次停在哪里，后来慢慢挪准的不算；没记的照旧 */
    first(stops: readonly CurveStop[]): CurveStop[] { return stops.map((stop, i) => ({ ...stop, errorM: this.offs.get(i) ?? stop.errorM })) },
    finish(): void { if (isTrip && counts && typeof kept === 'number' && kept < FREE_TRIPS) store?.saveBrake(++kept) },
  }
}
