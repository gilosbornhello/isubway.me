// 一个班怎么算分，和看着自动线值守得怎样。都是游戏约定，不是哪家的考核办法。同样的输入总给同样的结果。

/** 系统等人按键，过了这么久才按就算慢，步 */
const SLOW_TICKS = 5 * 50
/** 折返比计划每多用一秒扣几分 */
const TURN_COST = 0.5
/** 各趟得分占几成，其余是折返 */
const TRIP_SHARE = 0.8

export interface ShiftLeg {
  readonly from: string; readonly to: string
  /** 没有得分的一趟是 null */
  readonly score: number | null
  /** 起点不算 */
  readonly called: number; readonly onTime: number
  /** 停准误差，米，不分过了还是短了。一站没停是 null */
  readonly meanM: number | null
  readonly best: { readonly station: string; readonly errorM: number } | null
  /** 到站以后折返用了几秒，和计划几秒。没有折返、从存档接着开的是 null */
  readonly turn: { readonly tookS: number; readonly planS: number } | null
  /** 系统开过：得分是值守的，早到晚到不算玩家的 */
  readonly isAuto?: true
}
/** 各趟按站数加权占八成，折返占两成。没开完、有一趟没有得分的不算总分；没有折返的全看各趟 */
export function scoreShift(legs: readonly ShiftLeg[], of: number): number | null {
  let sum = 0, stops = 0
  for (const { score, called } of legs) { if (score === null) return null; sum += score * called; stops += called }
  if (legs.length < of || stops === 0) return null
  const turns = legs.flatMap(({ turn }) => (turn ? [Math.max(0, 100 - TURN_COST * Math.max(0, turn.tookS - turn.planS))] : [])), trips = sum / stops
  return Math.round(turns.length === 0 ? trips : trips * TRIP_SHARE + turns.reduce((all, own) => all + own, 0) / turns.length * (1 - TRIP_SHARE))
}

/** 自动线值守：系统等人做的事隔了多久才做，没事有没有抢着接手 */
export interface WatchCount { readonly slow: number; readonly needless: number }
export const scoreWatch = ({ slow, needless }: WatchCount): number => Math.max(0, 100 - 4 * slow - 10 * needless)
export function createShiftWatch({ slow, needless }: WatchCount = { slow: 0, needless: 0 }) {
  let asked: string | null = null, fromTick = 0, wasAuto = true
  return {
    /** 每一步叫一次。asks 是系统正等人做的事，没有就是 null */
    note(tick: number, isAuto: boolean, asks: string | null): void {
      if (asks !== asked) {
        if (asked !== null && tick - fromTick > SLOW_TICKS) slow++
        fromTick = tick
      }
      if (wasAuto && !isAuto && asked !== 'align') needless++
      wasAuto = isAuto
      asked = asks
    },
    get count(): WatchCount { return { slow, needless } },
  }
}

/** 哪一站自动停车会短一点，短几米：一趟一次，不在两头。离停车点 3 米内就能开门，所以要多过它。多久一次、短多少都是推定，不是哪条线的故障率 */
export function missesOf(seed: number, stops: number): number[] {
  const at = stops > 2 ? 1 + seed % (stops - 2) : -1
  return Array.from({ length: stops }, (_, i) => (i === at ? 3.6 + (seed >>> 8) % 21 / 10 : 0))
}
