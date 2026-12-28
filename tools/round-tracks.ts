// 把上海的轨道由折线改成圆顺的弯，结果存成 data/shanghai/track-round.json。只读仓库内数据，不联网。
// 用法：node --import tsx tools/round-tracks.ts          重写
//       node --import tsx tools/round-tracks.ts --check  只核对和现在推出来的一样
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { laid, spread, type Flat, type LaidTrack, type RoundPack } from '../src/line/round-tracks.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import type { TrackRise } from '../src/line/track-rise.ts'
import { spotOn } from '../src/world/street-net.ts'

const NETWORK_URL = new URL('../data/shanghai/network.json', import.meta.url), RISE_URL = new URL('../data/shanghai/track-rise.json', import.meta.url), MARKS_URL = new URL('../data/shanghai/stop-marks.json', import.meta.url), PACK_URL = new URL('../data/shanghai/track-round.json', import.meta.url)

export const ROUND = {
  /** 沿线每隔这么远算一个点 */
  stepM: 5,
  /** 抹平多长的起伏，是地图上那一段直线长度的几成；最短、最长 */
  share: 0.5, leastM: 45, mostM: 85,
  /** 直线再长，离弯这么远以外就当它是真的直线 */
  legM: 250,
  /** 离原线最多这么远：露天、地下 */
  openM: 1.5, deepM: 4,
  /** 两股在接头处这么顺才算接着走，朝向相差的余弦 */
  straight: 0.8,
  /** 超过上限的地方最多收紧几次 */
  rounds: 8,
  /** 离得这么近、又一样走向的两股算并排，间距照原线。原线间距前后各取这么远的平均 */
  pairM: [2.5, 16], levelM: 40, fadeM: 120, pairRounds: 4, fairM: 15, lastM: 30,
  /** 洞里 4 米转过 mostRad 的弯再熨一遍：前后各 longM 一起重解，照 softM 长的起伏抹平。露天离桥和路近，不熨 */
  iron: { mostRad: 0.034, longM: 90, softM: 60, rounds: 3 },
  /** 每一格走多远，前后匀多长 */
  evenM: 120,
  /** 道岔分出去的一股，开头这么长跟着正线走 */
  leadM: 40,
  /** 同一股钢轨在资料里存了两份的：原线差不到 offM、走向一样、连着 longM 以上，后一份就跟着前一份走，分开以后在 easeM 里回到自己的线。两段重合之间不到 crossM 的是渡线，两头各松开 looseM 再连一条顺的 S 弯 */
  twin: { offM: 0.05, longM: 30, easeM: 120, crossM: 120, looseM: 25 },
} as const
const PIN = 1e4
/**
 * 站台：整段拉直，每 stepM 取一点。拉直要挪过 mostOffM（露天 openMostOffM）的改成很缓的弯，半径不小于 leastRadiusM，这个数是推定，规范原文没有取到。
 * 洞里的站台定走向时两头各多看 lookM，弯紧贴站台头的站才不会在站台外甩出去太远。
 * 站台边上离原线的上限跟着放宽，离站台 easeM 以外才收回来，另给 turnM（地下，露天按上限的比例少给）让弯道从站台头上平着起，放到 openM、deepM 为止；短车的线站台短、弯也急，露天不超过站台长的 shareM 倍。alike 是走向相差的余弦，alongM、asideM 是并排两座最多错开多少
 */
const PLATFORM = { turnM: 8, openM: 4.6, deepM: 7.8, shareM: 0.03, lookM: 30, stepM: 4, mostOffM: 1, openMostOffM: 2, leastRadiusM: 825, easeM: 220, stubM: 40, alike: 0.94, alongM: 160, asideM: 25 } as const
/** 站台外形确实是弯的几座：OpenStreetMap 2026-12-24 的站台面，中线离直线 0.5 m 以上。way 144554243、97533049、97533054、97671074、97533047、97666226 */
const BENT: readonly string[] = ['hongkou-football-stadium', 'caoyang-road', 'zhenping-road', 'chifeng-road', 'zhongtan-road', 'jiangwan-town'].flatMap((name) => [`3/${name}`, `4/${name}`])
const NONE: LaidTrack = { points: [], at: [] }
/** 停车点往前挪了多少、终点站前方的尾轨，见 data/shanghai/stop-marks.json。没有就照 network.json 的停靠点 */
export interface StopSpots { readonly routes: Readonly<Record<string, Readonly<Record<string, { readonly aheadM: number }>>>>; readonly tails: Readonly<Record<string, Pick<ShanghaiNetwork['tracks'][number], 'points' | 'structure'>>> }
const NO_MARKS: StopSpots = { routes: {}, tails: {} }

interface Piece { readonly track: number; readonly isBack: boolean }
interface Chain { readonly pieces: readonly Piece[]; readonly starts: readonly number[]; readonly line: LaidTrack; readonly pins: Pin[] }
interface Curve { readonly stepM: number; readonly x: Float64Array; readonly z: Float64Array; readonly rawX: Float64Array; readonly rawZ: Float64Array; /** 往哪里靠：站台里是拉直后的位置，别处就是原线 */ readonly goalX: Float64Array; readonly goalZ: Float64Array; readonly weight: Float64Array; readonly most: Float64Array; /** 是 1 的在站台里 */ readonly still: Uint8Array }
const lengthOf = ({ at }: LaidTrack): number => at.at(-1) ?? 0
const get = (side: Float64Array, i: number): number => side[i] ?? 0
const keyOf = ({ x, z }: Flat): string => `${Math.round(x * 100)},${Math.round(z * 100)}`

/** 首尾相接的几股串成一条，接头处才圆顺得过去。道岔上三股碰头，最顺的两股接着走，另一股从那里分出去 */
function chainsOf(raw: readonly LaidTrack[]): Piece[][] {
  interface End extends Piece { readonly dx: number; readonly dz: number }
  const ends = new Map<string, End[]>(), linked = new Map<string, Piece>(), nameOf = ({ track, isBack }: Piece): string => `${track}${isBack ? '-' : '+'}`
  raw.forEach(({ points }, track) => {
    for (const isBack of [false, true]) {
      const a = points.at(isBack ? -1 : 0), b = points.at(isBack ? -2 : 1)
      if (!a || !b) continue
      const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, key = keyOf(a), own = { track, isBack, dx: (b.x - a.x) / longM, dz: (b.z - a.z) / longM }, list = ends.get(key)
      if (list) list.push(own); else ends.set(key, [own])
    }
  })
  for (const list of ends.values()) {
    const pairs = list.flatMap((a, i) => list.slice(i + 1).map((b) => ({ a, b, cos: a.dx * b.dx + a.dz * b.dz }))).sort((p, q) => p.cos - q.cos)
    for (const { a, b, cos } of pairs) if (a.track !== b.track && cos < -ROUND.straight && !linked.has(nameOf(a)) && !linked.has(nameOf(b))) { linked.set(nameOf(a), b); linked.set(nameOf(b), a) }
  }
  const seen = new Set<number>(), out: Piece[][] = []
  raw.forEach((_, first) => {
    if (seen.has(first)) return
    let head: Piece = { track: first, isBack: false }
    for (const been = new Set<number>(); !been.has(head.track);) { been.add(head.track); const before = linked.get(nameOf(head)); if (!before) break; head = { track: before.track, isBack: !before.isBack } }
    const chain: Piece[] = []
    for (let own: Piece | undefined = head; own && !seen.has(own.track);) { seen.add(own.track); chain.push(own); own = linked.get(nameOf({ track: own.track, isBack: !own.isBack })) }
    out.push(chain)
  })
  return out
}

/** 站台里的一截：从多少米到多少米，每一米摆在哪里 */
interface Pin { /** 站台里的，后面接道岔、接重合股都不许再动 */ readonly isStation?: boolean; readonly fromM: number; readonly toM: number; readonly place: (m: number) => Flat }
interface Stand { readonly key: string; readonly station: string; readonly route: string; readonly stopM: number; readonly fromM: number; readonly toM: number; readonly spots: readonly (Flat & { readonly m: number })[]; readonly wide: readonly Flat[]; readonly isDeep: boolean }
type Fit = readonly [middle: number, bend: number]

/**
 * 每股轨道里站台占的几截。站台有效长度内拉成一条直线；站台外形确实是弯的站，和拉直要挪过 mostOffM 的站，画一段半径不小于 leastRadiusM 的缓弯。
 * 同一座站里并排的几股一起定走向和弯度，间距才一样宽。
 */
function pinsOf({ routes, tracks: { length: tailsFrom } }: Pick<ShanghaiNetwork, 'routes' | 'tracks'>, platforms: TrackRise['platforms'], raw: readonly LaidTrack[], marks: StopSpots, isDeep: (track: number) => boolean): Pin[][] {
  const tailIds = Object.keys(marks.tails)
  const out = raw.map((): Pin[] => []), stands = new Map<string, Stand>(), users: { readonly key: string; readonly track: number; readonly startM: number }[] = []
  for (const { id, line, tracks, stops, through } of routes) for (const given of [{ tracks, stops }, ...(through ? [through] : [])]) {
    const isThrough = given === through, tail = tailIds.indexOf(id), aheadOf = marks.routes[isThrough ? `${id} through` : id] ?? {}
    const way = { tracks: tail < 0 ? given.tracks : [...given.tracks, tailsFrom + tail], stops: given.stops.map((stop) => ({ ...stop, m: stop.m + (aheadOf[stop.station]?.aheadM ?? 0) })) }
    const starts = way.tracks.reduce<number[]>((sums, track) => [...sums, (sums.at(-1) ?? 0) + lengthOf(raw[track] ?? NONE)], [0]), lengthM = starts.at(-1) ?? 0, [behindM, aheadM] = platforms[line] ?? [0, 0]
    const spotAt = (m: number): Flat & { m: number } => { const k = Math.max(0, starts.findIndex((_, i) => m <= (starts[i + 1] ?? Infinity))), index = way.tracks[Math.min(k, way.tracks.length - 1)] ?? -1, { x, z } = spotOn(raw[index] ?? NONE, m - (starts[k] ?? 0)); return { x, z, m } }
    for (const { m, station } of way.stops) {
      // 离线的尽头只剩一小截，也照站台的直线走，不留一个折
      const backM = m - behindM, frontM = m + aheadM, fromM = backM < PLATFORM.stubM ? 0 : backM, toM = frontM > lengthM - PLATFORM.stubM ? lengthM : frontM, here = way.tracks.findIndex((_, i) => m <= (starts[i + 1] ?? Infinity) + 0.01), key = `${way.tracks[here] ?? ''}/${(m - (starts[here] ?? 0)).toFixed(1)}`
      way.tracks.forEach((track, i) => { const a = starts[i] ?? 0, b = starts[i + 1] ?? 0; if (b > fromM && a < toM) users.push({ key, track, startM: a - m }) })
      const inHole = isDeep(way.tracks[here] ?? -1), lookM = inHole ? PLATFORM.lookM : 0
      if (!stands.has(key)) stands.set(key, { key, station, isDeep: inHole, route: id, stopM: m, fromM: fromM - m, toM: toM - m, spots: Array.from({ length: Math.floor((toM - fromM) / PLATFORM.stepM) + 1 }, (_, k) => spotAt(fromM + k * PLATFORM.stepM)), wide: Array.from({ length: Math.floor((Math.min(lengthM, toM + lookM) - Math.max(0, fromM - lookM)) / PLATFORM.stepM) + 1 }, (_, k) => spotAt(Math.max(0, fromM - lookM) + k * PLATFORM.stepM)) })
    }
  }
  const places = new Map<string, (byM: number) => Flat>()
  for (const group of groupsOf([...stands.values()])) for (const [key, place] of placesOf(group)) places.set(key, place)
  const seen = new Set<string>()
  for (const { key, track, startM } of users) {
    const stand = stands.get(key), place = places.get(key)
    if (!stand || !place || seen.has(`${key}/${track}`)) continue
    seen.add(`${key}/${track}`)
    out[track]?.push({ isStation: true, fromM: Math.max(0, stand.fromM - startM), toM: Math.min(lengthOf(raw[track] ?? NONE), stand.toM - startM), place: (m) => place(m + startM) })
  }
  return out
}
const middleOf = ({ spots }: Stand): Flat => spots[spots.length >> 1] ?? { x: 0, z: 0 }
const turnOf = ({ spots }: Stand): number => { const a = spots[0], b = spots.at(-1); return a && b ? Math.atan2(b.z - a.z, b.x - a.x) : 0 }
/** 并排的站台归在一起：走向差不多，中间前后错开不多，横着离得近 */
function groupsOf(stands: readonly Stand[]): Stand[][] {
  const out: Stand[][] = []
  for (const own of stands) {
    const p = middleOf(own), turn = turnOf(own), c = Math.cos(turn), s = Math.sin(turn), nameOf = ({ station }: Stand): string => station.split('/')[1] ?? station
    const home = out.find((list) => list.some((other) => { const q = middleOf(other), dx = q.x - p.x, dz = q.z - p.z; return nameOf(other) === nameOf(own) && Math.abs(Math.cos(turnOf(other) - turn)) > PLATFORM.alike && Math.abs(dx * c + dz * s) < PLATFORM.alongM && Math.abs(dz * c - dx * s) < PLATFORM.asideM }))
    if (home) home.push(own); else out.push([own])
  }
  return out
}
function placesOf(group: readonly Stand[]): [string, (byM: number) => Flat][] {
  const [first] = group
  if (!first) return []
  let turn = turnOf(first), bend = 0
  const isBent = BENT.some((id) => group.some(({ station }) => station === id))
  /** 顺着走向是 u，横着是 v：每股自己的横向中点和弯度 */
  const fitOf = ({ wide: spots }: Stand, c: number, s: number): { readonly fit: Fit; readonly slope: number; readonly offM: number; readonly u0: number } => {
    const uv = spots.map(({ x, z }) => [x * c + z * s, z * c - x * s] as const), n = uv.length, u0 = uv.reduce((sum, [u]) => sum + u, 0) / n, v0 = uv.reduce((sum, [, v]) => sum + v, 0) / n, w0 = uv.reduce((sum, [u]) => sum + (u - u0) ** 2, 0) / n
    const slope = uv.reduce((sum, [u, v]) => sum + (u - u0) * (v - v0), 0) / (n * w0 || 1), curve = uv.reduce((sum, [u, v]) => sum + ((u - u0) ** 2 - w0) * (v - v0), 0) / (uv.reduce((sum, [u]) => sum + ((u - u0) ** 2 - w0) ** 2, 0) || 1)
    return { fit: [v0, curve * 2], slope, offM: Math.max(...uv.map(([u, v]) => Math.abs(v - v0 - slope * (u - u0)))), u0 }
  }
  for (let round = 0; round < 3; round++) { const c = Math.cos(turn), s = Math.sin(turn); turn += Math.atan(group.reduce((sum, own) => sum + fitOf(own, c, s).slope, 0) / group.length) }
  const c = Math.cos(turn), s = Math.sin(turn), fits = group.map((own) => fitOf(own, c, s)), offM = Math.max(...fits.map((own) => own.offM)), most = 1 / PLATFORM.leastRadiusM
  if (isBent || offM > (first.isDeep ? PLATFORM.mostOffM : PLATFORM.openMostOffM)) bend = Math.max(-most, Math.min(most, fits.reduce((sum, { fit }) => sum + fit[1], 0) / fits.length))
  const uMid = fits.reduce((sum, { u0 }) => sum + u0, 0) / fits.length
  return group.map((own, i) => {
    const { spots, stopM } = own, at = spots.find(({ m }) => m >= stopM - PLATFORM.stepM / 2) ?? middleOf(own), uStop = at.x * c + at.z * s - ('m' in at ? (Number(at.m) - stopM) * Math.sign(Math.cos(turnOf(own) - turn)) : 0), sign = Math.sign(Math.cos(turnOf(own) - turn)) || 1
    const us = spots.map(({ x, z }) => x * c + z * s - uMid), mean = us.reduce((sum, u) => sum + u * u, 0) / us.length, middle = (fits[i]?.fit[0] ?? 0) - bend * mean / 2
    return [own.key, (byM) => { const u = uStop + byM * sign, v = middle + bend * (u - uMid) ** 2 / 2; return { x: u * c - v * s, z: u * s + v * c } }]
  })
}

function chained(pieces: readonly Piece[], raw: readonly LaidTrack[], pinned: readonly (readonly Pin[])[]): Chain {
  const points: Flat[] = [], pins: Pin[] = [], starts: number[] = []
  let longM = 0
  for (const { track, isBack } of pieces) {
    const own = raw[track] ?? { points: [], at: [] }, lengthM = lengthOf(own), list = isBack ? [...own.points].reverse() : own.points
    starts.push(longM)
    points.push(...(points.length ? list.slice(1) : list))
    const startM = longM
    for (const { fromM, toM, place, isStation = false } of pinned[track] ?? []) pins.push(isBack ? { isStation, fromM: startM + lengthM - toM, toM: startM + lengthM - fromM, place: (m) => place(startM + lengthM - m) } : { isStation, fromM: startM + fromM, toM: startM + toM, place: (m) => place(m - startM) })
    longM += lengthM
  }
  return { pieces, starts, line: laid(points), pins }
}

/** 三阶差分平方和加上离原线的距离平方和最小：弯度变化最慢，又不离原线太远。系数是七条对角线，消一遍、代一遍 */
function solve(weight: Float64Array, ...sides: Float64Array[]): void {
  const n = weight.length, C = [-1, 3, -3, 1], band = [0, 1, 2, 3].map(() => new Float64Array(n)), [d = weight, e = weight, f = weight, g = weight] = band
  for (const side of sides) for (let i = 0; i < n; i++) side[i] = get(side, i) * get(weight, i)
  for (let i = 0; i + 3 < n; i++) for (let a = 0; a < 4; a++) for (let b = a; b < 4; b++) { const row = band[b - a]; if (row) row[i + a] = get(row, i + a) + (C[a] ?? 0) * (C[b] ?? 0) }
  for (let i = 0; i < n; i++) d[i] = get(d, i) + get(weight, i)
  for (let i = 0; i < n; i++) {
    const own = get(d, i), e0 = get(e, i), f0 = get(f, i), g0 = get(g, i), l1 = e0 / own, l2 = f0 / own, l3 = g0 / own
    if (i + 1 < n) { d[i + 1] = get(d, i + 1) - l1 * e0; e[i + 1] = get(e, i + 1) - l1 * f0; f[i + 1] = get(f, i + 1) - l1 * g0 }
    if (i + 2 < n) { d[i + 2] = get(d, i + 2) - l2 * f0; e[i + 2] = get(e, i + 2) - l2 * g0 }
    if (i + 3 < n) d[i + 3] = get(d, i + 3) - l3 * g0
    e[i] = l1; f[i] = l2; g[i] = l3
  }
  for (const side of sides) {
    for (let i = 0; i < n; i++) side[i] = get(side, i) - (i > 0 ? get(e, i - 1) * get(side, i - 1) : 0) - (i > 1 ? get(f, i - 2) * get(side, i - 2) : 0) - (i > 2 ? get(g, i - 3) * get(side, i - 3) : 0)
    for (let i = 0; i < n; i++) side[i] = get(side, i) / get(d, i)
    for (let i = n - 1; i >= 0; i--) side[i] = get(side, i) - get(e, i) * (i + 1 < n ? get(side, i + 1) : 0) - get(f, i) * (i + 2 < n ? get(side, i + 2) : 0) - get(g, i) * (i + 3 < n ? get(side, i + 3) : 0)
  }
}

/** 第 i 个点就是原来的第 i × stepM 米 */
function curveOf({ line: { points, at }, pins }: Chain, mostAt: (m: number) => number): Curve {
  const lengthM = at.at(-1) ?? 0, n = Math.max(4, Math.round(lengthM / ROUND.stepM)), stepM = lengthM / n, sides = Array.from({ length: 6 }, () => new Float64Array(n + 1)), [x, z, rawX, rawZ, weight, most] = sides, reach = new Float64Array(n + 1), still = new Uint8Array(n + 1)
  if (!x || !z || !rawX || !rawZ || !weight || !most) throw new Error('没有地方放')
  for (let i = 0, k = 0; i <= n; i++) {
    const m = i === n ? lengthM : i * stepM
    while (k < at.length - 2 && (at[k + 1] ?? 0) <= m) k++
    const a = points[k], b = points[k + 1], fromM = at[k] ?? 0, toM = at[k + 1] ?? fromM, legM = toM - fromM, t = legM > 0 ? (m - fromM) / legM : 0
    if (!a || !b) continue
    rawX[i] = a.x + (b.x - a.x) * t
    rawZ[i] = a.z + (b.z - a.z) * t
    most[i] = mostAt(m)
    reach[i] = Math.min(m - fromM, toM - m) > ROUND.legM / 2 ? ROUND.leastM : Math.max(ROUND.leastM, Math.min(ROUND.mostM, ROUND.share * Math.min(legM, ROUND.legM)))
  }
  const wide = Math.round(35 / stepM)
  for (let i = 0; i <= n; i++) {
    let sum = 0, count = 0
    for (let k = Math.max(0, i - wide); k <= Math.min(n, i + wide); k++) { sum += get(reach, k); count++ }
    weight[i] = (stepM / (sum / count)) ** 6
  }
  weight[0] = weight[n] = PIN
  const goalX = rawX.slice(), goalZ = rawZ.slice(), ease = Math.round(PLATFORM.easeM / stepM)
  for (const { fromM, toM, place, isStation } of pins) {
    // 洞里的站台往外取整，弯才不会从站台端头里面就开始；露天上限小，往外取就转得太急
    const isWide = isStation && mostAt((fromM + toM) / 2) >= ROUND.deepM, [low, high] = isWide ? [Math.floor, Math.ceil] : [Math.ceil, Math.floor], first = Math.max(0, low(fromM / stepM + (isWide ? 1e-6 : -1e-6))), last = Math.min(n, high(toM / stepM + (isWide ? -1e-6 : 1e-6)))
    let offM = 0
    for (let i = first; i <= last; i++) { const p = place(i * stepM); goalX[i] = p.x; goalZ[i] = p.z; weight[i] = PIN; if (isStation) still[i] = 1; offM = Math.max(offM, Math.hypot(p.x - get(rawX, i), p.z - get(rawZ, i))) }
    for (let i = Math.max(0, first - ease); i <= Math.min(n, last + ease); i++) { const usualM = mostAt(i * stepM), isDeep = usualM >= ROUND.deepM; most[i] = Math.max(get(most, i), Math.min(isDeep ? PLATFORM.deepM : Math.min(PLATFORM.openM, PLATFORM.shareM * (toM - fromM)), usualM + (offM + PLATFORM.turnM * usualM / ROUND.deepM) * (1 - Math.max(0, first - i, i - last) / ease))) }
  }
  const curve = { stepM, x, z, rawX, rawZ, goalX, goalZ, weight, most, still }
  tighten(curve)
  return curve
}

/** 离原线的垂直距离超过上限的地方收紧一些，再解一次 */
function tighten({ x, z, rawX, rawZ, goalX, goalZ, weight, most, stepM }: Curve): void {
  const n = x.length, share = new Float64Array(n), wide = Math.round(50 / stepM)
  for (let round = 0; ; round++) {
    x.set(goalX); z.set(goalZ)
    solve(weight, x, z)
    let isOver = false
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = get(rawX, b) - get(rawX, a), dz = get(rawZ, b) - get(rawZ, a), off = Math.abs((get(x, i) - get(rawX, i)) * dz - (get(z, i) - get(rawZ, i)) * dx) / (Math.hypot(dx, dz) || 1)
      share[i] = off / get(most, i)
      if (off > get(most, i)) isOver = true
    }
    if (!isOver || round >= ROUND.rounds) return
    for (let i = 0; i < n; i++) { let top = 0; for (let k = Math.max(0, i - wide); k <= Math.min(n - 1, i + wide); k++) top = Math.max(top, get(share, k)); if (top > 0.9 && get(weight, i) < PIN) weight[i] = Math.min(PIN, get(weight, i) * (top / 0.85) ** 2) }
  }
}

// ---- 并排的两股 ----

interface Mate { readonly chain: number; readonly at: number }
const CELL_M = 40
function gridOf(curves: readonly Curve[]): Map<string, Mate[]> {
  const out = new Map<string, Mate[]>()
  curves.forEach(({ rawX, rawZ }, chain) => rawX.forEach((x, at) => { const key = `${Math.floor(x / CELL_M)},${Math.floor(get(rawZ, at) / CELL_M)}`, list = out.get(key); if (list) list.push({ chain, at }); else out.set(key, [{ chain, at }]) }))
  return out
}
/** 离 p 最近的一处：在 near 前后几格里找。返回指过去的单位方向和距离 */
function footOn(x: Float64Array, z: Float64Array, near: number, px: number, pz: number): { readonly awayM: number; readonly nx: number; readonly nz: number; readonly at: number } {
  let best = { awayM: Infinity, nx: 0, nz: 0, at: near }
  for (let i = Math.max(1, near - 4); i <= Math.min(x.length - 1, near + 5); i++) {
    const ax = get(x, i - 1), az = get(z, i - 1), dx = get(x, i) - ax, dz = get(z, i) - az, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1))), ox = ax + dx * t - px, oz = az + dz * t - pz, awayM = Math.hypot(ox, oz)
    if (awayM < best.awayM) best = { awayM, nx: ox / (awayM || 1), nz: oz / (awayM || 1), at: i }
  }
  return best
}
/** 圆顺以后把并排两股的间距拨回原线的样子：各让一半，钉住的不动，另一股多让 */
function level(curves: readonly Curve[]): void {
  const grid = gridOf(curves), [leastM, mostM] = ROUND.pairM
  const pairs = curves.map(({ rawX, rawZ, weight, stepM }, own) => {
    const n = rawX.length, mates: (Mate | null)[] = [], gap = new Float64Array(n), keep = new Float64Array(n), want = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const px = get(rawX, i), pz = get(rawZ, i), a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), hx = get(rawX, b) - get(rawX, a), hz = get(rawZ, b) - get(rawZ, a), last = mates[i - 1]
      let best: Mate | null = null, bestM = Infinity
      for (let cx = Math.floor(px / CELL_M) - 1; cx <= Math.floor(px / CELL_M) + 1; cx++) for (let cz = Math.floor(pz / CELL_M) - 1; cz <= Math.floor(pz / CELL_M) + 1; cz++) for (const mate of grid.get(`${cx},${cz}`) ?? []) {
        const other = curves[mate.chain]
        if (!other || (mate.chain === own && Math.abs(mate.at - i) * stepM < 300)) continue
        const q = mate.at, awayM = Math.hypot(get(other.rawX, q) - px, get(other.rawZ, q) - pz) - (last?.chain === mate.chain ? 3 : 0), c = Math.max(0, q - 1), d = Math.min(other.rawX.length - 1, q + 1), kx = get(other.rawX, d) - get(other.rawX, c), kz = get(other.rawZ, d) - get(other.rawZ, c)
        if (awayM < bestM && awayM < mostM + 4 && Math.abs(hx * kx + hz * kz) > 0.94 * Math.hypot(hx, hz) * Math.hypot(kx, kz)) { best = mate; bestM = awayM }
      }
      const other = best && curves[best.chain], foot = best && other ? footOn(other.rawX, other.rawZ, best.at, px, pz) : null
      mates.push(foot && foot.awayM > leastM && foot.awayM < mostM ? best : null)
      gap[i] = mates[i] ? foot?.awayM ?? 0 : 0
    }
    const wide = Math.round(ROUND.levelM / stepM), fade = Math.round(ROUND.fadeM / stepM)
    for (let i = 0; i < n; i++) {
      const mate = mates[i]
      if (!mate) continue
      let sum = 0, count = 0, freeAt = fade
      for (let k = Math.max(0, i - fade); k <= Math.min(n - 1, i + fade); k++) { if (mates[k]?.chain !== mate.chain) freeAt = Math.min(freeAt, Math.abs(k - i)); else if (Math.abs(k - i) <= wide) { sum += get(gap, k); count++ } }
      want[i] = sum / count
      for (let k = Math.max(0, i - fade); k <= Math.min(n - 1, i + fade); k++) if (get(weight, k) >= PIN) freeAt = Math.min(freeAt, Math.abs(k - i)) // 站台不动，旁边的也渐渐不动，头上才没有台阶
      const t = freeAt / fade
      keep[i] = t * t * (3 - 2 * t)
    }
    return { mates, keep, want }
  })
  for (let round = 0; round < ROUND.pairRounds; round++) {
    const moves = curves.map(({ x, z, weight, stepM }, own) => {
      const n = x.length, { mates = [], keep = weight, want = weight } = pairs[own] ?? {}, mx = new Float64Array(n), mz = new Float64Array(n), sx = new Float64Array(n), sz = new Float64Array(n), wide = Math.round(25 / stepM)
      for (let i = 0; i < n; i++) {
        const mate = mates[i], other = mate && curves[mate.chain]
        if (!mate || !other || get(weight, i) >= PIN) continue
        const foot = footOn(other.x, other.z, mate.at, get(x, i), get(z, i)), by = (foot.awayM - get(want, i)) / 2 * get(keep, i)
        mx[i] = foot.nx * by; mz[i] = foot.nz * by
      }
      for (let i = 0; i < n; i++) { let a = 0, b = 0; const w = Math.min(wide, i, n - 1 - i); for (let k = i - w; k <= i + w; k++) { a += get(mx, k); b += get(mz, k) } sx[i] = a / (2 * w + 1); sz[i] = b / (2 * w + 1) }
      return { sx, sz }
    })
    curves.forEach(({ x, z, weight, goalX, goalZ, stepM }, own) => {
      const { sx, sz } = moves[own] ?? { sx: x, sz: z }, fair = weight.map((w) => (w >= PIN ? PIN : (stepM / (round === ROUND.pairRounds - 1 ? ROUND.lastM : ROUND.fairM)) ** 6))
      for (let i = 0; i < x.length; i++) { const isPinned = get(weight, i) >= PIN; x[i] = isPinned ? get(goalX, i) : get(x, i) + get(sx, i); z[i] = isPinned ? get(goalZ, i) : get(z, i) + get(sz, i) }
      solve(fair, x, z)
    })
  }
}

function iron({ x, z, weight, most, stepM }: Curve): void {
  const { mostRad, longM, softM, rounds } = ROUND.iron, long = Math.round(longM / stepM), n = x.length
  const turnAt = (i: number): number => { const ux = get(x, i) - get(x, i - 1), uz = get(z, i) - get(z, i - 1), vx = get(x, i + 1) - get(x, i), vz = get(z, i + 1) - get(z, i); return Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) * 4 / stepM }
  for (let round = 0; round < rounds; round++) for (let i = 1; i < n - 1; i++) {
    if (get(most, i) < ROUND.deepM || turnAt(i) <= mostRad) continue
    let a = i, b = i
    while (a > 1 && i - a < long && get(weight, a) < PIN) a--
    while (b < n - 2 && b - i < long && get(weight, b) < PIN) b++
    // 两头各钉两点，位置和方向都接得上
    const sides = [x, z].map((side) => side.slice(a - 1, b + 2)), soft = new Float64Array(b - a + 3).fill((stepM / softM) ** 6)
    soft[0] = soft[1] = soft[b - a + 1] = soft[b - a + 2] = PIN
    solve(soft, ...sides)
    sides.forEach((side, k) => { (k ? z : x).set(side, a - 1) })
    i = b
  }
}
/** 弯道切近了，同样多的里程走的路就短，过后又要补回来。两处钉住的点之间，把每一格走多远前后匀一匀：线的样子不变，只是哪一米对到哪里挪一点 */
function even({ x, z, weight, stepM }: Curve): void {
  const wide = Math.round(ROUND.evenM / stepM), wasX = x.slice(), wasZ = z.slice()
  for (let a = 0; a < x.length - 1;) {
    let b = a + 1
    while (b < x.length - 1 && get(weight, b) < PIN) b++
    const longs = Array.from({ length: b - a }, (_, k) => Math.hypot(get(wasX, a + k + 1) - get(wasX, a + k), get(wasZ, a + k + 1) - get(wasZ, a + k)))
    const sums = longs.reduce<number[]>((all, own) => [...all, (all.at(-1) ?? 0) + own], [0]), soft = longs.map((_, k) => { const from = Math.max(0, k - wide), to = Math.min(longs.length, k + wide + 1); return ((sums[to] ?? 0) - (sums[from] ?? 0)) / (to - from) }), scale = (sums.at(-1) ?? 0) / (soft.reduce((all, own) => all + own, 0) || 1)
    for (let k = 1, i = 0, goneM = 0; k < b - a; k++) {
      goneM += (soft[k - 1] ?? 0) * scale
      while (i < longs.length - 1 && (sums[i + 1] ?? 0) < goneM) i++
      const p = placeOn({ x: wasX, z: wasZ, stepM: 1 }, a + i + (goneM - (sums[i] ?? 0)) / (longs[i] || 1))
      x[a + k] = p.x; z[a + k] = p.z
    }
    a = b
  }
}

// ---- 同一股钢轨存了两份的 ----

/** 自己第 from 到 to 个点，对着 chain 那一条的这些里程 */
interface Twin { readonly chain: number; readonly from: number; readonly at: readonly number[] }
/** 大站车走原来整股、普通车走切开的几股，终到站和对面发车共一股，都是这样来的。各算各的会差出一两米，画面里一股轨变成两股 */
function twinsOf(chains: readonly Chain[]): Twin[][] {
  interface Leg { readonly chain: number; readonly k: number }
  const cells = new Map<string, Leg[]>(), cellOf = (x: number, z: number): string => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`, { offM, longM } = ROUND.twin
  chains.forEach(({ line: { points } }, chain) => points.forEach((b, k) => {
    const a = points[k - 1] ?? b, n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 10), keys = new Set<string>()
    for (let i = 0; i <= n; i++) keys.add(cellOf(a.x + (b.x - a.x) * i / (n || 1), a.z + (b.z - a.z) * i / (n || 1)))
    for (const key of keys) { const list = cells.get(key); if (list) list.push({ chain, k }); else cells.set(key, [{ chain, k }]) }
  }))
  return chains.map(({ line }, own) => {
    const lengthM = lengthOf(line), n = Math.max(4, Math.round(lengthM / ROUND.stepM)), out: { chain: number; from: number; at: number[] }[] = []
    let leg = 1
    for (let i = 0; i <= n; i++) {
      const m = lengthM * i / n
      while (leg < line.at.length - 1 && (line.at[leg] ?? 0) < m) leg++
      const a = line.points[leg - 1], b = line.points[leg], fromM = line.at[leg - 1] ?? 0, legM = (line.at[leg] ?? 0) - fromM
      if (!a || !b || !legM) continue
      const ux = (b.x - a.x) / legM, uz = (b.z - a.z) / legM, x = a.x + ux * (m - fromM), z = a.z + uz * (m - fromM)
      let best: { chain: number; m: number } | null = null
      // 正好压在格子边上的点，差几毫米就分到隔壁格，所以边上几格都看
      for (const key of new Set([-1, 1].flatMap((dx) => [-1, 1].map((dz) => cellOf(x + dx, z + dz))))) for (const { chain, k } of cells.get(key) ?? []) {
        if (chain >= own || (best && chain > best.chain)) continue
        const at = chains[chain]?.line, c = at?.points[k - 1], d = at?.points[k], startM = at?.at[k - 1] ?? 0, longLegM = (at?.at[k] ?? 0) - startM
        if (!c || !d || !longLegM) continue
        const vx = (d.x - c.x) / longLegM, vz = (d.z - c.z) / longLegM, t = Math.max(0, Math.min(longLegM, (x - c.x) * vx + (z - c.z) * vz))
        if (Math.hypot(x - c.x - vx * t, z - c.z - vz * t) < offM && Math.abs(ux * vx + uz * vz) > 0.98) best = { chain, m: startM + t }
      }
      const last = out.at(-1)
      if (!best) continue
      if (last?.chain === best.chain && last.from + last.at.length === i) last.at.push(best.m); else out.push({ chain: best.chain, from: i, at: [best.m] })
    }
    return out.filter(({ at }) => at.length * ROUND.stepM >= longM)
  })
}
/** 后一份照抄前一份；抄完的那头，位置和方向的差在 easeM 里顺着消掉。中间只隔一条渡线的，照两头的位置和方向重连 */
function follow(own: Curve, curves: readonly Curve[], twins: readonly Twin[]): void {
  const n = own.x.length, isOn = new Uint8Array(n), { easeM, crossM, looseM } = ROUND.twin, wasX = own.x.slice(), wasZ = own.z.slice(), loose = Math.round(looseM / own.stepM)
  for (const { chain, from, at } of twins) { const main = curves[chain]; if (main) at.forEach((m, k) => { const p = placeOn(main, m), i = from + k; own.x[i] = p.x; own.z[i] = p.z; isOn[i] = 1 }) }
  const cross = (a: number, b: number): void => {
    // 只隔一两个点的不是渡线，是接头处没认上，照直连过去
    const by = (b - a) * own.stepM > looseM ? loose : 0
    let from = a, to = b
    while (from > 1 && from > a - by && !own.still[from - 1]) from--
    while (to < n - 2 && to < b + by && !own.still[to + 1]) to++
    const long = to - from
    for (const side of [own.x, own.z]) {
      const p = get(side, from), q = get(side, to), u = p - get(side, from - 1), v = get(side, to + 1) - q
      for (let k = 1; k < long; k++) { const s = k / long, w = quintic(s, 1, 0); side[from + k] = (p + u * k) * w + (q - v * (long - k)) * (1 - w) }
    }
  }
  const ease = (end: number, step: 1 | -1): void => {
    let room = 1
    while (room * own.stepM < easeM && end + step * (room + 1) >= 0 && end + step * (room + 1) < n && !isOn[end + step * (room + 1)] && !own.still[end + step * (room + 1)]) room++
    for (const [side, was] of [[own.x, wasX], [own.z, wasZ]] as const) { const a = get(side, end) - get(was, end), slope = a - (get(side, end - step) - get(was, end - step)); for (let k = 1; k < room; k++) side[end + step * k] = get(side, end + step * k) + quintic(k / room, a, slope * room) }
  }
  for (let i = 0; i < n; i++) {
    if (!isOn[i]) continue
    let next = i + 1
    while (next < n && !isOn[next]) next++
    if (next < n && next > i + 1 && (next - i) * own.stepM <= crossM) { cross(i, next); continue }
    if (next > i + 1 && i + 1 < n) ease(i, 1)
    if (next > i + 1 && next < n) ease(next, -1)
  }
  const first = isOn.indexOf(1)
  if (first > 0) ease(first, -1)
}
/** 五次曲线：s 为 0 时是 value、斜率 slope，到 1 时位置、方向、弯度都归零 */
function quintic(s: number, value: number, slope: number): number { const r = 1 - s; return r ** 3 * (value * (1 + 3 * s + 6 * s * s) + slope * s * (1 + 3 * s)) }

// ---- 存下来 ----

/** 站台、道岔都接好的整张网，里程照旧 */
export function roundNetwork(network: ShanghaiNetwork, platforms: TrackRise['platforms'], marks: StopSpots = NO_MARKS): { readonly tracks: Curve2[]; readonly tails: Record<string, Curve2> } {
  // 终点站前方的尾轨接在各股后面，一起圆顺，存的时候再分开
  const ends = Object.entries(marks.tails), all = [...network.tracks, ...ends.map(([, own]) => own)]
  const raw = all.map(({ points }) => laid(pathPoints(points))), pinned = pinsOf(network, platforms, raw, marks, (track) => all[track]?.structure === 'underground'), pieces = chainsOf(raw), nodeAt = new Map<string, { chain: number; m: number }>()
  const chains = pieces.map((own) => chained(own, raw, pinned))
  const mostOf = ({ pieces: own, starts }: Chain) => (m: number): number => (all[own[Math.max(0, starts.filter((fromM) => fromM <= m).length - 1)]?.track ?? -1]?.structure === 'underground' ? ROUND.deepM : ROUND.openM)
  // 别的链从中间经过这个点，这一头就是道岔
  chains.forEach(({ pieces: own, starts, line }, chain) => own.forEach((_, i) => { if (i > 0) { const m = starts[i] ?? 0, p = line.points[line.at.findIndex((at) => Math.abs(at - m) < 0.001)]; if (p) nodeAt.set(keyOf(p), { chain, m }) } }))
  const forks = chains.map(({ line }) => [line.points[0], line.points.at(-1)].map((p) => (p && nodeAt.get(keyOf(p))) || null))
  // 道岔处正线钉在原线上；落在站台里的照站台的位置，不另钉
  forks.flat().forEach((fork) => { const own = fork && chains[fork.chain]; if (own && !own.pins.some(({ fromM, toM }) => fork.m >= fromM && fork.m <= toM)) own.pins.push({ fromM: fork.m - 2.6, toM: fork.m + 2.6, place: (m) => spotOn(own.line, m) }) })
  const twins = twinsOf(chains)
  // 后一份的站台钉住了，前一份在那里也得钉在同一处，不然跟过去站台就挪了
  twins.forEach((list, own) => {
    const { line, pins } = chains[own] ?? { line: NONE, pins: [] }, n = Math.max(4, Math.round(lengthOf(line) / ROUND.stepM)), stepM = lengthOf(line) / n
    for (const { chain, from, at } of list) at.forEach((m, k) => {
      const here = (from + k) * stepM, pin = pins.find(({ fromM, toM }) => here >= fromM && here <= toM), main = chains[chain]
      if (!pin || !main || main.pins.some(({ fromM, toM }) => m >= fromM && m <= toM)) return
      const next = at[k + 1] ?? m, last = at[k - 1] ?? m, back = next === last ? 1 : Math.sign(next - last)
      main.pins.push({ isStation: pin.isStation ?? false, fromM: m - 2.6, toM: m + 2.6, place: (x) => pin.place(here + (x - m) * back) })
    })
  })
  const curves = chains.map((chain) => curveOf(chain, mostOf(chain)))
  level(curves)
  curves.forEach(iron)
  curves.forEach(even)
  forks.forEach((ends, own) => { const curve = curves[own], chain = chains[own]; if (curve && chain) ends.forEach((fork, side) => { const main = fork && curves[fork.chain]; if (main) joinFork(curve, main, fork.m, side === 1) }) })
  curves.forEach((own, i) => { follow(own, curves, twins[i] ?? []) })
  const out: Curve2[] = []
  chains.forEach(({ pieces: own, starts }, i) => own.forEach(({ track, isBack }, k) => { const curve = curves[i], base = raw[track]; if (curve && base) out[track] = { curve, fromM: starts[k] ?? 0, lengthM: lengthOf(base), isBack } }))
  return { tracks: out.slice(0, network.tracks.length), tails: Object.fromEntries(ends.flatMap(([id], i) => { const own = out[network.tracks.length + i]; return own ? [[id, own]] : [] })) }
}
interface Curve2 { readonly curve: Curve; readonly fromM: number; readonly lengthM: number; readonly isBack: boolean }
/** 道岔离站台不到 far 格的：从正线的位置和方向，用一条五次曲线接到站台头上，两头弯度都是零，站台不动。不是这样的返回 false */
function joinShort(own: Curve, at: number, inward: 1 | -1, far: number, dx: number, dz: number, from: Flat): boolean {
  let room = 2
  while (room <= far && !own.still[at + inward * room]) room++
  if (room > far || room * own.stepM < ROUND.leadM / 2) return false
  const end = at + inward * room
  for (const [side, start, slope] of [[own.x, from.x, dx], [own.z, from.z, dz]] as const) {
    const goal = get(side, end), last = (get(side, end + inward) - goal) * room
    for (let k = 0; k < room; k++) { const s = k / room; side[at + inward * k] = quintic(s, start, slope * room) + quintic(1 - s, goal, -last) }
  }
  return true
}
/** 分出去的一股从正线的位置和方向上起头，再慢慢回到自己的线 */
function joinFork(own: Curve, main: Curve, mainM: number, isEnd: boolean): void {
  const n = own.x.length - 1, at = isEnd ? n : 0, inward = isEnd ? -1 : 1, p = placeOn(main, mainM), far = Math.min(n, Math.round(3 * ROUND.leadM / own.stepM)), sign = Math.sign(p.dx * (get(own.rawX, at + inward) - get(own.rawX, at)) + p.dz * (get(own.rawZ, at + inward) - get(own.rawZ, at))) || 1
  const ax = p.x - get(own.x, at), az = p.z - get(own.z, at), tx = p.dx * sign * own.stepM - (get(own.x, at + inward) - get(own.x, at)), tz = p.dz * sign * own.stepM - (get(own.z, at + inward) - get(own.z, at)), longM = far * own.stepM
  if (joinShort(own, at, inward, far, p.dx * sign * own.stepM, p.dz * sign * own.stepM, p)) return
  // 五次曲线：头上位置和方向都对上正线，尾上位置、方向、弯度都不变
  for (let k = 0; k <= far; k++) { const s = k / far, i = at + inward * k; own.x[i] = get(own.x, i) + quintic(s, ax, tx * longM / own.stepM); own.z[i] = get(own.z, i) + quintic(s, az, tz * longM / own.stepM) }
}
function placeOn({ stepM, x, z }: Pick<Curve, 'stepM' | 'x' | 'z'>, m: number): { x: number; z: number; dx: number; dz: number } {
  const last = x.length - 1, u = Math.max(0, Math.min(last, m / stepM)), i = Math.min(last - 1, Math.floor(u)), t = u - i, at = (side: Float64Array, k: number): number => (k < 0 ? 2 * get(side, 0) - get(side, 1) : k > last ? 2 * get(side, last) - get(side, last - 1) : get(side, k))
  const mix = (side: Float64Array): readonly [number, number] => { const p = at(side, i - 1), q = at(side, i), r = at(side, i + 1), s = at(side, i + 2), b = r - p, c = 2 * p - 5 * q + 4 * r - s, d = 3 * (q - r) + s - p; return [q + t * (b + t * (c + t * d)) / 2, (b + t * (2 * c + 3 * d * t)) / 2 / stepM] }
  const [px, dx] = mix(x), [pz, dz] = mix(z), longM = Math.hypot(dx, dz) || 1
  return { x: px, z: pz, dx: dx / longM, dz: dz / longM }
}

/** 存的点越少越好：两点之间照位置和方向连一条三次曲线，差不过这么多就不用再加点 */
const KEEP = { offM: 0.03, turnRad: 0.003, mostM: 1200 } as const
/** 每一股中间有哪些里程是别的股的头：资料里头落在它身上。这些地方一定存一个点，几股在岔口才对得准 */
function jointsOf(tracks: ShanghaiNetwork['tracks']): number[][] {
  const lines = tracks.map(({ points }) => laid(pathPoints(points))), nearM = 0.05, cells = new Map<string, Flat[]>(), cellOf = (x: number, z: number): string => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`
  for (const { points } of lines) for (const p of [points[0], points.at(-1)]) if (p) cells.set(cellOf(p.x, p.z), [...(cells.get(cellOf(p.x, p.z)) ?? []), p])
  return lines.map(({ points, at }) => points.flatMap((b, i) => {
    const a = points[i - 1], fromM = at[i - 1] ?? 0, longM = (at[i] ?? 0) - fromM
    if (!a || !longM) return []
    const keys = new Set(Array.from({ length: Math.ceil(longM / 10) + 1 }, (_, k, n = Math.ceil(longM / 10)) => cellOf(a.x + (b.x - a.x) * k / n, a.z + (b.z - a.z) * k / n)))
    return [...keys].flatMap((key) => cells.get(key) ?? []).flatMap((p) => { const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / longM ** 2)); return Math.hypot(a.x + (b.x - a.x) * t - p.x, a.z + (b.z - a.z) * t - p.z) < nearM ? [fromM + longM * t] : [] })
  }))
}
function packed({ curve, fromM, lengthM, isBack }: Curve2, joints: readonly number[] = []): number[] {
  const n = Math.max(1, Math.round(lengthM / 5)), spots = Array.from({ length: n + 1 }, (_, i) => { const m = lengthM * i / n, p = placeOn(curve, fromM + (isBack ? lengthM - m : m)), s = isBack ? -1 : 1; return { m, x: p.x, z: p.z, dx: p.dx * s, dz: p.dz * s } })
  const rowOf = (i: number): [number, number, number, number] => { const p = spots[i] ?? { m: 0, x: 0, z: 0, dx: 0, dz: 0 }; return [Math.round(p.m * 10), Math.round(p.x * 100), Math.round(p.z * 100), Math.round(Math.atan2(p.dz, p.dx) * 5000)] }
  const held = new Set(joints.map((m) => Math.round(m / lengthM * n)))
  const fits = (i: number, k: number): boolean => {
    const a = rowOf(i), b = rowOf(k), am = (spots[i]?.m ?? 0), bm = (spots[k]?.m ?? 0)
    if (bm - am > KEEP.mostM) return false
    for (let j = i + 1; j < k; j++) { const own = spots[j]; if (!own) continue; if (held.has(j)) return false; const p = spread(a, b, bm - am, (own.m - am) / (bm - am)); if (Math.hypot(p.x - own.x, p.z - own.z) > KEEP.offM || Math.abs(p.dx * own.dz - p.dz * own.dx) > KEEP.turnRad * Math.hypot(p.dx, p.dz)) return false }
    return true
  }
  const keep = [0]
  for (let i = 0; i < n;) { let k = i + 1, step = 1; while (k + step <= n && fits(i, k + step)) { k += step; step *= 2 } while (step >= 1) { if (k + step <= n && fits(i, k + step)) k += step; else step = Math.floor(step / 2) } keep.push(k); i = k }
  let last = [0, 0, 0, 0]
  return keep.flatMap((i) => { const row = rowOf(i), turn = row[3] - (last[3] ?? 0), lap = Math.round(Math.PI * 2 * 5000), out = [row[0] - (last[0] ?? 0), row[1] - (last[1] ?? 0), row[2] - (last[2] ?? 0), turn - lap * Math.round(turn / lap)]; last = row; return out })
}

export function buildPack(network: ShanghaiNetwork, platforms: TrackRise['platforms'], marks?: StopSpots): RoundPack {
  const joints = jointsOf(network.tracks)
  const { tracks, tails } = roundNetwork(network, platforms, marks)
  return {
    schema: 'itrain.track-round/1', version: '1.0.0', network: network.hash,
    note: '上海各股轨道圆顺以后的线，推定，不是实测。由 tools/round-tracks.ts 从 network.json 和 track-rise.json 的站台长度算出，站台里拉直，挪得多的和外形确实弯的站画半径 800 米以上的缓弯。里程仍是 network.json 的。每股一行，四个数一组：里程 0.1 m、x cm、z cm、方向 1/5000 rad，都存和前一点的差；两点之间是三次曲线。',
    tracks: tracks.map((own, i) => packed(own, joints[i])), tails: Object.fromEntries(Object.entries(tails).map(([id, own]) => [id, packed(own)])),
  }
}
export const writePack = (pack: RoundPack): string => `{"schema":"${pack.schema}","version":"${pack.version}","network":"${pack.network}","note":"${pack.note}","tracks":[\n${pack.tracks.map((row) => JSON.stringify(row)).join(',\n')}\n],"tails":${JSON.stringify(pack.tails)}}\n`

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const text = writePack(buildPack(JSON.parse(readFileSync(NETWORK_URL, 'utf8')) as ShanghaiNetwork, (JSON.parse(readFileSync(RISE_URL, 'utf8')) as TrackRise).platforms, JSON.parse(readFileSync(MARKS_URL, 'utf8')) as StopSpots))
  if (process.argv.includes('--check')) { if (readFileSync(PACK_URL, 'utf8') !== text) { console.error('track-round.json 和现在推出来的不一样'); process.exit(1) } } else writeFileSync(PACK_URL, text)
  console.log(`track-round.json ${text.length} 字节`)
}
