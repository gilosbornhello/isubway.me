import { BufferAttribute, BufferGeometry, Color, Mesh, Sphere, Vector3, type Material } from 'three'
import { overlap, sweep, ticks, without, type Outline, type Quad, type Range, type Section, type TrackFrame, type Vec3 } from './frame.ts'
import { BED_TILE_M, DITCH_HALF_M, finish, GRAIN_TILE_M, LAMP, lightRow, SLEEPER_EVERY_M, type Finish } from './materials.ts'

// 轨道。前一半是灰盒：平底、道床板、横纹和两根钢轨；后一半是正式的扫掠工具、道床和钢轨。
// 轨距见 docs/02 第 11.2 节，其余尺寸为推定。

/** 平底比轨面低多少。车站地面与它接平 */
export const FLOOR_HEIGHT_M = -0.3
export const FLOOR_HALF_WIDTH_M = 1.75
export const SLAB_HALF_WIDTH_M = 1.2

const GAUGE_M = 1.435
const RAIL_HEAD_M = 0.07
const SLAB_HEIGHT_M = -0.18
const STEP_M = 2.5
const TIE_EVERY_M = 2
const TIE_WIDTH_M = 0.25

const FLOOR = new Color(0x2b333a)
const SLAB = new Color(0x46515a)
const TIE = new Color(0x5d6a74)
const RAIL_TOP = new Color(0xe6eef3)
const RAIL_SIDE = new Color(0x1c2227)

const FLOOR_LINE: Outline = [[-FLOOR_HALF_WIDTH_M, FLOOR_HEIGHT_M], [FLOOR_HALF_WIDTH_M, FLOOR_HEIGHT_M]]
const SLAB_LINE: Outline = [
  // 侧面伸到平底以下，侧倾时不露缝
  [-SLAB_HALF_WIDTH_M, FLOOR_HEIGHT_M - 0.12], [-SLAB_HALF_WIDTH_M, SLAB_HEIGHT_M],
  [SLAB_HALF_WIDTH_M, SLAB_HEIGHT_M], [SLAB_HALF_WIDTH_M, FLOOR_HEIGHT_M - 0.12],
]
const TIE_LINE: Outline = [[-SLAB_HALF_WIDTH_M, SLAB_HEIGHT_M + 0.015], [SLAB_HALF_WIDTH_M, SLAB_HEIGHT_M + 0.015]]
/** 轨距量的是两根钢轨内侧面之间 */
const RAILS: readonly Outline[] = [-1, 1].map((side) => {
  const inner = side * GAUGE_M / 2, outer = side * (GAUGE_M / 2 + RAIL_HEAD_M)
  return [[inner, SLAB_HEIGHT_M], [inner, 0], [outer, 0], [outer, SLAB_HEIGHT_M]]
})

export function drawTrack(quad: Quad, frame: TrackFrame, range: Range): void {
  sweep(quad, frame, range, { stepM: STEP_M, outline: FLOOR_LINE, colors: [FLOOR] })
  sweep(quad, frame, range, { stepM: STEP_M, outline: SLAB_LINE, colors: [RAIL_SIDE, SLAB, RAIL_SIDE], onTrack: true })
  for (const m of ticks(range, TIE_EVERY_M)) {
    sweep(quad, frame, { fromM: m, toM: Math.min(m + TIE_WIDTH_M, range.toM) }, { stepM: TIE_WIDTH_M, outline: TIE_LINE, colors: [TIE], onTrack: true })
  }
  for (const outline of RAILS) {
    sweep(quad, frame, range, { stepM: STEP_M, outline, colors: [RAIL_SIDE, RAIL_TOP, RAIL_SIDE], onTrack: true })
  }
}

// ---- 正式轨道：扫掠工具 ----

/** m 是里程，算隧道灯光用，站内和车外的构件不用给；uv 是贴图坐标；light 是水渍图坐标，横的一格是一个灯距 */
export interface Corner { readonly m?: number; readonly at: Vec3; readonly normal: Vec3; readonly uv: readonly [number, number]; readonly light: readonly [number, number] }
/** 画一个四边形，从正面看逆时针 */
export type Pen = (a: Corner, b: Corner, c: Corner, d: Corner, finish: Finish) => void

/** 贴图坐标从它的整数倍处算起，数值小，跨分段也对得上：灯距、水渍、道床和颗粒的周期都能整除它 */
const PHASE_M = 120
const phaseOf = (m: number, fromM: number) => m - Math.floor(fromM / PHASE_M) * PHASE_M

export type Shape = readonly (readonly [lateral: number, height: number, across?: number])[]
export interface Loft {
  /** 从外面看顺时针：走向的左手边是正面 */
  readonly outline: Shape | ((m: number) => Shape)
  /** 每条边一个；少给时后面的都用最后一个 */
  readonly finishes: readonly Finish[]
  readonly stepM?: number
  readonly onTrack?: boolean
  /** 相邻两面共用法线，看起来是圆的。首尾须重合 */
  readonly isRound?: boolean
  /** 贴图一格多长。给了 across 的点按它算横向，否则按沿折线走过的长度 */
  readonly tileM?: number
  /** 每个点各取灯影。默认整条取中心处的，细小构件不会跨过灯影图的接缝 */
  readonly isLitByPoint?: boolean
  /** 给了就把几段并成一段，只要中间每个点离直线不到这么远。直道上一大片面只剩几块 */
  readonly slackM?: number
}

/** 2.5 m 一段，在最小半径 323 m 处离弧线 2.4 mm */
const LOFT_STEP_M = 2.5

/** 把截面沿线路拉成面。站内、站外分开画，取不同的灯影 */
export function loft(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[], shape: Loft): void {
  for (const part of without(range, halls)) loftPart(pen, frame, part, false, shape)
  for (const hall of halls) {
    const part = overlap(range, hall)
    if (part) loftPart(pen, frame, part, true, shape)
  }
}

function loftPart(pen: Pen, frame: TrackFrame, part: Range, isHall: boolean, shape: Loft): void {
  const { outline, finishes, stepM = LOFT_STEP_M, onTrack = false, isRound = false, tileM = GRAIN_TILE_M, isLitByPoint = false, slackM } = shape
  const cut = (m: number) => {
    const section = frame.at(m), place = onTrack ? section.placeOnTrack : section.place
    const points = typeof outline === 'function' ? outline(m) : outline
    const along = phaseOf(m, part.fromM), middle = centreOf(points), base = place(0, 0)
    let walkedM = 0
    return points.map(([lateral, height, across], i) => {
      const last = points[i - 1]
      if (last) walkedM += Math.hypot(lateral - last[0], height - last[1])
      const [litLateral, litHeight] = isLitByPoint ? [lateral, height] : middle
      return {
        m, at: place(lateral, height),
        uv: [(across ?? walkedM) / tileM, along / tileM] as const,
        light: [along / LAMP.everyM, lightRow(litLateral, litHeight, isHall)] as const,
        normals: normalsAt(points, i, isRound).map(([x, y]) => minus(place(x, y), base)),
      }
    })
  }
  let near = cut(part.fromM)
  const every = [...ticks(part, stepM).filter((tick) => tick > part.fromM), part.toM].map((m) => ({ m, at: cut(m) })), first = { m: part.fromM, at: near }
  const kept = slackM === undefined ? every : unbent([first, ...every], (a, b, own) => b.m - a.m <= MERGED_M + 1e-6 && own.at.every(({ at }, i) => { const p = a.at[i]?.at, q = b.at[i]?.at; return p !== undefined && q !== undefined && offLine(at, p, q, (own.m - a.m) / (b.m - a.m)) < slackM }))
  for (const { at: far } of kept) {
    for (let i = 0; i + 1 < near.length; i++) {
      const a = near[i], b = near[i + 1], c = far[i + 1], d = far[i], face = finishes[i] ?? finishes.at(-1)
      const na = a?.normals[1], nb = b?.normals[0], nc = c?.normals[0], nd = d?.normals[1]
      if (a && b && c && d && na && nb && nc && nd && face) pen({ ...a, normal: na }, { ...b, normal: nb }, { ...c, normal: nc }, { ...d, normal: nd }, face)
    }
    near = far
  }
}

const offLine = (at: Vec3, a: Vec3, b: Vec3, t: number): number => Math.hypot(a[0] + (b[0] - a[0]) * t - at[0], a[1] + (b[1] - a[1]) * t - at[1], a[2] + (b[2] - a[2]) * t - at[2])
/** 并出来的一段最长多少。再长省不了几块面，顶点太稀也不好查对 */
export const MERGED_M = 24
/** 从头往后走，能并就并，返回留下的断面（不含第一个）。isOn：own 是不是落在 a、b 的连线上 */
export function unbent<T>(cuts: readonly T[], isOn: (a: T, b: T, own: T) => boolean): T[] {
  const out: T[] = []
  let from = 0
  while (from < cuts.length - 1) {
    let to = from + 1
    const a = cuts[from]
    for (; a !== undefined && to + 1 < cuts.length; to++) {
      const b = cuts[to + 1]
      if (b === undefined || !cuts.slice(from + 1, to + 1).every((own) => isOn(a, b, own))) break
    }
    const kept = cuts[to]
    if (kept !== undefined) out.push(kept)
    from = to
  }
  return out
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

function centreOf(points: Shape): readonly [number, number] {
  let lateral = 0, height = 0
  for (const [x, y] of points) { lateral += x; height += y }
  return [lateral / points.length, height / points.length]
}

type Flat = readonly [number, number]
/** 第 i 个点上，前一条边和后一条边的法线 */
function normalsAt(points: Shape, i: number, isRound: boolean): readonly [Flat, Flat] {
  const last = points.length - 1
  const side = (from: number): Flat => {
    const a = points[from], b = points[from + 1]
    if (!a || !b) return [0, 1]
    const x = b[0] - a[0], y = b[1] - a[1], length = Math.hypot(x, y) || 1
    return [-y / length, x / length]
  }
  const before = side(i > 0 ? i - 1 : isRound ? last - 1 : 0), after = side(i < last ? i : isRound ? 0 : last - 1)
  if (!isRound) return [before, after]
  const x = before[0] + after[0], y = before[1] + after[1], length = Math.hypot(x, y) || 1
  return [[x / length, y / length], [x / length, y / length]]
}

/** skinM：打光和花纹按哪处的里程算，不写就是 m */
export interface CapOptions { readonly isHall?: boolean; readonly isAway?: boolean; readonly onTrack?: boolean; readonly skinM?: number }

/** m 处一面横着的墙，在两条折线之间：lower 在下、upper 在上时朝来车，isAway 则背向来车。封构件端头，也画站口端墙 */
export function drawCap(pen: Pen, frame: TrackFrame, m: number, lower: Outline, upper: Outline, face: Finish, { isHall = false, isAway = false, onTrack = false, skinM = m }: CapOptions = {}): void {
  const section = frame.at(m), place = onTrack ? section.placeOnTrack : section.place
  const sign = isAway ? 1 : -1
  const normal: Vec3 = [sign * Math.sin(section.heading), 0, -sign * Math.cos(section.heading)]
  const corner = ([lateral, height]: Flat): Corner => ({
    m: skinM, at: place(lateral, height), normal, uv:[lateral / GRAIN_TILE_M, height / GRAIN_TILE_M],
    light: [phaseOf(skinM, skinM) / LAMP.everyM, lightRow(lateral, height, isHall)],
  })
  for (let i = 0; i + 1 < lower.length; i++) {
    const p = lower[i], q = lower[i + 1], r = upper[i + 1], s = upper[i]
    if (!p || !q || !r || !s) continue
    if (isAway) pen(corner(q), corner(p), corner(s), corner(r), face)
    else pen(corner(p), corner(q), corner(r), corner(s), face)
  }
}

/** 左上起顺时针，首尾重合。四条边依次是上、右、下、左 */
export const rectangle = (left: number, right: number, bottom: number, top: number): Shape => [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]]

export interface Bar { readonly outline: Shape; readonly finishes: readonly Finish[]; readonly cap?: Finish; readonly onTrack?: boolean }

/** 短构件：侧面加朝来车的端头。背面永远看不到，不画。outline 前三个角定出端头的平行四边形 */
export function drawBar(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[], { outline, finishes, cap = finishes.at(-1), onTrack = false }: Bar): void {
  loft(pen, frame, range, halls, { outline, finishes, onTrack, stepM: PHASE_M })
  const [a, b, c] = outline
  if (!a || !b || !c || !cap) return
  const isHall = halls.some(({ fromM, toM }) => range.fromM >= fromM && range.fromM < toM)
  const corner = [a[0] + c[0] - b[0], a[1] + c[1] - b[1]] as const
  drawCap(pen, frame, range.fromM, [corner, [c[0], c[1]]], [[a[0], a[1]], [b[0], b[1]]], cap, { isHall, onTrack })
}

// ---- 正式轨道：道床和钢轨 ----

/** 沟底要高过平底，不然两个面会抢着显示 */
const DITCH_HEIGHT_M = -0.27
const BED_SLAB: Shape = ([
  [-SLAB_HALF_WIDTH_M, FLOOR_HEIGHT_M - 0.12, -SLAB_HALF_WIDTH_M - 0.24], [-SLAB_HALF_WIDTH_M, SLAB_HEIGHT_M],
  [-DITCH_HALF_M, SLAB_HEIGHT_M], [-DITCH_HALF_M + 0.03, DITCH_HEIGHT_M], [DITCH_HALF_M - 0.03, DITCH_HEIGHT_M], [DITCH_HALF_M, SLAB_HEIGHT_M],
  [SLAB_HALF_WIDTH_M, SLAB_HEIGHT_M], [SLAB_HALF_WIDTH_M, FLOOR_HEIGHT_M - 0.12, SLAB_HALF_WIDTH_M + 0.24],
] as Shape).map(([lateral, height, across = lateral]) => [lateral, height, across + BED_TILE_M / 2])
/** 道床板两侧到墙脚的低处，内缘压在板下，外缘埋进管片。借用贴图上水沟那一条，所以是湿的 */
const GUTTERS: readonly Shape[] = [-1, 1].map((side) => {
  const inner = side * (SLAB_HALF_WIDTH_M - 0.1), outer = side * (FLOOR_HALF_WIDTH_M + 0.05)
  return [[Math.min(inner, outer), FLOOR_HEIGHT_M, BED_TILE_M / 2 - 0.1], [Math.max(inner, outer), FLOOR_HEIGHT_M, BED_TILE_M / 2 + 0.1]]
})
/** 道床的质地全在贴图里，这里只占位 */
const PLAIN = finish(0xffffff, 1)

export function drawBed(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  const common = { finishes: [PLAIN], tileM: BED_TILE_M, isLitByPoint: true }
  loft(pen, frame, range, halls, { ...common, outline: BED_SLAB, onTrack: true })
  // 站内地面由车站画
  for (const part of without(range, halls)) for (const outline of GUTTERS) loft(pen, frame, part, [], { ...common, outline })
}

const POLISHED = finish(0xf1f4f5, 0.24, 1)
const SHOULDER = finish(0xb9b4ac, 0.34, 1)
const RUST = finish(0x5b4334, 0.78, 0.25)
const FASTENER = finish(0x2c2a28, 0.62, 0.4)

/** 60 kg/m 钢轨的大致轮廓，推定。轨头顶宽与灰盒相同，轨底落在道床板上 */
const RAIL_SHAPES: readonly Shape[] = [-1, 1].map((side) => {
  const c = side * (GAUGE_M + RAIL_HEAD_M) / 2, head = RAIL_HEAD_M / 2
  return [
    [c - 0.075, SLAB_HEIGHT_M], [c - 0.075, -0.164], [c - 0.01, -0.148], [c - 0.01, -0.052], [c - head, -0.04], [c - head, -0.009], [c - head + 0.009, 0],
    [c + head - 0.009, 0], [c + head, -0.009], [c + head, -0.04], [c + 0.01, -0.052], [c + 0.01, -0.148], [c + 0.075, -0.164], [c + 0.075, SLAB_HEIGHT_M],
  ]
})
/** 轨顶磨亮，两肩次之，其余是锈 */
const RAIL_FINISHES = [RUST, RUST, RUST, RUST, SHOULDER, SHOULDER, POLISHED, SHOULDER, SHOULDER, RUST]

export function drawRails(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const outline of RAIL_SHAPES) loft(pen, frame, range, halls, { outline, finishes: RAIL_FINISHES, onTrack: true })
}

/** 扣件底板半宽、半长和顶面高度，推定 */
const FASTENER_HALF_M = [0.15, 0.07] as const
const FASTENER_TOP_M = -0.138

/** 扣件：每根轨枕上一块，钢轨从中间穿过 */
export function drawFasteners(pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[]): void {
  for (const fromM of ticks(range, SLEEPER_EVERY_M)) {
    const middleM = fromM + SLEEPER_EVERY_M / 2, part = { fromM: middleM - FASTENER_HALF_M[1], toM: middleM + FASTENER_HALF_M[1] }
    for (const side of [-1, 1]) {
      const c = side * (GAUGE_M + RAIL_HEAD_M) / 2
      drawBar(pen, frame, part, halls, { outline: rectangle(c - FASTENER_HALF_M[0], c + FASTENER_HALF_M[0], SLAB_HEIGHT_M, FASTENER_TOP_M).slice(0, 3), finishes: [FASTENER], onTrack: true })
    }
  }
}

// ---- 正式网格 ----

export interface SurfaceMesh {
  readonly mesh: Mesh
  /** 清空后重画。顶点相对 origin 存放；bounds 用来判断在不在画面里 */
  refill(origin: Section, bounds: Sphere, draw: (pen: Pen) => void): void
  dispose(): void
}

/** 容量固定，反复重填，不新建显存 */
export function createSurfaceMesh(capacity: number, material: Material): SurfaceMesh {
  const geometry = new BufferGeometry()
  const add = (name: string, size: number): BufferAttribute => {
    const buffer = new BufferAttribute(new Float32Array(capacity * 4 * size), size)
    geometry.setAttribute(name, buffer)
    return buffer
  }
  const position = add('position', 3), normal = add('normal', 3), uv = add('uv', 2), uv1 = add('uv1', 2), color = add('color', 3), quality = add('finish', 3), chainM = add('chainM', 1)
  const buffers = [position, normal, uv, uv1, color, quality, chainM]
  const indices = new Uint32Array(capacity * 6)
  for (let i = 0; i < capacity; i++) indices.set([0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner), i * 6)
  geometry.setIndex(new BufferAttribute(indices, 1))
  const mesh = new Mesh(geometry, material)

  return {
    mesh,
    refill(origin, bounds, draw) {
      let count = 0
      draw((a, b, c, d, face) => {
        if (count >= capacity) throw new RangeError(`四边形超过容量 ${capacity}`)
        let i = count++ * 4
        for (const { m = 0, at: [x, y, z], normal: [nx, ny, nz], uv: [u, v], light: [lightU, lightV] } of [a, b, c, d]) {
          chainM.setX(i, m)
          position.setXYZ(i, x - origin.x, y - origin.y, z - origin.z)
          normal.setXYZ(i, nx, ny, nz)
          uv.setXY(i, u, v)
          uv1.setXY(i, lightU, lightV)
          color.setXYZ(i, face.color.r, face.color.g, face.color.b)
          quality.setXYZ(i, face.roughness, face.metalness, face.glow)
          i++
        }
      })
      for (const buffer of buffers) {
        buffer.clearUpdateRanges()
        buffer.addUpdateRange(0, count * 4 * buffer.itemSize) // 没用到的后半截不必传
        buffer.needsUpdate = true
      }
      geometry.setDrawRange(0, count * 6)
      geometry.boundingSphere = bounds
      mesh.visible = count > 0
    },
    dispose: () => geometry.dispose(),
  }
}

/** 一段线路连同两旁 marginM 以内的外接球，相对 origin */
export function boundsOf(frame: TrackFrame, { fromM, toM }: Range, origin: Section, marginM: number): Sphere {
  const a = frame.at(fromM), b = frame.at(toM)
  const centre = new Vector3((a.x + b.x) / 2 - origin.x, (a.y + b.y) / 2 - origin.y, (a.z + b.z) / 2 - origin.z)
  return new Sphere(centre, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 2 + marginM)
}
