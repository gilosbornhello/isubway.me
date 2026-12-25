import { insideOf } from '../audio/moment.ts'
import type { SoundMoment } from '../audio/params.ts'
import type { MetroRules, MetroSnapshot } from '../core/metro.ts'
import type { Fleet } from '../line/metro-fleet.ts'
import type { RouteGeometry } from '../line/shanghai-route.ts'
import type { Structure } from '../line/shanghai-schema.ts'

// 全网驾驶：仿真快照加上线路走向，换成声音要听的一刻。只看，不影响仿真。

export interface RidePlace { readonly cover: number; readonly viaduct: number; readonly room: number; readonly curvature: number }
export interface RideSound {
  /** 耳朵在这个里程时的空间和弯道。环线可以越过接头 */
  placeAt(m: number): RidePlace
  /** 前后一百多米平均有多弯，车身侧倾用：地图折线一节节转，照着倾会左右乱晃 */
  bendAt(m: number): number
  /** drive 是动力和制动给出的加速度，取自仿真状态。away 是镜头远近 */
  momentOf(now: MetroSnapshot, drive: number, away: number): SoundMoment
}
export interface RideSoundOptions { readonly route: RouteGeometry; readonly fleet: Fleet; readonly rules: MetroRules; /** 画面里轨面比路面低多少。给了才能对准画出来的洞口 */ readonly depthAt?: (m: number) => number }

/** 人坐在车头后面这么远 */
const EAR_M = 2
/** 前后各看这么远的走向来算弯，地图折线的小折角不会当成急弯 */
const BEND_REACH_M = 30
/** 电制动从这里开始退、到这里退完，与车辆包相同 */
const ELECTRIC_ZERO_MS = 3 / 3.6, ELECTRIC_FULL_MS = 8 / 3.6
/** 制动力够了所需的这么多，就不再催 */
const ENOUGH = 0.85
/** 慢速对位没有手柄，给一点点电机声 */
const CREEP_SHARE = 0.15
const clamp = (value: number): number => Math.max(0, Math.min(1, value))

/** 坡道埋到这么深，画面里才进洞，与 src/world/exterior-path.ts 的 TROUGH.deepM 相同 */
const PORTAL_DEPTH_M = 5
const SEARCH_M = 500, SEARCH_STEP_M = 3

/** 从资料的分界往洞里找到画出来的洞口；分界处已经够深就往外找。inward 是往洞里走的方向 */
function portalOf(edgeM: number, inward: 1 | -1, depthAt: (m: number) => number): number {
  const isDeep = (m: number): boolean => depthAt(m) >= PORTAL_DEPTH_M, starts = isDeep(edgeM), step = SEARCH_STEP_M * (starts ? -inward : inward)
  for (let m = edgeM; Math.abs(m - edgeM) < SEARCH_M; m += step) if (isDeep(m) !== starts) return m
  return edgeM
}

export function createRideSound({ route, fleet, rules, depthAt }: RideSoundOptions): RideSound {
  const { lengthM, loop } = route, structures = route.structures.map((span, i, all) => (!depthAt || span.structure !== 'underground' ? span : {
    ...span, fromM: i > 0 ? portalOf(span.fromM, 1, depthAt) : span.fromM, toM: i < all.length - 1 ? portalOf(span.toM, -1, depthAt) : span.toM,
  })), laps = loop ? [-lengthM, 0, lengthM] : [0]
  /** 某种高低占几分。相邻两段的过渡加起来正好是 1 */
  const shareOf = (kind: Structure, m: number): number => clamp(structures.reduce((sum, { structure, fromM, toM }, i) => {
    if (structure !== kind) return sum
    const from = !loop && i === 0 ? -Infinity : fromM, to = !loop && i === structures.length - 1 ? Infinity : toM
    return sum + laps.reduce((part, lap) => part + insideOf(m + lap, from, to), 0)
  }, 0))
  const roomAt = (m: number): number => Math.max(...route.info.stops.flatMap((stop) => laps.map((lap) => insideOf(m + lap, stop.m - fleet.lengthM, stop.m + 8))))
  function curvatureAt(m: number): number {
    const [from, to] = [m - BEND_REACH_M, m + BEND_REACH_M].map((at) => (loop ? at : Math.max(0, Math.min(lengthM, at)))) as [number, number] // 上面正好两项
    return to > from ? (route.poseAt(to).headingRad - route.poseAt(from).headingRad) / (to - from) : 0
  }
  function placeAt(m: number): RidePlace {
    const local = loop ? m - Math.floor(m / lengthM) * lengthM : m
    return { cover: shareOf('underground', local), viaduct: shareOf('elevated', local), room: roomAt(local), curvature: curvatureAt(m) }
  }
  return {
    placeAt,
    bendAt: (m) => [-40, -20, 0, 20, 40].reduce((sum, d) => sum + curvatureAt(m + d) / 5, 0),
    momentOf({ timeS, x, v, door, emergency, creeping, assisting, shouldBrake, needMs2, finished }, drive, away) {
      const speedMs = Math.abs(v), power = speedMs > rules.fullForceToMs ? rules.fullForceToMs / speedMs : 1
      return {
        ...placeAt(x - EAR_M), timeS, speedMs, away,
        tractionRatio: creeping ? CREEP_SHARE : clamp(drive / (rules.startAccelMs2 * power)), brakeRatio: emergency ? 1 : clamp(-drive / rules.serviceBrakeMs2),
        electricShare: emergency ? 0 : clamp((speedMs - ELECTRIC_ZERO_MS) / (ELECTRIC_FULL_MS - ELECTRIC_ZERO_MS)),
        door: door.state, doorProgress: door.progress,
        alarm: emergency ? 'emergency' : shouldBrake && !assisting && speedMs > 1 && -drive < needMs2 * ENOUGH ? 'overspeed' : null,
        isOver: finished,
      }
    },
  }
}
