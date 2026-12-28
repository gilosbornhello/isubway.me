import config from '../../data/shanghai/track-round.json' with { type: 'json' }
import { laidLine } from './added-lines.ts'
import { unpackLine } from './shanghai-geo.ts'
import type { MetroNetwork } from './shanghai-schema.ts'

// 地图上的弯道是几段直线拼的。这里把上海每股轨道换成圆顺的弯，里程一米不动：原折线上第 m 米，对到圆顺后线上的一点。
// 画面里的轨道、桥、隧道、接触网、对向列车和镜头都从这里取线，没有第二条线。圆顺后的弯道是推定，不是实测。
// 线由 tools/round-tracks.ts 离线算好，这里只展开。别的城市没有这份资料，照旧是地图上的折线。

export interface Flat { readonly x: number; readonly z: number }
/** at 是每个点在原折线上的里程，从这一股的起点数，米 */
export interface LaidTrack { readonly points: readonly Flat[]; readonly at: readonly number[] }
export interface RoundPack { readonly schema: string; readonly version: string; readonly network: string; readonly note: string; readonly tracks: readonly (readonly number[])[]; /** 终点站前方的尾轨，按交路编号 */ readonly tails: Readonly<Record<string, readonly number[]>> }
/** 里程 0.1 m、x cm、z cm、方向 1/5000 rad */
type Row = readonly [number, number, number, number]

/** 不给 hash 就是要地图上的原线，算限速的工具这样用 */
export type Rails = Pick<MetroNetwork, 'tracks'> & { readonly hash?: string | undefined }

type Lines = (index: number) => LaidTrack
const known = new WeakMap<object, Map<string, Lines>>(), pack = config as RoundPack | null
/** 取多密：一小段转过 rad 就再分细；又长又缓的弯照弦高分，长乘转角除以 offM 再开方。近处弦高不到 2 cm，远处的桥和线网不到 8 cm */
const FINE = { near: { rad: 0.007, offM: 0.16 }, far: { rad: 0.03, offM: 0.6 } } as const
const NOTHING: LaidTrack = { points: [], at: [] }

/** 按 tracks 的下标取一股的线。用到哪股才展开哪股，同一份轨道每股只展开一次；没有圆顺资料的城市远近一样 */
export function laidTracks({ hash, tracks }: Rails, size: keyof typeof FINE = 'near'): Lines {
  const rows = hash !== undefined && pack?.network === hash ? pack.tracks : null, key = rows ? size : 'raw', sets = known.get(tracks) ?? new Map<string, Lines>(), old = sets.get(key)
  if (old) return old
  const made = new Map<number, LaidTrack>(), more = laidLine(), lines: Lines = (index) => {
    const own = made.get(index), track = tracks[index]
    if (own || !track) return own ?? NOTHING
    const raw = laid(unpackLine(track.points).map(([x, y]) => ({ x: x / 100, z: -y / 100 }))), row = rows?.[index] ?? (rows && more?.added.round?.tracks[index - more.fromTrack]), out = row ? unfold(row, raw.at.at(-1) ?? 0, FINE[size]) : raw
    made.set(index, out)
    return out
  }
  known.set(tracks, sets.set(key, lines))
  return lines
}
/** 终点站前方的尾轨，里程从正线尽头数起 */
export function laidTail({ hash }: Pick<Rails, 'hash'>, route: string, points: readonly number[]): LaidTrack {
  const raw = laid(unpackLine(points).map(([x, y]) => ({ x: x / 100, z: -y / 100 }))), rows = hash !== undefined && pack?.network === hash ? pack.tails[route] ?? laidLine()?.added.round?.tails[route] : undefined
  return rows ? unfold(rows, raw.at.at(-1) ?? 0, FINE.near) : raw
}
export function laid(points: readonly Flat[]): LaidTrack {
  const at: number[] = []
  points.forEach((p, i) => { const q = points[i - 1]; at.push(q ? (at[i - 1] ?? 0) + Math.hypot(p.x - q.x, p.z - q.z) : 0) })
  return { points, at }
}

/** 站里的侧线离正线多近算跟着它走，每隔多远取一点，挪动量前后各抹平多远 */
const BESIDE = { nearM: 8, stepM: 4, boxM: 40, evenM: 24, sameM: 0.1, runM: 60 } as const
const shifted = new WeakMap<object, readonly Flat[]>()
/** 站里另外几股不在 tracks 里：旁边的正线挪了多少，它们跟着挪多少，道岔处才接得上 */
export function laidBeside(rails: Rails, packed: readonly number[]): readonly Flat[] {
  const isLaid = rails.hash !== undefined && pack?.network === rails.hash, old = isLaid && shifted.get(packed)
  if (old) return old
  const own = laid(unpackLine(packed).map(([x, y]) => ({ x: x / 100, z: -y / 100 })))
  if (!isLaid) return own.points
  const xs = own.points.map(({ x }) => x), zs = own.points.map(({ z }) => z), west = Math.min(...xs) - BESIDE.boxM, east = Math.max(...xs) + BESIDE.boxM, north = Math.min(...zs) - BESIDE.boxM, south = Math.max(...zs) + BESIDE.boxM
  const raw = laidTracks({ tracks: rails.tracks }), round = laidTracks(rails), near = rails.tracks.flatMap((_, index) => raw(index).points.flatMap((b, i, all) => { const a = all[i - 1]; return a && Math.max(a.x, b.x) > west && Math.min(a.x, b.x) < east && Math.max(a.z, b.z) > north && Math.min(a.z, b.z) < south ? [{ index, i, a, b }] : [] }))
  const spots = spaced(own, BESIDE.stepM), found = spots.map((p) => near.flatMap(({ index, i, a, b }) => {
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))), x = a.x + dx * t, z = a.z + dz * t, awayM = Math.hypot(p.x - x, p.z - z)
    return awayM < BESIDE.nearM ? [{ index, i, t, x, z, awayM }] : []
  }))
  // 岔口上几股碰头，圆顺后渡线提前离开正线；照和侧线重合得最长的那一股，不取平均
  const runs = new Map<number, number>()
  for (const { index, awayM } of found.flat()) if (awayM < BESIDE.sameM) runs.set(index, (runs.get(index) ?? 0) + 1)
  const moves = found.map((list) => {
    let sum = 0, mx = 0, mz = 0, nearM = Infinity
    for (const { index, i, t, x, z, awayM } of list) {
      const fromM = raw(index).at[i - 1] ?? 0, to = placeOn(round(index), fromM + ((raw(index).at[i] ?? fromM) - fromM) * t), share = (1 - awayM / BESIDE.nearM) ** 2 / (awayM + 0.05) ** 2 * (awayM < BESIDE.sameM ? (runs.get(index) ?? 1) ** 2 : 1)
      nearM = Math.min(nearM, awayM); sum += share; mx += (to.x - x) * share; mz += (to.z - z) * share
    }
    return sum > 0 ? { x: mx / sum, z: mz / sum, nearM } : { x: 0, z: 0, nearM }
  })
  // 连着 runM 都贴在正线上的，是同一股，照正线挪
  const isOn = moves.map(({ nearM }) => nearM < BESIDE.sameM), isSame = isOn.map((on, i) => { let a = i, b = i; while (isOn[a - 1]) a--; while (isOn[b + 1]) b++; return on && (b - a) * BESIDE.stepM >= BESIDE.runM })
  // 渡线旁边几股各挪各的，前后抹平侧线才不折；两头接在道岔上，差的在 evenM 里慢慢补上；离开同一股的一段，也慢慢换成抹平的
  const wide = Math.round(BESIDE.evenM / BESIDE.stepM), last = spots.length - 1, none = { x: 0, z: 0 }
  const evens = spots.map((_, i) => { const part = moves.slice(Math.max(0, i - wide), i + wide + 1), of = (side: 'x' | 'z'): number => part.reduce((all, one) => all + one[side], 0) / part.length; return { x: of('x'), z: of('z') } })
  const ease = (k: number): number => { const u = Math.min(1, k / wide); return u * u * (3 - 2 * u) }
  const out = spots.map((p, i) => {
    const own = moves[i] ?? none, even = evens[i] ?? none
    let t = 1
    for (let k = -wide; k <= wide; k++) if (isSame[i + k]) t = Math.min(t, ease(Math.abs(k)))
    const endOf = (side: 'x' | 'z', at: number): number => ((moves[at] ?? none)[side] - (evens[at] ?? none)[side]) * (1 - ease(Math.abs(i - at)))
    const of = (side: 'x' | 'z'): number => p[side] + own[side] * (1 - t) + (even[side] + endOf(side, 0) + endOf(side, last)) * t
    return { x: of('x'), z: of('z') }
  })
  shifted.set(packed, out)
  return out
}
function placeOn({ points, at }: LaidTrack, m: number): Flat {
  // 里程有舍入，可能比末点多出一丁点，那就是末段
  const next = at.findIndex((own) => own >= m), i = Math.max(1, next < 0 ? points.length - 1 : next), a = points[i - 1] ?? { x: 0, z: 0 }, b = points[i] ?? a, longM = (at[i] ?? 0) - (at[i - 1] ?? 0), t = longM > 0 ? Math.max(0, Math.min(1, (m - (at[i - 1] ?? 0)) / longM)) : 0
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
}
function spaced(own: LaidTrack, stepM: number): Flat[] {
  const lengthM = own.at.at(-1) ?? 0, count = Math.max(1, Math.ceil(lengthM / stepM))
  return Array.from({ length: count + 1 }, (_, i) => placeOn(own, lengthM * i / count))
}

/** 两点之间照位置和方向连一条三次曲线。t 从 0 到 1 */
export function spread([, ax, az, a]: Row, [, bx, bz, b]: Row, longM: number, t: number): Flat & { readonly dx: number; readonly dz: number } {
  const mix = (p: number, q: number, u: number, v: number): readonly [number, number] => { const d = (q - p) / 100, c = 3 * d - (2 * u + v) * longM, e = (u + v) * longM - 2 * d; return [p / 100 + t * (u * longM + t * (c + t * e)), u * longM + t * (2 * c + 3 * t * e)] }
  const [x, dx] = mix(ax, bx, Math.cos(a / 5000), Math.cos(b / 5000)), [z, dz] = mix(az, bz, Math.sin(a / 5000), Math.sin(b / 5000))
  return { x, z, dx, dz }
}
/** 两头的方向各和连线差多少，加起来。两头方向一样、中间是个 S 的也算弯 */
function bendOf([, ax, az, a]: Row, [, bx, bz, b]: Row): number {
  const dx = bx - ax, dz = bz - az, longCm = Math.hypot(dx, dz) || 1, off = (turn: number): number => Math.abs(Math.cos(turn / 5000) * dz - Math.sin(turn / 5000) * dx) / longCm
  return off(a) + off(b)
}
/** 资料里的里程取到 0.1 m，末一点归到这一股的原长 lengthM，前后两股才接得上 */
function unfold(flat: readonly number[], lengthM: number, { rad, offM }: { readonly rad: number; readonly offM: number }): LaidTrack {
  const points: Flat[] = [], at: number[] = []
  let last: Row | null = null
  for (let i = 0; i < flat.length; i += 4) {
    const [m, x, z, turn] = last ?? [0, 0, 0, 0], row: Row = [m + (flat[i] ?? 0), x + (flat[i + 1] ?? 0), z + (flat[i + 2] ?? 0), turn + (flat[i + 3] ?? 0)], longM = (row[0] - m) / 10
    // 弯里每两三米一个点，直的一段只要两头
    const bend = last ? bendOf(last, row) : 0, parts = Math.max(1, Math.min(Math.ceil(longM / 2.5), Math.max(Math.ceil(bend / rad), Math.ceil(Math.sqrt(longM * bend / offM)))))
    for (let k = 1; last && k < parts; k++) { const p = spread(last, row, longM, k / parts); points.push({ x: p.x, z: p.z }); at.push(m / 10 + longM * k / parts) }
    points.push({ x: row[1] / 100, z: row[2] / 100 })
    at.push(row[0] / 10)
    last = row
  }
  at[at.length - 1] = lengthM
  return { points, at }
}
