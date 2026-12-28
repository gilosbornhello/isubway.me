import { isShanghai } from '../line/city-facts.ts'
import type { BesideTrack } from '../line/station-tracks.ts'
import type { Range, Section, TrackFrame } from './frame.ts'
import { ISLAND_M, mateStopOf, memo, SHARED_M, type Mate, type MateSetting, type MateStop } from './rail-mate.ts'

// 站里本线和对向以外的几股：车不走，桥面、道床、供电照样在。中线来自公开地图，换到本线的里程上来；高低没有资料，跟本线取平。

/** 离别的股道这么近就是道岔里合到一起的一段，只画那一股 */
const SAME_M = 0.15
/** 比本线低一点点：道岔里两股的道床叠在一起，不抢着画 */
const SUNK_M = 0.02
/** 圆顺后渡线提前离开正线，侧线的头就差半米接不上：顺着画直，往外最多找这么远，近到 metM 就算接上；还差一点的在这一截里慢慢收拢。只有上海这样，别的城市照资料停在原处 */
const TAIL = { mostM: 30, metM: 0.04 } as const
/** 朝向取前后各这么长的连线，折点处才不会突然转向 */
const HEADING_M = 6
/** 两股之间宽到这样，中间就是一座岛式站台。推定：两边各让 1.75 m，站台不窄于 4.5 m */
const GAP_M = 8
/** 支柱中线离轨道 4.1 m，隔壁股道在这个范围里就会被它碰到 */
const MAST_CLEAR_M = 6.2
/** 离旁边的墩这么近就不另立一根 */
const PIER_APART_M = 3.5

export interface Beside extends Range {
  /** 里程、朝向都和本线一样。两头以外顺着画直 */
  readonly frame: TrackFrame
  /** 在本线左右多远，左边为负。不在这一段里是 null */
  offsetAt(m: number): number | null
  /** 哪座站的 */
  readonly stopM: number
}
export interface Besides {
  readonly list: readonly Beside[]
  /** 从离本线 fromM 的那一股往 side 一侧看，最近的另一股多远。isAll 时连本线、对向也算 */
  gapM(m: number, fromM: number, side: -1 | 1, isAll?: boolean): number
  /** 离本线 fromM 的那一股，side 一侧立不立得下支柱。道岔里正合到一起的一股不算挡着 */
  isFree(m: number, fromM: number, side: -1 | 1): boolean
  /** 这一股在这里自己立不立桥墩 */
  hasPier(m: number, fromM: number): boolean
  /** 停车点在 stopM 的站，本线站台挨着哪一股 */
  stopAt(range: Range, setting: ReturnType<MateSetting['platformsOf']>, nearM: number): { readonly stop: MateStop; readonly beside: Beside } | null
  /** 本线不挨着的那些岛式站台：左右两边各是哪一股的里程对偏移 */
  islandsIn(range: Range, ownSides: readonly (-1 | 1)[]): { readonly left: (m: number) => number; readonly right: (m: number) => number }[]
}

/** 地下的看不见，不要。地图把一股切成好几截，节点对得上的接成一整股；道岔处岔开的不接 */
export function joined(tracks: readonly BesideTrack[]): { readonly station: string; readonly line: BesideTrack['line'] }[] {
  const left = tracks.filter(({ structure }) => structure !== 'underground').map(({ station, nodes: [from, to], line }) => ({ station, from, to, line })), uses = new Map<string, number>()
  const key = (station: string, node: number) => `${station} ${node}`
  for (const { station, from, to } of left) for (const node of [from, to]) uses.set(key(station, node), (uses.get(key(station, node)) ?? 0) + 1)
  for (let i = 0; i < left.length; i++) for (let k = i + 1; k < left.length; k++) {
    const a = left[i], b = left[k]
    if (!a || !b || a.station !== b.station) continue
    const node = [a.from, a.to].find((own) => (own === b.from || own === b.to) && uses.get(key(a.station, own)) === 2)
    if (node === undefined) continue
    const head = node === a.to ? a.line : [...a.line].reverse(), tail = node === b.from ? b.line : [...b.line].reverse()
    left[i] = { station: a.station, from: node === a.to ? a.from : a.to, to: node === b.from ? b.to : b.from, line: [...head, ...tail.slice(1)] }
    left.splice(k, 1)
    k = i
  }
  return left
}
/** 两头各顺着画直 moreM */
function prolonged(line: BesideTrack['line'], moreM: number): BesideTrack['line'] {
  const beyond = (end = { x: 0, z: 0 }, before = end) => { const longM = Math.hypot(end.x - before.x, end.z - before.z) || 1; return { x: end.x + (end.x - before.x) / longM * moreM, z: end.z + (end.z - before.z) / longM * moreM } }
  return [beyond(line[0], line[1]), ...line, beyond(line.at(-1), line.at(-2))]
}
interface Source { readonly frame: TrackFrame; readonly mate?: Mate; readonly lapM?: number }
/** stopOf 是那座站在本线的里程，projectM 把一点换到本线里程上。环线上目前没有这样的站，不处理绕圈 */
export function createBesides({ frame, mate, lapM }: Source, tracks: readonly BesideTrack[], stopOf: (station: string) => number, projectM: (x: number, z: number) => number): Besides | null {
  const whole = lapM === undefined ? joined(tracks) : []
  if (whole.length === 0) return null
  const lateral = (m: number, { x, z }: { readonly x: number; readonly z: number }) => { const own = frame.at(m), dx = x - own.x, dz = z - own.z, sin = Math.sin(own.heading), cos = Math.cos(own.heading); return { alongM: dx * sin - dz * cos, offM: dx * cos + dz * sin } }
  const mateAt = (m: number): number | null => mate?.offsetAt(m) ?? null
  const made = whole.flatMap(({ line: drawn, station }): Beside[] => {
    const isEased = isShanghai(), line = isEased ? prolonged(drawn, TAIL.mostM + 5) : drawn
    const ends = [drawn[0], drawn.at(-1)].map((p) => { if (!p) throw new Error(`${station} 有一股没有坐标`); const m = projectM(p.x, p.z); return m + lateral(m, p).alongM })
    let [fromM = 0, toM = 0] = ends.sort((a, b) => a - b)
    const footAt = memo(3000, (m: number): number | null => {
      let best: number | null = null
      line.forEach((p, i) => {
        const q = line[i - 1]
        if (!q) return
        const a = lateral(m, q), b = lateral(m, p)
        if (a.alongM * b.alongM > 0 || Math.abs(a.offM) > 100) return
        const offM = a.offM + (b.offM - a.offM) * (a.alongM === b.alongM ? 0 : a.alongM / (a.alongM - b.alongM))
        if (best === null || Math.abs(offM) < Math.abs(best)) best = offM
      })
      return best
    })
    const isMerged = (m: number): boolean => { const own = footAt(m), other = mateAt(m); return own === null || Math.abs(own) < SAME_M || (other !== null && Math.abs(own - other) < SAME_M) }
    while (fromM < toM && isMerged(fromM)) fromM += 1
    while (toM > fromM && isMerged(toM)) toM -= 1
    if (toM - fromM < 2 * HEADING_M) return []
    /** 离本线、对向里近的那一股多远 */
    const apartOf = (m: number): number => { const own = footAt(m), other = mateAt(m); return own === null ? Infinity : Math.min(Math.abs(own), other === null ? Infinity : Math.abs(own - other)) }
    const reached = (endM: number, way: -1 | 1): number => {
      let best = endM, leastM = apartOf(endM)
      if (!isEased || leastM > 1) return endM
      for (let by = 1; by <= TAIL.mostM && leastM > TAIL.metM; by++) { const awayM = apartOf(endM + way * by); if (awayM < leastM) { leastM = awayM; best = endM + way * by } }
      return best
    }
    const inner = { fromM, toM }
    fromM = reached(fromM, -1)
    toM = reached(toM, 1)
    /** 画直的一截到头还差多少，正好补上 */
    const missOf = (m: number): number => { const own = footAt(m) ?? 0, other = mateAt(m), byM = other === null || Math.abs(own) < Math.abs(own - other) ? -own : other - own; return Math.abs(byM) < 1 ? byM : 0 }
    const misses = [[inner.fromM, fromM, missOf(fromM)], [inner.toM, toM, missOf(toM)]] as const
    const offOf = (m: number): number | null => { const own = footAt(m); return own === null ? null : misses.reduce((off, [startM, endM, byM]) => { const t = endM === startM ? 0 : Math.max(0, Math.min(1, (m - startM) / (endM - startM))); return off + byM * t * t * (3 - 2 * t) }, own) }
    const clamp = (m: number) => Math.max(fromM, Math.min(toM, m)), spotAt = (m: number) => { const [x, , z] = frame.at(m).place(offOf(m) ?? 0, 0); return { x, z } }
    const at = memo(3000, (m: number): Section => {
      const inM = clamp(m), own = frame.at(m), here = spotAt(inM), a = spotAt(clamp(inM - HEADING_M)), b = spotAt(clamp(inM + HEADING_M)), heading = Math.atan2(b.x - a.x, a.z - b.z)
      const x = here.x + Math.sin(heading) * (m - inM), y = own.y - SUNK_M, z = here.z - Math.cos(heading) * (m - inM), east = Math.cos(heading), south = Math.sin(heading), place = (across: number, height: number) => [x + east * across, y + height, z + south * across] as const
      return { x, y, z, heading, cant: 0, slope: own.slope, place, placeOnTrack: place }
    })
    return [{ fromM, toM, stopM: stopOf(station), frame: { fromM, toM, at }, offsetAt: (m) => (m < fromM || m > toM ? null : offOf(m)) }]
  })
  if (made.length === 0) return null
  const besidesAt = (m: number): number[] => made.flatMap((own) => own.offsetAt(m) ?? []), allAt = (m: number): number[] => [0, ...[mateAt(m) ?? []].flat(), ...besidesAt(m)]
  const gapM: Besides['gapM'] = (m, fromM, side, isAll = false) => Math.min(Infinity, ...(isAll ? allAt(m) : besidesAt(m)).map((own) => (own - fromM) * side).filter((away) => away > 0.05))
  const marksOf = ({ fromM, toM }: Range): number[] => Array.from({ length: Math.ceil((toM - fromM) / HEADING_M) + 1 }, (_, i) => Math.min(toM, fromM + i * HEADING_M))
  return {
    list: made, gapM,
    isFree: (m, fromM, side) => { const away = gapM(m, fromM, side, true); return away > MAST_CLEAR_M || away < 1 },
    hasPier: (m, fromM) => Math.min(gapM(m, fromM, -1, true), gapM(m, fromM, 1, true)) > PIER_APART_M,
    stopAt(range, setting, nearM) {
      const found = made.flatMap((beside) => {
        const offs = marksOf(range).map((m) => beside.offsetAt(m))
        // 站台外面就到头的、只是道岔的，不算挨着站台
        if (offs.filter((own) => own !== null).length < offs.length * 0.8) return []
        const stop = mateStopOf(offs.filter((own) => own !== null), setting, nearM, range)
        return stop.kind === 'clear' ? [] : [{ stop, beside }]
      })
      return found.sort((a, b) => a.stop.leastM - b.stop.leastM)[0] ?? null
    },
    islandsIn(range, ownSides) {
      const marks = marksOf(range), at = (track: (m: number) => number | null) => (m: number): number => track(m) ?? 0
      const lines = [{ isOwn: true, offsetAt: (): number | null => 0 }, { isOwn: false, offsetAt: mateAt }, ...made.map((own) => ({ isOwn: false, offsetAt: (m: number) => own.offsetAt(m) }))].filter(({ offsetAt }) => marks.every((m) => offsetAt(m) !== null))
      if (lines.length < 3) return []
      const middleM = (range.fromM + range.toM) / 2, sorted = lines.sort((a, b) => at(a.offsetAt)(middleM) - at(b.offsetAt)(middleM))
      return sorted.slice(1).flatMap((right, i) => {
        const left = sorted[i]
        if (!left || (left.isOwn && ownSides.includes(1)) || (right.isOwn && ownSides.includes(-1))) return []
        const isWide = marks.every((m) => { const wide = at(right.offsetAt)(m) - at(left.offsetAt)(m); return wide >= GAP_M && wide <= ISLAND_M })
        return isWide ? [{ left: at(left.offsetAt), right: at(right.offsetAt) }] : []
      })
    },
  }
}
/** 隔壁股道近到这样，两座桥连成一片，中间不立栏板 */
export const DECKS_MEET_M = SHARED_M
