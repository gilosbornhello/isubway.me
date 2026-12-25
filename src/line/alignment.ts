// 运行时线形查询，见 docs/02 第 5.2 节。只读离线采样，不拟合。
import type { Line, ProfilePoint } from './schema.ts'

/** 三维坐标：x 东、y 上、z 南。curvature 单位 1/m，grade 为 ‰，cant 为弧度；曲率和侧倾右弯为正 */
export interface TrackPose { x: number; y: number; z: number; heading: number; curvature: number; grade: number; cant: number }
export interface TrackGeometry { fromM: number; toM: number; poseAt(m: number): TrackPose }

const CANT_FACTOR = 11.8
const MAX_CANT_MM = 120
const CANT_BASE_MM = 1500

export function createTrackGeometry(line: Line): TrackGeometry {
  const { fromM, stepM } = line.alignment
  const blocks = line.blocks.value
  // 坡度和侧倾先按采样点算好，查询时就不必再找分区
  const poses = line.samples.map(([x, north, heading, curvaturePerKm, y], i): TrackPose => {
    const m = fromM + i * stepM
    const curvature = curvaturePerKm / 1000
    const codeKmh = (blocks.find((block) => m < block.toM) ?? blocks.at(-1))?.clearCodeKmh ?? 0
    const cantMm = Math.min(MAX_CANT_MM, CANT_FACTOR * codeKmh * codeKmh * Math.abs(curvature))
    return { x, y, z: -north, heading, curvature, grade: profileAt(line.profile.value, m).grade, cant: Math.sign(curvature) * cantMm / CANT_BASE_MM }
  })
  const toM = fromM + (poses.length - 1) * stepM

  return {
    fromM, toM,
    poseAt(m) {
      const position = (m - fromM) / stepM
      const i = Math.min(Math.floor(position), poses.length - 2)
      const a = poses[i], b = poses[i + 1]
      if (!(m >= fromM && m <= toM) || !a || !b) throw new RangeError(`里程 ${m} 不在 ${fromM} 至 ${toM} 内`)
      const t = position - i
      const mix = (key: keyof TrackPose) => a[key] + (b[key] - a[key]) * t
      return { x: mix('x'), y: mix('y'), z: mix('z'), heading: mix('heading'), curvature: mix('curvature'), grade: mix('grade'), cant: mix('cant') }
    },
  }
}

/** 变坡点取右侧坡段，与分区边界的取法一致 */
export function profileAt(profile: readonly ProfilePoint[], m: number): { elevation: number; grade: number } {
  const next = profile.findIndex(([at]) => at > m)
  const i = next < 0 ? profile.length - 1 : Math.max(1, next)
  const a = profile[i - 1], b = profile[i]
  if (!a || !b) throw new Error('纵断面至少要有两点')
  const slope = (b[1] - a[1]) / (b[0] - a[0])
  return { elevation: a[1] + slope * (m - a[0]), grade: slope * 1000 }
}
