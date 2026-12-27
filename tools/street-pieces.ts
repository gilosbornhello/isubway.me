// 地图把一栋楼分了裙房、塔楼几段，各写各的高度。照段画，不把整块外框拉到最高一段那么高。
// 成品里每栋都是从地面直起的柱体，所以上段画成从地面起、套在下段里的一根：露出来的部分和原样一致。
import type { Tags } from './street-pbf.ts'
import type { Step } from './street-encode.ts'
import { areaOf, boxOf, centreOf, isInRing, isSimple, type Ring } from './street-shape.ts'
import { metres, steps } from './street-source.ts'

export interface Part { readonly tags: Tags; readonly ring: Ring; readonly heightM: number }
export interface Piece { readonly ring: Ring; /** 没有哪一段写了这里多高 */ readonly heightM: number | null; /** 没写高度的那一块，最多推到这么高 */ readonly mostM?: number }

/** 各段从地面起的合起来占到外框这么多，外框就不用再画；段画得不全的，剩下的当裙房 */
const COVERED = 0.85
/** 比这小的段是女儿墙、天线和楼顶机房 */
const LEAST_M2 = 40
/** 上段往里收这么多，和下段平齐的墙才不会叠在一起闪 */
const INSET = steps(0.5)
/** 上下两段之间漏画一层还算托着 */
const GAP_M = 3.5
const SAMPLES = 40
const m2Of = (ring: Ring): number => metres(metres(Math.abs(areaOf(ring))))
const bottomOf = ({ tags }: Part): number => { const own = Number.parseFloat(tags['min_height'] ?? ''), level = Number.parseFloat(tags['building:min_level'] ?? ''); return own > 0 ? own : level > 0 ? level * 3.2 : 0 }

/** 每条边往里平移 by，相邻两条重新相交。收不成一个好的环就照旧 */
export function inset(ring: Ring, by: number): Ring {
  // areaOf 以北为上，南北和这里的 z 相反，所以往里是反号
  const turn = Math.sign(areaOf(ring)), side = -turn, lines = ring.map((a, i) => { const b = ring[(i + 1) % ring.length] ?? a, dx = b[0] - a[0], dz = b[1] - a[1], long = Math.hypot(dx, dz) || 1, x = -dz / long * side, z = dx / long * side; return { x: a[0] + x * by, z: a[1] + z * by, dx: dx / long, dz: dz / long } })
  const out = lines.map((own, i): Step => {
    const last = lines[(i + lines.length - 1) % lines.length] ?? own, cross = last.dx * own.dz - last.dz * own.dx
    if (Math.abs(cross) < 0.05) return [Math.round(own.x), Math.round(own.z)]
    const t = ((own.x - last.x) * own.dz - (own.z - last.z) * own.dx) / cross
    return [Math.round(last.x + last.dx * t), Math.round(last.z + last.dz * t)]
  })
  const share = m2Of(out) / m2Of(ring)
  return isSimple(out) && Math.sign(areaOf(out)) === turn && share < 1 && share > 0.5 ? out : ring
}

/** 外框里有多少落在这几段里。几段会互相套着，不能把面积相加 */
function shareUnder(outline: Ring, parts: readonly Part[]): number {
  const { x0, z0, x1, z1 } = boxOf(outline)
  let all = 0, under = 0
  for (let i = 0; i < SAMPLES; i++) for (let j = 0; j < SAMPLES; j++) {
    const x = x0 + (i + 0.5) * (x1 - x0) / SAMPLES, z = z0 + (j + 0.5) * (z1 - z0) / SAMPLES
    if (!isInRing(outline, x, z)) continue
    all++
    if (parts.some(({ ring }) => isInRing(ring, x, z))) under++
  }
  return under / Math.max(1, all)
}

/** 分不成几段的返回 null，照原来的办法画。wholeM 是整栋写明的高度 */
export function piecesOf(outline: Ring, parts: readonly Part[], wholeM: number | null = null): readonly Piece[] | null {
  // 整栋写得比哪一段都高，说明最高的那段没画，拆了反而矮
  if (wholeM !== null && parts.every(({ heightM }) => heightM < wholeM - 3)) return null
  const sized = parts.filter(({ ring }) => m2Of(ring) >= LEAST_M2).sort((a, b) => bottomOf(a) - bottomOf(b) || b.heightM - a.heightM), taken: Part[] = []
  for (const own of sized) {
    const [x, z] = centreOf(own.ring), low = bottomOf(own)
    // 底下要有东西托着：悬着的连廊、雨棚从地面拉起来就成了一堵墙
    if (low > 4 && !taken.some((under) => under.heightM >= low - GAP_M && isInRing(under.ring, x, z))) continue
    taken.push(own)
  }
  if (taken.length === 0) return null
  const ground = taken.filter((own) => bottomOf(own) <= 4), covered = shareUnder(outline, ground)
  if (taken.length === 1 && covered >= COVERED) return null
  const isFull = covered >= COVERED, highest = Math.max(...taken.map(({ heightM }) => heightM))
  const isHeld = (own: Part): boolean => { const [x, z] = centreOf(own.ring); return !isFull || taken.some((other) => other !== own && other.heightM < own.heightM && m2Of(other.ring) > m2Of(own.ring) && isInRing(other.ring, x, z)) }
  return [...(isFull ? [] : [{ ring: outline, heightM: null, mostM: Math.min(24, highest) }]), ...taken.map((own) => ({ ring: isHeld(own) ? inset(own.ring, INSET) : own.ring, heightM: own.heightM }))]
}
