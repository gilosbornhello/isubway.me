import { BufferAttribute, BufferGeometry } from 'three'
import { cityId } from '../line/city-facts.ts'
import { laidTracks } from '../line/round-tracks.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import { doorOf, type DoorSide } from '../line/metro-doors.ts'
import type { TrackRise } from '../line/track-rise.ts'
import { resample, type Flat, type Ribbon, type Rgb } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
import { berthsOf } from '../line/stop-marks.ts'

// 全城的露天路堑，列车不在也敞着：一张「洞」告诉贴地的各层哪里不画，一张槽壁、道床和轨道的网格填在里面。
// 列车附近那一段由 exterior-way.ts 画得更细，这里的在着色器里让开，见 city-cut-paint.ts。槽宽、墙厚和那边用同一组数，都是示意。

/** 轨道资料里的路堑、平桥都核过的城才常开。别的城照旧只开列车附近一段 */
const KEPT_OPEN: readonly string[] = ['newyork']
export const keepsCutsOpen = (): boolean => KEPT_OPEN.includes(cityId())

const STEP_M = 12
/** 当中一股缺的一小截补多长，从长的试起。两边的槽在一格里合拢 */
const MEND_M = [STEP_M + 1, 9, 6, 3] as const
/** 轨面比路面低这么多以内是露天的槽，再深是隧道，和 exterior-path.ts 的 TROUGH 一致；轨面低过 fromM 才要挖 */
const DEPTH = { fromM: 0.15, mostM: 5 } as const
/** 挡墙内侧离中线、站台边的挡墙、墙厚、墙头高出路面 */
const WALL = { halfM: 2.75, stationM: 5.75, thickM: 0.35, kerbM: 0.9 } as const
/** 旁边一股这么近就在同一条槽里，中间没有墙；接缝搭一点，不留细缝。再近就是道岔，两股叠着画 */
const BESIDE = { reachM: 12, leastM: 0.5, lapM: 0.3 } as const
/** 道床比轨面低 */
const BED_M = -0.3
const FLOOR_M = -0.5
/** 平桥：板厚、栏板高、栏板厚 */
const LID = { thickM: 0.9, highM: 1.05, railM: 0.3 } as const
/** 站台面比轨面高、边离中线、站台最窄多宽（和旁边一股平分以后的一半） */
const PLATFORM = { topM: 1.05, edgeM: 1.65, leastM: 0.6 } as const
/** 洞口：半宽、顶离路面至少留多少、最高多高；槽比 fromM 浅就没有洞口，轨道自己爬上来 */
const PORTAL = { halfM: 2.3, beamM: 0.7, highM: 4.3, fromM: 1.2 } as const

/** 一面是什么，给着色器。wall 是路堑的石墙，plain 是坡道的混凝土墙。lidded 起的几种在平桥底下或洞口，槽在那里不算开，让不让开另外判断 */
export const FACE = { bed: 0, wall: 1, cap: 2, dark: 3, platform: 4, plain: 5, lidded: 8 } as const

type Network = Pick<ShanghaiNetwork, 'tracks' | 'routes'> & { readonly hash?: string | undefined }
export interface CutSpot extends Flat {
  /** 离这段轨道起点多少米 */
  readonly m: number
  /** 轨面高 */
  readonly y: number
  /** 往右一米的方向 */
  readonly right: readonly [x: number, z: number]
  /** 左右各开到哪里；isShared 是那一侧接着旁边一股，没有墙 */
  readonly sides: readonly [CutSide, CutSide]
}
export interface CutSide { readonly atM: number; readonly isShared: boolean; /** 站台从中线多远到多远 */ readonly platform?: readonly [number, number] }
/** 连着的一段槽。lids 是盖住的几截，stops 是停车时车头的位置 */
export interface CutRun { readonly track: number; /** 写明是路堑的石砌，引道坡是混凝土 */ readonly isStone: boolean; readonly spots: readonly CutSpot[]; readonly lids: readonly (readonly [number, number])[]; /** 两头是不是接着隧道 */ readonly portals: readonly [boolean, boolean] }
interface Line { readonly track: number; readonly spots: readonly (Flat & { readonly m: number; readonly y: number })[]; readonly stations: readonly Berth[] }
/** 站台占的一截。side 是照车门资料开哪一侧，null 是没有资料，两侧都画 */
interface Berth { readonly fromM: number; readonly toM: number; readonly side: DoorSide | null }

const between = (a: Flat & { m: number }, b: Flat & { m: number }, t: number): Flat & { m: number } => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, m: a.m + (b.m - a.m) * t })
const keyOf = ({ x, z }: Flat): string => `${x.toFixed(2)},${z.toFixed(2)}`

/** 每段轨道取密，带上轨面高和站台占的几截。几条交路共用的只出一次 */
function linesOf(network: Network, heights: TrackHeights, { platforms, lids = [] }: TrackRise): Line[] {
  const own = new Map<number, { spots: Line['spots']; stations: Berth[]; lengthM: number }>(), laid = laidTracks(network)
  for (const { id, line, tracks: usual, stops, through } of network.routes) for (const [list, service] of [[usual, undefined], [through?.tracks ?? [], through?.services[0]]] as const) {
    const heightAt = heights.along(id, service), [behindM, aheadM] = platforms[line] ?? [0, 0]
    let startM = 0
    for (const track of list) {
      const fromM = startM
      let made = own.get(track)
      if (!made) {
        const { points, at } = laid(track), run = points.map(({ x, z }, i) => ({ x, z, m: at[i] ?? 0 }))
        const marks = lids.flatMap(([on, from, to]) => (on === track ? [from, to] : []))
        made = { spots: withMarks(resample(run, STEP_M, between), marks).map((p) => ({ ...p, y: heightAt(fromM + p.m) })), stations: [], lengthM: at.at(-1) ?? 0 }
        own.set(track, made)
      }
      startM += made.lengthM
      if (service === undefined) for (const stop of berthsOf({ id, stops }, behindM, aheadM)) if (stop.toM > fromM && stop.fromM < startM) made.stations.push({ fromM: stop.fromM - fromM, toM: stop.toM - fromM, side: doorOf(id, stop.station).side })
    }
  }
  return [...own].map(([track, { spots, stations }]) => ({ track, spots, stations }))
}
/** 平桥的两头各要有一个点，洞才正好停在那里 */
function withMarks(line: readonly (Flat & { m: number })[], marks: readonly number[]): (Flat & { m: number })[] {
  const out = [...line]
  for (const m of marks) {
    const i = out.findIndex((p) => p.m >= m), b = out[i], a = out[i - 1]
    if (a && b && m - a.m > 0.01 && b.m - m > 0.01) out.splice(i, 0, between(a, b, (m - a.m) / (b.m - a.m)))
  }
  return out
}

/** 全城敞着的槽。写明是路堑的都算；地下一段只有连着露天轨道、还没埋深的那一截算，浅埋的地铁不掀开 */
export function cutRuns(network: Network, heights: TrackHeights, rise: TrackRise): CutRun[] {
  const { tracks } = network, lines = linesOf(network, heights, rise), isOut = (track: number): boolean => tracks[track]?.structure !== 'underground', isLow = (y: number): boolean => y < -DEPTH.fromM && y > -DEPTH.mostM
  const openEnds = new Set(lines.flatMap(({ track, spots: [first, ...rest] }) => { const last = rest.at(-1); return isOut(track) && first && last ? [keyOf(first), keyOf(last)] : [] }))
  const runs: { readonly track: number; readonly stations: Line['stations']; readonly spots: Line['spots']; readonly ends: readonly [Line['spots'][number] | undefined, Line['spots'][number] | undefined] }[] = []
  for (const { track, spots, stations } of lines) {
    const n = spots.length, isIn = spots.map(({ y }) => isLow(y))
    if (!isOut(track)) {
      const first = spots[0], last = spots.at(-1), fromStart = first && openEnds.has(keyOf(first)) ? isIn.indexOf(false) : 0, fromEnd = last && openEnds.has(keyOf(last)) ? isIn.lastIndexOf(false) : n - 1
      // 整段都浅又不到底的是浅埋地铁
      if (fromStart < 0 || fromEnd < 0) continue
      for (let i = fromStart; i <= fromEnd; i++) isIn[i] = false
    }
    for (let i = 0; i < n; i++) if (isIn[i] && !isIn[i - 1]) {
      let k = i
      while (isIn[k + 1]) k++
      const before = spots[i - 1], after = spots[k + 1], own = [...edgeOf(before, spots[i]), ...spots.slice(i, k + 1), ...edgeOf(after, spots[k])]
      if (own.length > 1) runs.push({ track, stations, spots: own, ends: [before, after] })
      i = k
    }
  }
  const beside = besideOf(runs.map(({ spots }) => spots)), joined = new Map<string, number>(), lidsOf = (track: number): CutRun['lids'] => (rise.lids ?? []).flatMap(([on, from, to]) => (on === track ? [[from, to] as const] : []))
  // 盖着平桥的几截不算：只看旁边敞着的
  const besideOpen = besideOf(runs.map(({ track, spots }) => { const lids = lidsOf(track); return spots.map((p) => (lids.some(([from, to]) => p.m >= from && p.m <= to) ? null : p)) }))
  for (const { spots } of runs) for (const p of [spots[0], spots.at(-1)]) if (p) joined.set(keyOf(p), (joined.get(keyOf(p)) ?? 0) + 1)
  return runs.map(({ track, spots, stations, ends }, run) => {
    const made = spots.map((p, i): CutSpot => {
      const a = spots[i - 1] ?? p, b = spots[i + 1] ?? p, long = Math.hypot(b.x - a.x, b.z - a.z) || 1, right = [-(b.z - a.z) / long, (b.x - a.x) / long] as const
      const berth = stations.find(({ fromM, toM }) => p.m >= fromM && p.m <= toM), near = beside(run, p, right)
      return { ...p, right, sides: [sideOf(near[0], berth, 'left'), sideOf(near[1], berth, 'right')] }
    })
    const isPortal = (p: CutSpot | undefined, next: Line['spots'][number] | undefined): boolean => p !== undefined && p.y < -PORTAL.fromM && (next ? next.y <= -DEPTH.mostM : joined.get(keyOf(p)) === 1)
    /** 资料里只有当中这一股写成地下、两边的槽照样敞着：不在槽当中立洞口，接上一截地，两边的从那里起自己合拢 */
    const bridged = (p: CutSpot | undefined, way: 1 | -1): CutSpot | null => {
      if (!p || !p.sides.every(({ isShared }) => isShared)) return null
      const ahead = (m: number): Flat => ({ x: p.x + p.right[1] * way * m, z: p.z - p.right[0] * way * m }), isOpen = (m: number): boolean => besideOpen(run, ahead(m), p.right).every((apartM) => apartM < BESIDE.reachM)
      // 前面不远就是平桥的，只接到桥边
      const longM = MEND_M.find((m) => isOpen(m) && isOpen(m / 2))
      return longM === undefined ? null : { ...p, ...ahead(longM), m: p.m + way * longM }
    }
    const first = made[0], last = made.at(-1), isFrom = isPortal(first, ends[0]), isTo = isPortal(last, ends[1]), before = isFrom ? bridged(first, -1) : null, after = isTo ? bridged(last, 1) : null
    return { track, isStone: tracks[track]?.isCutting === true, lids: lidsOf(track), portals: [isFrom && !before, isTo && !after], spots: [...(before ? [before] : []), ...made, ...(after ? [after] : [])] }
  })
}
/** 槽正好开到埋深合适的那一点，不停在取点的格子上 */
function edgeOf(out: Line['spots'][number] | undefined, own: Line['spots'][number] | undefined): Line['spots'] {
  if (!out || !own) return []
  const y = out.y <= -DEPTH.mostM ? -DEPTH.mostM : -DEPTH.fromM, t = (y - own.y) / (out.y - own.y)
  return t > 0.02 && t < 0.98 ? [{ ...between(own, out, t), y }] : []
}
function sideOf(apartM: number, berth: Berth | undefined, side: DoorSide): CutSide {
  const wallM = berth ? WALL.stationM : WALL.halfM, isShared = apartM < wallM + BESIDE.reachM, atM = isShared ? apartM / 2 + BESIDE.lapM : wallM
  return { atM, isShared, ...(berth && (berth.side ?? side) === side && atM > PLATFORM.edgeM + PLATFORM.leastM && { platform: [PLATFORM.edgeM, atM] as const }) }
}
/** 站在一点往左右看，最近的另一股各离多远。只认差不多同向的 */
function besideOf(lines: readonly (readonly (Flat | null)[])[]): (own: number, at: Flat, right: readonly [number, number]) => readonly [number, number] {
  const CELL_M = 20, cells = new Map<string, { readonly a: Flat; readonly b: Flat; readonly line: number }[]>(), cellOf = (v: number) => Math.floor(v / CELL_M)
  lines.forEach((line, i) => line.forEach((b, k) => {
    const a = line[k - 1]
    if (!a || !b) return
    for (let x = cellOf(Math.min(a.x, b.x)); x <= cellOf(Math.max(a.x, b.x)); x++) for (let z = cellOf(Math.min(a.z, b.z)); z <= cellOf(Math.max(a.z, b.z)); z++) {
      const key = `${x},${z}`, list = cells.get(key)
      if (list) list.push({ a, b, line: i })
      else cells.set(key, [{ a, b, line: i }])
    }
  }))
  return (own, at, [rx, rz]) => {
    const out: [number, number] = [Infinity, Infinity], cx = cellOf(at.x), cz = cellOf(at.z)
    for (let x = cx - 1; x <= cx + 1; x++) for (let z = cz - 1; z <= cz + 1; z++) for (const { a, b, line } of cells.get(`${x},${z}`) ?? []) {
      if (line === own) continue
      // 往两边的那条横线和这一小段交在哪里
      const alongA = (a.z - at.z) * rx - (a.x - at.x) * rz, alongB = (b.z - at.z) * rx - (b.x - at.x) * rz, offA = (a.x - at.x) * rx + (a.z - at.z) * rz, offB = (b.x - at.x) * rx + (b.z - at.z) * rz
      if ((alongA > 0) === (alongB > 0) || Math.abs(offB - offA) > Math.abs(alongB - alongA)) continue
      const off = offA + (offB - offA) * alongA / (alongA - alongB), side = off < 0 ? 0 : 1, apartM = Math.abs(off)
      if (apartM >= BESIDE.leastM) out[side] = Math.min(out[side], apartM)
    }
    return out
  }
}

type At = readonly [x: number, y: number, z: number]
class Faces {
  private readonly position: number[] = []
  private readonly normal: number[] = []
  /** 离中线多远、沿线多少米、哪一种面、离路面多深由高度算 */
  private readonly trim: number[] = []
  private readonly index: number[] = []
  quad(corners: readonly [At, At, At, At], kind: number, trims: readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]]): void {
    const [a, b, , d] = corners, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const, first = this.position.length / 3
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const, long = Math.hypot(...n) || 1
    corners.forEach((p, i) => { this.position.push(...p); this.normal.push(n[0] / long, n[1] / long, n[2] / long); this.trim.push(...trims[i] ?? [0, 0], kind) })
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }
  build(): BufferGeometry {
    return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3)).setAttribute('normal', new BufferAttribute(new Float32Array(this.normal), 3))
      .setAttribute('trim', new BufferAttribute(new Float32Array(this.trim), 3)).setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
  }
}
const spotAt = ({ x, z, right }: CutSpot, offM: number, y: number): At => [x + right[0] * offM, y, z + right[1] * offM]
/** 墙头高出路面多少：刚下坡时从地面慢慢长起来 */
const capM = (y: number): number => Math.max(0.05, Math.min(WALL.kerbM, -y))
const isLidded = (lids: CutRun['lids'], a: CutSpot, b: CutSpot): boolean => { const m = (a.m + b.m) / 2; return lids.some(([from, to]) => m > from && m < to) }

/** 洞：路面高的一层，挖到墙厚的一半。平桥那几截不挖 */
export function holeGeometry(runs: readonly CutRun[]): BufferGeometry {
  const faces = new Faces(), edgeM = ({ atM, isShared }: CutSide): number => atM + (isShared ? 0 : WALL.thickM / 2)
  for (const { spots, lids } of runs) spots.forEach((b, i) => {
    const a = spots[i - 1]
    if (!a || isLidded(lids, a, b)) return
    faces.quad([spotAt(a, -edgeM(a.sides[0]), 0), spotAt(b, -edgeM(b.sides[0]), 0), spotAt(b, edgeM(b.sides[1]), 0), spotAt(a, edgeM(a.sides[1]), 0)], 0, [[0, 0], [0, 0], [0, 0], [0, 0]])
  })
  return faces.build()
}
/** 槽里看得见的：道床、两面墙和墙头、站台、平桥的边、洞口 */
export function trenchGeometry(runs: readonly CutRun[]): BufferGeometry {
  const faces = new Faces()
  for (const run of runs) {
    const { spots, lids, portals } = run, wall = run.isStone ? FACE.wall : FACE.plain
    spots.forEach((b, i) => { const a = spots[i - 1]; if (a) drawBay(faces, a, b, isLidded(lids, a, b), wall) })
    for (const lid of lids) for (const [m, isFrom] of [[lid[0], true], [lid[1], false]] as const) {
      const i = spots.findIndex((p) => Math.abs(p.m - m) < 0.02), at = spots[i], out = spots[isFrom ? i - 1 : i + 1]
      // 外头还是盖着的就没有边
      if (at && out && !isLidded(lids, at, out)) drawLidEdge(faces, at, isFrom ? 1 : -1)
    }
    const first = spots[0], last = spots.at(-1)
    if (first && portals[0]) drawPortal(faces, first, 1, wall)
    if (last && portals[1]) drawPortal(faces, last, -1, wall)
  }
  return faces.build()
}
function drawBay(faces: Faces, a: CutSpot, b: CutSpot, isUnder: boolean, wall: number): void {
  const more = isUnder ? FACE.lidded : 0, [al, ar] = a.sides, [bl, br] = b.sides
  faces.quad([spotAt(a, -al.atM, a.y + BED_M), spotAt(a, ar.atM, a.y + BED_M), spotAt(b, br.atM, b.y + BED_M), spotAt(b, -bl.atM, b.y + BED_M)], FACE.bed + more, [[-al.atM, a.m], [ar.atM, a.m], [br.atM, b.m], [-bl.atM, b.m]])
  for (const side of [-1, 1] as const) {
    const p = side < 0 ? al : ar, q = side < 0 ? bl : br, strip = (atA: number, yA: number, atA2: number, yA2: number, atB: number, yB: number, atB2: number, yB2: number, kind: number): void =>
      faces.quad([spotAt(a, side * atA, yA), spotAt(b, side * atB, yB), spotAt(b, side * atB2, yB2), spotAt(a, side * atA2, yA2)], kind + more, [[0, a.m], [0, b.m], [1, b.m], [1, a.m]])
    if (!p.isShared || !q.isShared) {
      const topA = isUnder ? -0.1 : capM(a.y), topB = isUnder ? -0.1 : capM(b.y), { thickM } = WALL
      strip(p.atM, a.y + FLOOR_M, p.atM, topA, q.atM, b.y + FLOOR_M, q.atM, topB, wall)
      if (!isUnder) {
        strip(p.atM, topA, p.atM + thickM, topA, q.atM, topB, q.atM + thickM, topB, FACE.cap)
        strip(p.atM + thickM, -0.1, p.atM + thickM, topA, q.atM + thickM, -0.1, q.atM + thickM, topB, wall)
      }
    }
    if (!p.platform || !q.platform) continue
    const [a0, a1] = p.platform, [b0, b1] = q.platform, up = PLATFORM.topM
    strip(a0, a.y + up, a1, a.y + up, b0, b.y + up, b1, b.y + up, FACE.platform)
    strip(a0, a.y + BED_M, a0, a.y + up, b0, b.y + BED_M, b0, b.y + up, FACE.wall)
  }
}
/** 平桥朝着槽的一头：板的边和栏板。inward 是桥在沿线的哪一边 */
function drawLidEdge(faces: Faces, at: CutSpot, inward: 1 | -1): void {
  const l = -at.sides[0].atM - (at.sides[0].isShared ? 0 : WALL.thickM), r = at.sides[1].atM + (at.sides[1].isShared ? 0 : WALL.thickM), inner: CutSpot = { ...at, x: at.x + at.right[1] * inward * LID.railM, z: at.z - at.right[0] * inward * LID.railM }
  const kind = FACE.cap + FACE.lidded, trims = [[0, 0], [0, 0], [1, 0], [1, 0]] as const, low = Math.max(-LID.thickM, at.y + 0.2)
  faces.quad([spotAt(at, l, low), spotAt(at, r, low), spotAt(at, r, LID.highM), spotAt(at, l, LID.highM)], kind, trims)
  faces.quad([spotAt(inner, l, 0), spotAt(inner, r, 0), spotAt(inner, r, LID.highM), spotAt(inner, l, LID.highM)], kind, trims)
  faces.quad([spotAt(at, l, LID.highM), spotAt(at, r, LID.highM), spotAt(inner, r, LID.highM), spotAt(inner, l, LID.highM)], kind, trims)
}
/** 槽接着隧道的一头：一面墙，中间一个黑洞口 */
function drawPortal(faces: Faces, at: CutSpot, outward: 1 | -1, wall: number): void {
  const l = -at.sides[0].atM, r = at.sides[1].atM, floor = at.y + FLOOR_M, top = capM(at.y), near: CutSpot = { ...at, x: at.x + at.right[1] * outward * 0.08, z: at.z - at.right[0] * outward * 0.08 }, trims = [[0, 0], [0, 0], [1, 0], [1, 0]] as const
  const high = Math.min(-PORTAL.beamM, at.y + PORTAL.highM), l2 = Math.max(l, -PORTAL.halfM), r2 = Math.min(r, PORTAL.halfM)
  faces.quad([spotAt(at, l, floor), spotAt(at, r, floor), spotAt(at, r, top), spotAt(at, l, top)], wall + FACE.lidded, trims)
  faces.quad([spotAt(near, l2, floor), spotAt(near, r2, floor), spotAt(near, r2, high), spotAt(near, l2, high)], FACE.dark + FACE.lidded, trims)
}
/** 远处槽窄得不到一个像素，照这条中线补一条深色带。带子正好在洞里，近处自己就看不见 */
export function cutRibbons(runs: readonly CutRun[], color: Rgb): Ribbon[] {
  return runs.flatMap(({ spots, lids }) => {
    const out: CutSpot[][] = []
    spots.forEach((b, i) => {
      const a = spots[i - 1]
      if (!a || isLidded(lids, a, b)) return
      const last = out.at(-1)
      if (last?.at(-1) === a) last.push(b)
      else out.push([a, b])
    })
    return out.map((points): Ribbon => ({ points: points.map(({ x, z }) => ({ x, z })), halfM: WALL.halfM - 0.1, color }))
  })
}
