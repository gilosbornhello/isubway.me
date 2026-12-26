import config from '../../data/shanghai/minpu-bridge.json'
import { cityId } from './city-facts.ts'
import type { ShanghaiRoutes } from './shanghai-route.ts'

// 5 号线过黄浦江的闵浦二桥摆在哪里：上层公路、下层双线，单塔。跨度照公开资料，位置、塔高和落地的匝道是示意。
// 桥跟着轨道走，不改轨道。依据见 data/shanghai/minpu-bridge.md。

export const BRIDGE_CONFIG: unknown = config

const { facts, drawn } = config
/** 示意高架的轨面高度，与 world/city-heights.ts 的 elevated 相同，测试里核对 */
const RAIL_Y_M = 11
/** 两条轨道相距 4 m，桥的中线在正中 */
const HALF_GAP_M = 2
/** 匝道先让开轨道，再下坡，落地前后各放平一点 */
const RAMP = { turnFromM: 10, turnToM: 150, dropFromM: 100, easeM: 20, stepM: 10 } as const
/** 离桥中线这么近，算桥和匝道占的地方 */
const ZONE_HALF_M = 60

interface Spot { readonly x: number; readonly z: number }
export interface BridgePoint extends Spot { readonly y: number }
export interface RiverBridge {
  readonly size: {
    readonly lengthM: number; readonly towerM: number; readonly railY: number; readonly roadY: number; readonly towerTopY: number
    readonly trussHalfM: number; readonly roadHalfM: number; readonly panels: number; readonly cablesPerSide: number; readonly laneAtM: number
  }
  /** 落在水里或岸上的支点，里程从主桥北端算 */
  readonly supportsM: readonly number[]
  /** 两条单向公路，顺着行车方向，从落地到落地 */
  readonly roads: readonly (readonly BridgePoint[])[]
  /** 主桥北端往南 s 米、往右 lateralM 米 */
  place(s: number, lateralM: number): Spot & { readonly heading: number }
  /** 离桥太远为 null */
  locate(x: number, z: number): { readonly s: number; readonly lateralM: number } | null
  /** 这里的轨道由主桥托着，不要普通桥墩 */
  readonly carries: (at: Spot) => boolean
  /** 主桥和匝道占的一带，沿途街道让开 */
  readonly takes: (at: Spot) => boolean
}

const clamp = (t: number) => Math.max(0, Math.min(1, t)), smooth = (t: number) => t * t * (3 - 2 * t)

export function createRiverBridge(routes: Pick<ShanghaiRoutes, 'route'>): RiverBridge {
  const route = routes.route(config.route), startM = route.stop(config.from).m + drawn.startM.value, lengthM = facts.lengthM.value, rampM = drawn.rampM.value
  const endM = facts.endSpanM.value, towerM = endM + facts.anchorSpanM.value, roadY = RAIL_Y_M + drawn.roadAboveRailM.value, roadHalfM = drawn.roadHalfM.value, laneAtM = roadHalfM / 2 + 0.15
  const place = (s: number, lateralM: number) => {
    const { x, z, headingRad: heading } = route.poseAt(startM + s), offM = lateralM - HALF_GAP_M
    return { x: x + Math.cos(heading) * offM, z: z + Math.sin(heading) * offM, heading }
  }
  const middle = place(lengthM / 2, 0), reachM = lengthM / 2 + rampM + ZONE_HALF_M * 2
  const locate = (x: number, z: number) => {
    if (Math.hypot(x - middle.x, z - middle.z) > reachM) return null
    const s = route.project(x, z).m - startM, at = place(s, 0)
    return { s, lateralM: (x - at.x) * Math.cos(at.heading) + (z - at.z) * Math.sin(at.heading) }
  }
  /** 主桥端头以外 awayM 处的公路：离中线多远、多高 */
  const offAt = (awayM: number) => laneAtM + (drawn.rampOffM.value - laneAtM) * smooth(clamp((awayM - RAMP.turnFromM) / (RAMP.turnToM - RAMP.turnFromM)))
  const yAt = (awayM: number) => [-1, 0, 1].reduce((sum, k) => sum + roadY * (1 - clamp((awayM + k * RAMP.easeM - RAMP.dropFromM) / (rampM - RAMP.easeM - RAMP.dropFromM))) / 3, 0)
  const marks = [...Array.from({ length: rampM / RAMP.stepM }, (_, i) => -rampM + i * RAMP.stepM), ...Array.from({ length: 37 }, (_, i) => lengthM * i / 36), ...Array.from({ length: rampM / RAMP.stepM }, (_, i) => lengthM + (i + 1) * RAMP.stepM)]
  const roads = [1, -1].map((side) => {
    const line = marks.map((s): BridgePoint => { const awayM = Math.max(-s, s - lengthM, 0), { x, z } = place(s, side * offAt(awayM)); return { x, y: yAt(awayM), z } })
    return side === 1 ? line : line.reverse()
  })
  const isWithin = (at: Spot, beyondM: number, halfM: number) => { const spot = locate(at.x, at.z); return spot !== null && spot.s >= -beyondM && spot.s <= lengthM + beyondM && Math.abs(spot.lateralM) < halfM }
  return {
    size: { lengthM, towerM, railY: RAIL_Y_M, roadY, towerTopY: roadY + drawn.towerAboveRoadM.value, trussHalfM: drawn.trussHalfM.value, roadHalfM, panels: drawn.panels.value, cablesPerSide: drawn.cablesPerSide.value, laneAtM },
    supportsM: [0, endM, towerM, lengthM], roads, place, locate,
    carries: (at) => isWithin(at, 0, 12), takes: (at) => isWithin(at, rampM - RAMP.easeM, ZONE_HALF_M),
  }
}

/** 别的城没有这座桥：长度是 0，什么都不画，也不占地方 */
const NO_BRIDGE: RiverBridge = {
  size: { lengthM: 0, towerM: 0, railY: 0, roadY: 0, towerTopY: 0, trussHalfM: 0, roadHalfM: 0, panels: 1, cablesPerSide: 0, laneAtM: 0 },
  supportsM: [], roads: [], place: () => ({ x: 0, z: 0, heading: 0 }), locate: () => null, carries: () => false, takes: () => false,
}
export const riverBridgeOf = (routes: Pick<ShanghaiRoutes, 'route'>): RiverBridge => (cityId() === 'shanghai' ? createRiverBridge(routes) : NO_BRIDGE)
