import config from '../../data/shanghai/gate-gaps.json'
import { cityHas, perCity } from './city-facts.ts'
import type { DoorSide } from './metro-doors.ts'
import type { PlatformGate } from './metro-gates.ts'

// 哪些站台门先不画：弯道和道岔旁边的站，照现在的站台摆，门会伸进停稳或进出站的车体。名单由 tools/gate-gaps.ts 离线算好。
// 站台拉直以后重算，名单自然变短。

/** 一排门。自己这一侧是 left、right；对面那一排在哪一侧站台的外边，前面加 far- */
export type GateRowId = 'left' | 'right' | 'far-left' | 'far-right'
export const rowIdOf = ({ side, isOwn }: { readonly side: -1 | 1; readonly isOwn: boolean }): GateRowId => `${isOwn ? '' : 'far-'}${side < 0 ? 'left' : 'right'}`
/** 交路 → 车站 → 不画的几排。数是照现在的站台摆会离车体多少米，负的是伸进去；null 是旁边的对向轨道没有画全 */
export type GateGaps = Readonly<Record<string, Readonly<Record<string, Readonly<Partial<Record<GateRowId, number | null>>>>>>>
export const GAP_CONFIG: unknown = config

const gaps = perCity('gate-gaps', config, (raw) => (raw as { readonly routes: GateGaps }).routes) // 内容由 data:check 照重算结果逐字节核对
const NONE: readonly GateRowId[] = []
/** 这条交路在这座站哪几排门先不画 */
export function bareRows(route: string, station: string): readonly GateRowId[] {
  const own = cityHas('gate-gaps') ? gaps()[route]?.[station] : undefined
  return own ? Object.keys(own) as GateRowId[] : NONE // 键由工具写，只有这四种
}
/** 开这一侧的车门，用到哪几侧的站台。不知道开哪侧的两边都画了站台 */
const sidesOf = (side: DoorSide | null): readonly (-1 | 1)[] => (side === 'left' ? [-1] : side === 'right' ? [1] : [-1, 1])
/** 这几侧里还画着门的 */
export const gatedSides = (sides: readonly (-1 | 1)[], bare: readonly GateRowId[]): readonly (-1 | 1)[] => sides.filter((side) => !bare.includes(rowIdOf({ side, isOwn: true })))
/** 上下客的这一侧有没有先不画的门。页面上照它写明 */
export const isBare = (route: string, station: string, side: DoorSide | null): boolean => { const own = sidesOf(side); return gatedSides(own, bareRows(route, station)).length < own.length }
/** 上下客的几侧一侧都没有画门：停车、开门按没有站台门的规则走 */
export const isUngated = (route: string, station: string, side: DoorSide | null): boolean => gatedSides(sidesOf(side), bareRows(route, station)).length === 0
/** 这一侧现在画着的门。没有装、没有查到、先不画的都是 null */
export const gateAt = ({ gate, bare }: { readonly gate: PlatformGate | null; readonly bare: readonly GateRowId[] }, side: -1 | 1): PlatformGate | null => (gate && gatedSides([side], bare).length > 0 ? gate : null)
