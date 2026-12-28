import type { Flat, Point } from './city-geometry.ts'
import { createLineMap } from './street-deck.ts'

// 国铁私铁那一层和地铁露天股道碰到一起的几处：哪里是同一股道接着走、哪里一上一下跨过去、哪里并排要让开。
// 地铁的高低另有一处定（city-heights.ts），这里只照着它让，不改它。

/** 地铁车体要占的地方：中线两边各这么宽，轨面以上从多高到多高。车宽约 3 m、连顶上设备约 3.8 m，各再留一点。推定 */
export const METRO_HALF_M = 1.75
const LOW_M = 0.25, HIGH_M = 4
export const METRO_CAR_M = [LOW_M, HIGH_M] as const
/** 轨面比地面低这么多以内的路堑也算：车顶还在地面以上 */
export const METRO_LOW_M = -3.9
/** 场线离正线中线不到这么远又同向，就是同一座桥、同一片路基上的。推定 */
const PARALLEL_M = 7
/** 尽头离得这么近、朝向也一样，就是同一股道 */
const JOIN_M = 1, JOIN_COS = 0.97, REACH_M = 12

/** 带着地图层号的轨道 */
interface Layered extends Point { readonly layer?: number }
export interface MetroCrossing extends Point { readonly layer?: number | undefined; /** 沿国铁股道走了多远 */ readonly m: number; /** 交角的正弦，平着擦过去的接近零 */ readonly sin: number }
export interface MetroRoom {
  /** 有正线高低资料的城（现在只有上海）：场线桥照箱梁断面画，接正线的地方护栏让开 */
  readonly isLevelled: boolean
  /** 国铁股道在 at 到头，next 是它往里的一点。接着一条地铁的尽头，就给那个尽头，y 是地铁轨面高 */
  joinAt(at: Flat, next: Flat): Point | null
  /** 和这条国铁股道相交的几处，y 是那里的地铁轨面高 */
  crossed(points: readonly Flat[]): readonly MetroCrossing[]
  /** 沿一股地铁场线走，挨着正线并排的几处：沿场线走了多远、正线轨面多高。正线在路堑里的不算。
   *  场线是 layer 层，挨着的正线里有同层的，就只认同层的：别的层在它上面或底下。离正线中线不到 reachM、又同向的才算 */
  alongside(points: readonly Flat[], layer?: number, reachM?: number): readonly { readonly m: number; readonly y: number }[]
  /** 从 at 朝 heading 站着，lowM 到 highM 这一截高度里，两边最近的地铁中线离多远：左、右 */
  sides(at: Flat, heading: number, lowM: number, highM: number): readonly [number, number]
  /** 头上最低一座正线桥的梁底有多高。没有就是 Infinity */
  lidAt(at: Point): number
  /** 离地铁中线不到 reachM，高低又碰得着车 */
  hits(at: Flat, reachM: number, lowM: number, highM: number): boolean
}

/** 梁底比轨面低多少：正线、场线。半座桥宽再加一点，桥底比轨面高出不到 clearM 的是并排的桥，不算在头上 */
export const LID = { metroM: 2.1, yardM: 1.7, reachM: 3.3, clearM: 2.5 } as const
/** 近处的几截桥里，正压在 at 头上的最低梁底 */
export const lidOver = (near: readonly { readonly a: Point; readonly b: Point }[], at: Point, thickM: number): number => near.reduce((low, { a, b }) => {
  const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1))), y = a.y + (b.y - a.y) * t - thickM
  return y > at.y + LID.clearM && Math.hypot(a.x + dx * t - at.x, a.z + dz * t - at.z) < LID.reachM ? Math.min(low, y) : low
}, Infinity)

/** runs 是一段段露天的地铁轨道，y 是轨面 */
export function metroRoom(runs: readonly (readonly Layered[])[]): MetroRoom {
  const map = createLineMap(runs), ends = runs.flatMap((run) => { const [a, b] = run, y = run.at(-2), z = run.at(-1); return a && b && y && z ? [{ at: a, from: b }, { at: z, from: y }] : [] })
  /** 尽头按 1 m 的格子记，一处一处问时不必翻遍全网 */
  const endAt = new Map<string, number[]>(), cellOf = (v: number) => Math.floor(v / JOIN_M)
  ends.forEach(({ at: { x, z } }, i) => { const key = `${cellOf(x)},${cellOf(z)}`, list = endAt.get(key); if (list) list.push(i); else endAt.set(key, [i]) })
  const endsBy = ({ x, z }: Flat) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => endAt.get(`${cellOf(x) + i},${cellOf(z) + j}`) ?? [])).sort((a, b) => a - b)
  /** 近处的几截里，离 at 最近的一点；高低碰不着的不算 */
  const closest = (at: Flat, reachM: number, lowM: number, highM: number) => map.around(at, reachM, lowM - HIGH_M, highM - LOW_M).flatMap(({ a, b }) => {
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.z - a.z) * dz) / (dx * dx + dz * dz || 1))), y = a.y + (b.y - a.y) * t
    return y + LOW_M < highM && y + HIGH_M > lowM ? [{ x: a.x + dx * t - at.x, z: a.z + dz * t - at.z }] : []
  })
  return {
    isLevelled: runs.some(([a]) => a?.isEased),
    joinAt(at, next) {
      const ux = at.x - next.x, uz = at.z - next.z, longM = Math.hypot(ux, uz) || 1
      for (const i of endsBy(at)) {
        const own = ends[i]
        if (!own) continue
        const { at: end, from } = own
        if (Math.hypot(end.x - at.x, end.z - at.z) < JOIN_M) {
          const vx = from.x - end.x, vz = from.z - end.z
          if ((ux * vx + uz * vz) / (longM * (Math.hypot(vx, vz) || 1)) > JOIN_COS) return end
        }
      }
      return null
    },
    crossed(points) {
      const out: MetroCrossing[] = []
      let m = 0
      points.forEach((q, i) => {
        const p = points[i - 1]
        if (!p) return
        const ux = q.x - p.x, uz = q.z - p.z, longM = Math.hypot(ux, uz)
        for (const { a, b } of map.around({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, longM / 2 + 1, -99, 99)) {
          const vx = b.x - a.x, vz = b.z - a.z, turn = ux * vz - uz * vx, t = ((a.x - p.x) * vz - (a.z - p.z) * vx) / turn, k = ((a.x - p.x) * uz - (a.z - p.z) * ux) / turn
          if (t >= 0 && t < 1 && k >= 0 && k < 1) out.push({ x: p.x + ux * t, z: p.z + uz * t, y: a.y + (b.y - a.y) * k, m: m + longM * t, sin: Math.abs(turn) / (longM * Math.hypot(vx, vz)), layer: a.layer })
        }
        m += longM
      })
      return out.sort((a, b) => a.m - b.m)
    },
    alongside(points, layer, reachM = PARALLEL_M) {
      const xs = points.map(({ x }) => x), zs = points.map(({ z }) => z), low = { x: Math.min(...xs), z: Math.min(...zs) }, high = { x: Math.max(...xs), z: Math.max(...zs) }
      // 场子里多半的股道离正线很远，先整股问一次
      if (!map.around({ x: (low.x + high.x) / 2, z: (low.z + high.z) / 2 }, Math.max(high.x - low.x, high.z - low.z) / 2 + reachM, 0, 99).length) return []
      const out: { m: number; y: number; isSame: boolean }[] = []
      let m = 0
      points.forEach((p, i) => {
        const q = points[i - 1] ?? p, n = points[i + 1] ?? p, ux = n.x - q.x, uz = n.z - q.z, longM = Math.hypot(ux, uz) || 1
        m += Math.hypot(p.x - q.x, p.z - q.z)
        let best = reachM, y = -1, isSame = false
        for (const { a, b } of map.around(p, reachM, 0, 99)) {
          const vx = b.x - a.x, vz = b.z - a.z, square = vx * vx + vz * vz || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / square)), awayM = Math.hypot(a.x + vx * t - p.x, a.z + vz * t - p.z)
          const isOwn = layer !== undefined && a.layer === layer
          if (awayM < reachM && (isOwn === isSame ? awayM < best : isOwn) && Math.abs(ux * vx + uz * vz) / (longM * Math.sqrt(square)) > JOIN_COS) { best = awayM; y = a.y + (b.y - a.y) * t; isSame = isOwn }
        }
        if (y >= 0) out.push({ m, y, isSame })
      })
      return out.some(({ isSame }) => isSame) ? out.filter(({ isSame }) => isSame) : out
    },
    sides(at, heading, lowM, highM) {
      const sin = Math.sin(heading), cos = Math.cos(heading), out: [number, number] = [Infinity, Infinity]
      for (const { x, z } of closest(at, REACH_M, lowM, highM)) {
        if (Math.abs(x * sin - z * cos) > 6) continue
        const across = x * cos + z * sin, side = across < 0 ? 0 : 1
        out[side] = Math.min(out[side], Math.abs(across))
      }
      return out
    },
    lidAt: (at) => lidOver(map.around(at, LID.reachM, at.y + LID.clearM + LID.metroM, 99), at, LID.metroM),
    hits: (at, reachM, lowM, highM) => closest(at, reachM, lowM, highM).some(({ x, z }) => Math.hypot(x, z) < reachM),
  }
}
