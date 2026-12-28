import { BufferAttribute, BufferGeometry, Mesh, type Color, type Material } from 'three'
import { createTrackGeometry } from '../line/alignment.ts'
import type { Line } from '../line/schema.ts'

// 沿线坐标、场景原点和可复用的色块网格，见 docs/02 第 5.2、11.1 节。

export type Vec3 = readonly [x: number, y: number, z: number]
export interface Range { readonly fromM: number; readonly toM: number }

/** 线路上一处的横截面。lateral 向右为正，height 从轨面算起，单位 m */
export interface Section {
  readonly x: number; readonly y: number; readonly z: number
  readonly heading: number
  /** 弧度，向右倾为正 */
  readonly cant: number
  /** 弧度，上坡为正 */
  readonly slope: number
  /** 不随超高倾斜：隧道、站台、标牌 */
  place(lateral: number, height: number): Vec3
  /** 随超高倾斜：钢轨、道床、列车 */
  placeOnTrack(lateral: number, height: number): Vec3
}
export interface TrackFrame extends Range {
  /** 超出线路两端时取端点 */
  at(m: number): Section
}

const ORIGIN_STEP_M = 200
/** 降码分界处算出的超高在 1 m 内突变约 1°，前后各取这么长平均，免得画面一顿 */
const CANT_BLEND_M = 5
/** 变坡点同理，用前后两点连线的坡度 */
const SLOPE_BLEND_M = 10

export function createTrackFrame(line: Line): TrackFrame {
  const geometry = createTrackGeometry(line)
  const { fromM, toM } = geometry
  const clamp = (m: number) => Math.max(fromM, Math.min(toM, m))

  const cantAt = (m: number) => {
    let sum = 0
    for (let d = -CANT_BLEND_M; d <= CANT_BLEND_M; d++) sum += geometry.poseAt(clamp(m + d)).cant
    return sum / (2 * CANT_BLEND_M + 1)
  }
  const slopeAt = (m: number) => {
    const back = clamp(m - SLOPE_BLEND_M), ahead = clamp(m + SLOPE_BLEND_M)
    return Math.atan((geometry.poseAt(ahead).y - geometry.poseAt(back).y) / (ahead - back))
  }

  return {
    fromM, toM,
    at(anyM) {
      const m = clamp(anyM)
      const { x, y, z, heading } = geometry.poseAt(m)
      const cant = cantAt(m)
      const east = Math.cos(heading), south = Math.sin(heading)
      const place = (lateral: number, height: number): Vec3 => [x + east * lateral, y + height, z + south * lateral]
      return {
        x, y, z, heading, cant, slope: slopeAt(m), place,
        placeOnTrack: (lateral, height) => place(
          lateral * Math.cos(cant) + height * Math.sin(cant),
          height * Math.cos(cant) - lateral * Math.sin(cant),
        ),
      }
    },
  }
}

/** 场景原点所在里程。只由车头里程决定，所以重开、倒回都得到同一个原点 */
export function originMAt({ fromM }: Range, frontM: number): number {
  return fromM + Math.floor((frontM - fromM) / ORIGIN_STEP_M) * ORIGIN_STEP_M
}

export const contains = ({ fromM, toM }: Range, m: number): boolean => m >= fromM && m < toM

export function overlap(a: Range, b: Range): Range | null {
  const fromM = Math.max(a.fromM, b.fromM), toM = Math.min(a.toM, b.toM)
  return fromM < toM ? { fromM, toM } : null
}

/** range 去掉各个 holes 之后剩下的部分 */
export function without(range: Range, holes: readonly Range[]): Range[] {
  return holes.reduce<Range[]>((rest, hole) => rest.flatMap((part) => [
    { fromM: part.fromM, toM: Math.min(part.toM, hole.fromM) },
    { fromM: Math.max(part.fromM, hole.toM), toM: part.toM },
  ].filter(({ fromM, toM }) => fromM < toM)), [range])
}

/** range 内 stepM 的整数倍里程，跨分段也对得上 */
export function ticks({ fromM, toM }: Range, stepM: number): number[] {
  const list: number[] = []
  for (let i = Math.ceil(fromM / stepM); i * stepM < toM; i++) list.push(i * stepM)
  return list
}

export type Quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, color: Color) => void
export type Outline = readonly (readonly [lateral: number, height: number])[]
export interface Sweep {
  readonly stepM: number
  /** 相邻两点之间一个色块，按 colors 的次序上色 */
  readonly outline: Outline | ((m: number) => Outline)
  readonly colors: readonly Color[]
  readonly onTrack?: boolean
}

/** 把截面折线沿线路拉成面 */
export function sweep(quad: Quad, frame: TrackFrame, range: Range, { stepM, outline, colors, onTrack = false }: Sweep): void {
  const pointsAt = (m: number) => {
    const section = frame.at(m)
    const place = onTrack ? section.placeOnTrack : section.place
    return (typeof outline === 'function' ? outline(m) : outline).map(([lateral, height]) => place(lateral, height))
  }
  let near = pointsAt(range.fromM)
  for (const m of [...ticks(range, stepM).filter((tick) => tick > range.fromM), range.toM]) {
    const far = pointsAt(m)
    colors.forEach((color, i) => {
      const a = near[i], b = near[i + 1], c = far[i + 1], d = far[i]
      if (a && b && c && d) quad(a, b, c, d, color)
    })
    near = far
  }
}

export interface QuadMesh {
  readonly mesh: Mesh
  /** 清空后重画。顶点相对 origin 存放，数值小，单精度也够 */
  refill(origin: Section, draw: (quad: Quad) => void): void
  dispose(): void
}

/** 容量固定的色块网格，反复重填，不新建显存 */
export function createQuadMesh(capacity: number, material: Material): QuadMesh {
  const positions = new BufferAttribute(new Float32Array(capacity * 12), 3)
  const colors = new BufferAttribute(new Float32Array(capacity * 12), 3)
  const indices = new Uint32Array(capacity * 6)
  for (let i = 0; i < capacity; i++) indices.set([0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner), i * 6)
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  geometry.setIndex(new BufferAttribute(indices, 1))
  const mesh = new Mesh(geometry, material)
  mesh.frustumCulled = false // 内容一直在换，包围球不可靠；一共只有几个网格

  return {
    mesh,
    refill(origin, draw) {
      let count = 0
      draw((a, b, c, d, color) => {
        if (count >= capacity) throw new RangeError(`色块超过容量 ${capacity}`)
        for (const [corner, [x, y, z]] of [a, b, c, d].entries()) {
          positions.setXYZ(count * 4 + corner, x - origin.x, y - origin.y, z - origin.z)
          colors.setXYZ(count * 4 + corner, color.r, color.g, color.b)
        }
        count++
      })
      positions.needsUpdate = true
      colors.needsUpdate = true
      geometry.setDrawRange(0, count * 6)
    },
    dispose: () => geometry.dispose(),
  }
}

/** from 以前是 0，to 以后是 1，中间两头缓 */
export const smooth = (from: number, to: number, value: number): number => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t) }
