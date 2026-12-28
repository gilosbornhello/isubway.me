import { Vector3 } from 'three'
import { overlap, without, type Range, type Section, type TrackFrame, type Vec3 } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { loft, type Corner, type Loft, type Pen } from './track-mesh.ts'

// 铁路近景的共用工具：哪一段画细、哪一段化简，任意两点之间的杆和线，以及着色器认的几种面。

/** 车头大概在哪、从哪里看。线路每 30 m 重画一次，细的一段跟着挪 */
export interface RailView { readonly atM: number; readonly isCab: boolean; /** 车头真在哪里。一律化简着画的，atM 放得极远，线画多粗要照这个；null 是不知道 */ readonly eyeM?: number | null }

/** 直道上并段的放样。8 mm 以内的出入，凑近看也看不出 */
export const SLACK_M = 0.008
export const lay = (pen: Pen, frame: TrackFrame, range: Range, halls: readonly Range[], shape: Loft): void => loft(pen, frame, range, halls, { ...shape, slackM: SLACK_M })

/** 往后、往前各多远以内算近处 */
export interface Reach { readonly behindM: number; readonly aheadM: number }
/** 把一段分成近处和远处。没有给 view 就全算近处。outside 是从车外看时的近处：车身底下看不见，镜头也离得远 */
export function banded(range: Range, view: RailView | undefined, cab: Reach, outside: Reach = cab): { readonly near: Range | null; readonly far: readonly Range[] } {
  if (!view) return { near: range, far: [] }
  const { behindM, aheadM } = view.isCab ? cab : outside, near = overlap(range, { fromM: view.atM - behindM, toM: view.atM + aheadM })
  return { near, far: near ? without(range, [near]) : [range] }
}

/**
 * 着色器在平面上补的细节，记在漆面的金属度里，是 WAY_KIND 之外的小数：
 * ballast 道砟和轨枕，slab 整体道床和支承块，cast 现浇混凝土（接缝、水渍），lid 电缆槽盖板，tile 站台地砖，tactile 盲道，drain 道床中间的水沟，soil 剖开的土（横坐标是离地面多深），lagging 支护桩之间的喷浆面。
 * ballast 到 lid 的贴图横坐标是离中线多少米。
 */
export const RAIL_KIND = { ballast: 0.1, slab: 0.2, cast: 0.3, lid: 0.4, tile: 0.15, tactile: 0.25, drain: 0.35, soil: 0.45, lagging: 0.49 } as const
export type RailKind = keyof typeof RAIL_KIND
export const railFinish = (hex: number, roughness: number, kind: RailKind, base = 0): Finish => finish(hex, roughness, base + RAIL_KIND[kind])

/** 轨枕、支承块隔多远一根。推定，取常见的每公里 1667 根 */
export const SLEEPER_M = 0.6

const NO_MAP = [0, 0] as const
const d = new Vector3(), u = new Vector3(), v = new Vector3(), UP = new Vector3(0, 1, 0)
/** 世界坐标里两点之间的一根杆，count 边形，两头不封。m 是两头的里程，算隧道灯光用 */
export function tube(pen: Pen, a: Vec3, b: Vec3, halfM: number | readonly [number, number], face: Finish, m: readonly [number, number], count = 4): void {
  d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
  if (d.lengthSq() < 1e-8) return
  u.crossVectors(d.normalize(), Math.abs(d.y) > 0.99 ? v.set(1, 0, 0) : UP).normalize()
  v.crossVectors(u, d)
  const [ra, rb] = typeof halfM === 'number' ? [halfM, halfM] : halfM
  const ring = Array.from({ length: count + 1 }, (_, i) => { const t = (i + 0.5) * 2 * Math.PI / count, c = Math.cos(t), s = Math.sin(t); return [u.x * c + v.x * s, u.y * c + v.y * s, u.z * c + v.z * s] as const })
  const corner = (at: Vec3, n: Vec3, r: number, own: number): Corner => ({ m: own, at: [at[0] + n[0] * r, at[1] + n[1] * r, at[2] + n[2] * r], normal: n, uv: NO_MAP, light: NO_MAP })
  for (let i = 0; i < count; i++) {
    const p = ring[i], q = ring[i + 1]
    if (!p || !q) continue
    pen(corner(a, p, ra, m[0]), corner(a, q, ra, m[0]), corner(b, q, rb, m[1]), corner(b, p, rb, m[1]), face)
  }
}
export const between = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** 同一次重画里，同一处断面只算一次 */
export function remembered(frame: TrackFrame): TrackFrame & { forget(): void } {
  const known = new Map<number, Section>()
  return {
    fromM: frame.fromM, toM: frame.toM,
    at(m) {
      const own = known.get(m) ?? frame.at(m)
      known.set(m, own)
      return own
    },
    forget: () => known.clear(),
  }
}

/** 方块：四周加两头。openBelow 不画底 */
export function brick(pen: Pen, frame: TrackFrame, { fromM, toM }: Range, [left, right]: readonly [number, number], [low, high]: readonly [number, number], face: Finish, openBelow = true): void {
  const a = frame.at(fromM), b = frame.at(toM), along = [Math.sin(a.heading), 0, -Math.cos(a.heading)] as const, side = [Math.cos(a.heading), 0, Math.sin(a.heading)] as const, minus = (n: Vec3): Vec3 => [-n[0], -n[1], -n[2]]
  const put = (s: Section, m: number, x: number, h: number, normal: Vec3): Corner => ({ m, at: s.place(x, h), normal, uv: NO_MAP, light: NO_MAP })
  const wall = (n: Vec3, p: readonly [Section, number, number, number], q: typeof p, r: typeof p, s: typeof p): void => pen(put(...p, n), put(...q, n), put(...r, n), put(...s, n), face)
  wall([0, 1, 0], [a, fromM, left, high], [a, fromM, right, high], [b, toM, right, high], [b, toM, left, high])
  if (!openBelow) wall([0, -1, 0], [b, toM, left, low], [b, toM, right, low], [a, fromM, right, low], [a, fromM, left, low])
  wall(minus(side), [b, toM, left, low], [a, fromM, left, low], [a, fromM, left, high], [b, toM, left, high])
  wall(side, [a, fromM, right, low], [b, toM, right, low], [b, toM, right, high], [a, fromM, right, high])
  wall(minus(along), [a, fromM, left, low], [a, fromM, right, low], [a, fromM, right, high], [a, fromM, left, high])
  wall(along, [b, toM, right, low], [b, toM, left, low], [b, toM, left, high], [b, toM, right, high])
}
