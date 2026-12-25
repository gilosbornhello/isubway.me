import type { Vec3 } from '../../src/world/frame.ts'
import { planStations, type StationPlan } from '../../src/world/station.ts'
import { frame, line, vector } from './visual-tunnel.shared.ts'

// 车站测试共用：三座站的布局，和把顶点换回站内坐标的尺子。站台在直线上，所以一座站用一把尺子就够

export const plans = planStations(line)
export interface Spot { readonly m: number; readonly lateral: number; readonly height: number }
/** 站内坐标：m 是里程，lateral 向右为正，height 从轨面算起 */
export function rulerOf({ platform }: Pick<StationPlan, 'platform'>): (at: Vec3) => Spot {
  const middleM = (platform.fromM + platform.toM) / 2, section = frame.at(middleM), zero = vector(section.place(0, 0))
  const right = vector(section.place(1, 0)).sub(zero), up = vector(section.place(0, 1)).sub(zero), ahead = up.clone().cross(right)
  return (at) => {
    const offset = vector(at).sub(zero)
    return { m: middleM + offset.dot(ahead), lateral: offset.dot(right), height: offset.dot(up) }
  }
}

/** 精确的尺子：找到这一点所在的那个截面，按它自己的位置和方向量。线路坐标取整到毫米、段间略有折角，都不进读数 */
export function measureLocally(at: Vec3, nearM: number): Spot {
  let m = nearM
  for (let i = 0; i < 12; i++) {
    const { x, y, z, heading } = frame.at(m), east = at[0] - x, south = at[2] - z
    const offM = east * Math.sin(heading) - south * Math.cos(heading)
    if (Math.abs(offM) < 1e-9) return { m, lateral: east * Math.cos(heading) + south * Math.sin(heading), height: at[1] - y }
    m += offM
  }
  throw new Error(`${nearM} 附近找不到这一点所在的截面`)
}
