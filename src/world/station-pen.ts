import { Color, Vector3 } from 'three'
import type { Range, Section, TrackFrame } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { SLACK_M } from './rail-view.ts'
import { MERGED_M, unbent, type Corner, type Pen } from './track-mesh.ts'

// 画车站用的几样工具。坐标都是「沿线里程、往右多远、离轨面多高」。
// 材质两面都画、法线自己翻，所以不讲究正反面；各个面深浅不同，没有影子也分得出层次。

export type Spot = readonly [m: number, lateral: number, height: number]
export type Profile = readonly (readonly [lateral: number, height: number])[]
type Pair = readonly [number, number]

export interface Kit {
  /** 四点一块板；第三、四点相同就是三角形 */
  face(a: Spot, b: Spot, c: Spot, d: Spot, own: Finish): void
  /** 方盒子。长的按 6 m 一段，跟得上弯道 */
  box(range: Range, lateral: Pair, height: Pair, own: Finish): void
  /** 截面沿线路拉成面。faces 每条边一个，少给时用最后一个 */
  sheet(range: Range, profile: Profile | ((m: number) => Profile), faces: readonly Finish[], stepM?: number): void
  /** 两点之间一根方杆 */
  rod(a: Spot, b: Spot, halfM: number, own: Finish): void
  /** 竖着的多边柱 */
  post(m: number, lateral: number, height: Pair, radiusM: number, own: Finish, count?: number): void
}

const STEP_M = 6
const shades = new WeakMap<Finish, Map<number, Finish>>()
/** 同一种漆压暗一点。算过的留着，不反复新建 */
export function shade(own: Finish, by: number): Finish {
  if (by === 1 || own.glow > 0.5) return own
  const made = shades.get(own) ?? new Map<number, Finish>(), next = made.get(by) ?? { ...own, color: new Color().copy(own.color).multiplyScalar(by) }
  shades.set(own, made)
  made.set(by, next)
  return next
}
export const mixInk = (a: string, b: string, t: number): number => new Color(a).lerp(new Color(b), t).getHex()
export const inkOf = (ink: string, kind: number, rough = 0.65, glow = 0): Finish => finish(new Color(ink).getHex(), rough, kind, glow)

export function createKit(pen: Pen, frame: TrackFrame): Kit {
  const sections = new Map<number, Section>(), a3 = new Vector3(), b3 = new Vector3()
  const at = (m: number): Section => {
    const own = sections.get(m) ?? frame.at(m)
    sections.set(m, own)
    return own
  }
  const place = ([m, lateral, height]: Spot) => at(m).place(lateral, height)
  const face: Kit['face'] = (a, b, c, d, own) => {
    const [pa, pb, pc, pd] = [place(a), place(b), place(c), place(d)]
    a3.set(pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]).cross(b3.set(pd[0] - pb[0], pd[1] - pb[1], pd[2] - pb[2])).normalize()
    // 贴图坐标记下横向和高度：揭开顶看时，着色器靠它裁掉剖面以上的部分
    const corner = (spot: Spot, p: Corner['at']): Corner => ({ at: p, normal: [a3.x, a3.y, a3.z], uv: [spot[1], spot[2]], light: [(spot[0] % 1200) / 10, 0] })
    pen(corner(a, pa), corner(b, pb), corner(c, pc), corner(d, pd), own)
  }
  const cutsOf = ({ fromM, toM }: Range, stepM: number) => { const count = Math.max(1, Math.ceil((toM - fromM) / stepM - 1e-6)); return Array.from({ length: count + 1 }, (_, i) => fromM + (toM - fromM) * i / count) }
  const straightened = (all: readonly number[], lineAt: (m: number) => Profile): number[] => {
    if (all.length < 3) return [...all]
    const known = new Map(all.map((m) => [m, lineAt(m).map(([l, h]) => place([m, l, h]))] as const))
    return [all[0] ?? 0, ...unbent(all, (a, b, own) => b - a <= MERGED_M + 1e-6 && Math.floor(a / 1200) === Math.floor((b - 1e-6) / 1200) && (known.get(own) ?? []).every((at, i) => {
      const p = known.get(a)?.[i], q = known.get(b)?.[i], t = (own - a) / (b - a)
      return p !== undefined && q !== undefined && at.every((v, k) => Math.abs((p[k] ?? 0) + ((q[k] ?? 0) - (p[k] ?? 0)) * t - v) < SLACK_M)
    }))]
  }
  const sheet: Kit['sheet'] = (range, profile, faces, stepM = STEP_M) => {
    const lineAt = (m: number) => (typeof profile === 'function' ? profile(m) : profile)
    // 直道上几段并成一段。里程每 1200 m 回一次零，跨过去的不并，不然着色器算出的里程会倒着走
    const cuts = straightened(cutsOf(range, stepM), lineAt)
    for (let k = 1; k < cuts.length; k++) {
      const m = cuts[k - 1] ?? 0, n = cuts[k] ?? 0, near = lineAt(m), far = lineAt(n)
      for (let i = 1; i < near.length; i++) {
        const p = near[i - 1], q = near[i], r = far[i], s = far[i - 1], own = faces[i - 1] ?? faces.at(-1)
        if (p && q && r && s && own) face([m, ...p], [m, ...q], [n, ...r], [n, ...s], own)
      }
    }
  }
  return {
    face, sheet,
    box(range, [l, r], [low, high], own) {
      const side = shade(own, 0.93), end = shade(own, 0.84)
      sheet(range, [[l, low], [l, high], [r, high], [r, low], [l, low]], [side, own, side, shade(own, 0.74)])
      for (const m of [range.fromM, range.toM]) face([m, l, low], [m, r, low], [m, r, high], [m, l, high], end)
    },
    rod([m, l, h], [n, k, g], halfM, own) {
      // 沿着走就在横向加粗，横着走就在里程上加粗，看不见的两头不画
      const isAlong = Math.abs(n - m) > Math.abs(k - l), dm = isAlong ? 0 : halfM, dl = isAlong ? halfM : 0, isUpright = Math.abs(g - h) > Math.max(Math.abs(n - m), Math.abs(k - l))
      const [um, ul, uh] = isUpright ? (isAlong ? [halfM, 0, 0] : [0, halfM, 0]) : [0, 0, halfM]
      const ring = ([x, y, z]: Spot): Spot[] => [[x - dm - um, y - dl - ul, z - uh], [x + dm - um, y + dl - ul, z - uh], [x + dm + um, y + dl + ul, z + uh], [x - dm + um, y - dl + ul, z + uh]]
      const from = ring([m, l, h]), to = ring([n, k, g])
      for (let i = 0; i < 4; i++) {
        const p = from[i], q = from[(i + 1) % 4], r = to[(i + 1) % 4], s = to[i]
        if (p && q && r && s) face(p, q, r, s, i % 2 ? shade(own, 0.88) : own)
      }
    },
    post(m, lateral, [low, high], radiusM, own, count = 8) {
      const spot = (i: number, h: number): Spot => { const a = (i + 0.5) * 2 * Math.PI / count; return [m + Math.cos(a) * radiusM, lateral + Math.sin(a) * radiusM, h] }
      for (let i = 0; i < count; i++) face(spot(i, low), spot(i + 1, low), spot(i + 1, high), spot(i, high), shade(own, 0.84 + 0.16 * Math.abs(Math.sin((i + 1) * 2 * Math.PI / count))))
    },
  }
}
