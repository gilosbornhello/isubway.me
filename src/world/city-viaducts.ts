import { BufferAttribute, type BufferGeometry } from 'three'
import { laidBeside, laidTracks } from '../line/round-tracks.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { Block } from './city-blocks.ts'
import { cellKey, resample, type Deck, type Flat, type Point, type Ribbon, type Rgb } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
import { railAtOf } from './rail-gauge.ts'
import { SHARED_M } from './rail-mate.ts'

// 全市的高架：轨道桥、高架路的桥墩和地上的影子。走向照资料，桥高、墩距和绿化带是示意。
// 列车附近由 exterior-way.ts 画得更细；这里的桥面比它低一点、窄一点，两样叠在一起时正好被包住。

const STEP_M = 25
/** 高到这里才算桥，再低就是引道的土坡 */
const BRIDGE_FROM_M = 3.2
export const PIER_EVERY_M = 30
/** 两个方向的轨道离得近，合用一排桥墩 */
const PIER_APART_M = 15
const METRO_DECK = { sunkM: 0.72, halfM: 2.7, depthM: 1.35 } as const

/** 没有车走的一股，标高先在多近的地方找 */
const AROUND_M = 100
type Rails = Pick<ShanghaiNetwork, 'routes' | 'tracks'> & { readonly hash?: string | undefined; readonly stationTracks?: ShanghaiNetwork['stationTracks'] }
/** 每股轨道取密、配上轨面高的一份。进场时五处要用，走同一批交路、同一份高低的只算一次。hash 不同就是另一条线：圆顺后的和地图上的原线，不能混 */
const fineLines = new WeakMap<TrackHeights, { readonly routes: Rails['routes']; readonly hash: string | undefined; readonly lines: Map<number, readonly Point[]> }>()
function fineOfAll({ routes, hash }: Pick<Rails, 'routes' | 'hash'>, heights: TrackHeights): Map<number, readonly Point[]> {
  const known = fineLines.get(heights)
  if (known?.routes === routes && known.hash === hash) return known.lines
  const lines = new Map<number, readonly Point[]>()
  fineLines.set(heights, { routes, hash, lines })
  return lines
}
/**
 * 每段地上轨道一条线，y 是轨面高度。几条交路共用的只出一次。
 * lowM 是低到哪里就不算地上了。gaugeOf 给不是 1435 mm 的线的轨距，米。
 * 站站停的走法排在前面，大站车另走的几股、站里没有车走的几股跟在后面：先占桥墩位置的还是原来那些，次序不变。
 */
export function openTracks({ hash, routes, tracks, stationTracks = [] }: Rails, heights: TrackHeights, lowM = -0.6, gaugeOf: (line: string) => number | undefined = () => undefined): Point[][] {
  const seen = new Set<number>(), kept = fineOfAll({ routes, hash }, heights), laid = laidTracks({ hash, tracks }, 'far')
  const lineOf = (index: number, own: string, startOf: () => number, heightAt: (m: number) => number): Point[][] => {
    const track = laid(index)
    if (track.points.length === 0 || seen.has(index)) return []
    seen.add(index)
    const gaugeM = gaugeOf(own), rail = gaugeM !== undefined && { railAtM: railAtOf({ gaugeM }) }
    let line = kept.get(index)
    if (!line) {
      const startM = startOf()
      line = resample(track.points.map(({ x, z }, i) => ({ x, z, m: track.at[i] ?? 0 })), STEP_M, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, m: a.m + (b.m - a.m) * t })).map(({ x, z, m }): Point => ({ x, z, y: heightAt(startM + m) }))
      kept.set(index, line)
    }
    return runs(rail ? line.map((p): Point => ({ ...p, ...rail })) : line, ({ y }) => y > lowM)
  }
  const out = routes.flatMap(({ id, line, tracks: own }) => { const heightAt = heights.along(id); return own.flatMap((index) => lineOf(index, line, () => heights.startOf(id, index), heightAt)) })
  for (const { id, line, through } of routes) if (through) {
    const heightAt = heights.along(id, through.services[0]), lengthOf = (index: number): number => laid(index).at.at(-1) ?? 0
    through.tracks.forEach((index, i) => out.push(...lineOf(index, line, () => through.tracks.slice(0, i).reduce((sum, own) => sum + lengthOf(own), 0), heightAt)))
  }
  // 没有车走的股道不在高度网里，取旁边最近一处的
  const spots = out.flat(), idle = stationTracks.filter(({ structure, usedBy }) => structure !== 'underground' && usedBy.length === 0)
  const heightBy = (p: Flat, among: readonly Point[], withinM: number): number | null => {
    let awayM = withinM, y: number | null = null
    for (const q of among) {
      // 一个方向就比已有的远，不必再开方
      if (Math.abs(p.x - q.x) > awayM || Math.abs(p.z - q.z) > awayM) continue
      const nowM = Math.hypot(p.x - q.x, p.z - q.z)
      if (nowM < awayM) { awayM = nowM; ({ y } = q) }
    }
    return y
  }
  return [...out, ...idle.map(({ points }) => {
    const line = resample(laidBeside({ hash, tracks }, points), STEP_M, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }))
    // 圆顺后点密，先挑出这一股四周的，不必每个点都和全网比；离得比 AROUND_M 远才看全网
    let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
    for (const { x, z } of line) { west = Math.min(west, x - AROUND_M); east = Math.max(east, x + AROUND_M); north = Math.min(north, z - AROUND_M); south = Math.max(south, z + AROUND_M) }
    const by = spots.filter(({ x, z }) => x > west && x < east && z > north && z < south)
    return line.map((p): Point => ({ ...p, y: heightBy(p, by, AROUND_M) ?? heightBy(p, spots, Infinity) ?? 0 }))
  })]
}

/** 离得比 apartM 近的两条轨道共用一座桥，和近处画的那一份同一个数；高差再大就是上下交叉，各走各的 */
const SHARED = { apartM: SHARED_M, stepM: 2.5, cellM: 50 } as const
/** 两个方向共用一座桥时，桥面取低的一条。两条的坡起点略有先后，不拉平的话对向桥面会盖住正在开的轨道 */
export function levelled(lines: readonly (readonly Point[])[]): Point[][] {
  const { apartM, stepM, cellM } = SHARED, cells = new Map<number, { readonly a: Point; readonly b: Point; readonly own: number }[]>()
  const cellOf = (v: number) => Math.floor(v / cellM)
  lines.forEach((line, own) => line.forEach((b, i) => {
    const a = line[i - 1]
    if (!a) return
    for (let x = cellOf(Math.min(a.x, b.x) - apartM); x <= cellOf(Math.max(a.x, b.x) + apartM); x++) for (let z = cellOf(Math.min(a.z, b.z) - apartM); z <= cellOf(Math.max(a.z, b.z) + apartM); z++) {
      const key = cellKey(x, z), list = cells.get(key)
      if (list) list.push({ a, b, own })
      else cells.set(key, [{ a, b, own }])
    }
  }))
  return lines.map((line, own) => line.map((p) => {
    let y = p.y
    for (const { a, b, own: other } of cells.get(cellKey(cellOf(p.x), cellOf(p.z))) ?? []) {
      if (other === own) continue
      const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / square)) : 0, thereY = a.y + (b.y - a.y) * t
      if (Math.abs(thereY - p.y) < stepM && Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t) < apartM) y = Math.min(y, thereY)
    }
    return { ...p, y }
  }))
}

/** 连着合格的点各成一段，单独一个点不算 */
export function runs<T>(line: readonly T[], isIn: (at: T) => boolean): T[][] {
  const out: T[][] = []
  let own: T[] = []
  for (const at of line) {
    if (isIn(at)) { own.push(at); continue }
    if (own.length > 1) out.push(own)
    own = []
  }
  return own.length > 1 ? [...out, own] : out
}
export const bridgeRuns = (lines: readonly (readonly Point[])[]): Point[][] => lines.flatMap((line) => runs(line, ({ y }) => y > BRIDGE_FROM_M))

/** 去掉落在前后两点连线上的点：直的、平的一长段只剩两头 */
export function thinned(line: readonly Point[], toleranceM = 0.03): Point[] {
  const out: Point[] = []
  line.forEach((p, i) => {
    const a = out.at(-1), c = line[i + 1]
    if (a && c) {
      const dx = c.x - a.x, dy = c.y - a.y, dz = c.z - a.z, square = dx * dx + dy * dy + dz * dz, t = square > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / square : 0
      // 隔得太久就留一个，误差不会一点点攒起来
      if (square < 400 ** 2 && Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t, p.z - a.z - dz * t) < toleranceM) return
    }
    out.push(p)
  })
  return out
}

/** 一口气最多跨过这么多点 */
const SKIP_MOST = 160
/** 收点：去掉的每一点离留下的折线都不超过 offM。thinned 只比最后一点，误差放大到几米时弯道会收歪 */
export function simplified(line: readonly Point[], offM: number): Point[] {
  const first = line[0], out = first ? [first] : []
  for (let from = 0; from < line.length - 1;) {
    const a = line[from]
    let to = from + 1
    const isStraight = (end: number): boolean => {
      const c = line[end]
      if (!a || !c) return false
      const dx = c.x - a.x, dy = c.y - a.y, dz = c.z - a.z, square = dx * dx + dy * dy + dz * dz
      for (let i = from + 1; i < end; i++) {
        const p = line[i]
        if (!p) return false
        const t = square > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / square)) : 0
        if (Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t, p.z - a.z - dz * t) > offM) return false
      }
      return true
    }
    while (to + 1 < line.length && to - from < SKIP_MOST && isStraight(to + 1)) to++
    const next = line[to]
    if (next) out.push(next)
    from = to
  }
  return out
}

/**
 * 从高处看的桥面分几档：镜头到了 fromM 高，中线容许偏 offM，折算到 1080 线的画面上都不到三分之一个像素。
 * 拱桥的底一孔一折，低的一档照旧留着；到最高一档连整座桥的宽都不到一个像素。
 */
export const HIGH_DECKS = [{ fromM: 1500, offM: 0.4, isVaultKept: true }, { fromM: 10_000, offM: 2.5, isVaultKept: false }] as const
export const coarse = (decks: readonly Deck[], { offM, isVaultKept }: typeof HIGH_DECKS[number]): Deck[] => decks.map((deck) => {
  const { points, depths } = deck
  if (!depths) return { ...deck, points: simplified(points, offM) }
  if (isVaultKept) return deck
  const depthOf = new Map(points.map((p, i) => [p, depths[i] ?? deck.depthM])), kept = simplified(points, offM)
  return { ...deck, points: kept, depths: kept.map((p) => depthOf.get(p) ?? deck.depthM) }
})

export const metroDecks = (bridges: readonly (readonly Point[])[], color: Rgb): Deck[] =>
  bridges.map((points) => ({ points: points.map((p) => ({ ...p, y: p.y - METRO_DECK.sunkM })), halfM: METRO_DECK.halfM, depthM: METRO_DECK.depthM, color }))

/** 侧面和底面只记下这是轨道桥，不画道床 */
const SIDE_LANE = Array.from({ length: 6 }, () => [9, 1]).flat()
/** 桥面一排八个点，前两个是顶面的左右边，次序见 deckGeometry */
const DECK_ROW = 8
/**
 * 给前 railCount 座轨道桥的顶面记下离中线几米，着色器照着画中间的道床和两边的栏板，不加三角形。
 * 不画钢轨：这一份不分线路，浦江线没有钢轨。
 */
export function withLanes(geometry: BufferGeometry, decks: readonly Deck[], railCount: number): BufferGeometry {
  const lane = new Float32Array((geometry.getAttribute('position').count) * 2)
  let at = 0
  for (const { points, halfM } of decks.slice(0, railCount)) for (let i = 0; i < points.length; i++, at += DECK_ROW) lane.set([-halfM, 1, halfM, 1, ...SIDE_LANE], at * 2)
  return geometry.setAttribute('lane', new BufferAttribute(lane, 2))
}

/** 沿桥每隔一段一个墩。topM 是墩顶比给的高度低多少 */
export function piersAlong(bridges: readonly (readonly Point[])[], { topM, wideM, thickM }: { readonly topM: number; readonly wideM: number; readonly thickM: number }): Block[] {
  const taken = new Map<number, Flat[]>(), out: Block[] = []
  const isTaken = ({ x, z }: Flat) => {
    const i = Math.floor(x / PIER_APART_M), j = Math.floor(z / PIER_APART_M)
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) if (taken.get(cellKey(a, b))?.some((p) => Math.hypot(p.x - x, p.z - z) < PIER_APART_M)) return true
    return false
  }
  for (const line of bridges) {
    let nextM = PIER_EVERY_M / 2, m = 0
    line.forEach((b, k) => {
      const a = line[k - 1]
      if (!a) return
      const lengthM = Math.hypot(b.x - a.x, b.z - a.z), turnRad = Math.atan2(b.z - a.z, b.x - a.x)
      for (; nextM <= m + lengthM; nextM += PIER_EVERY_M) {
        const t = (nextM - m) / lengthM, at = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
        if (isTaken(at)) continue
        const key = cellKey(Math.floor(at.x / PIER_APART_M), Math.floor(at.z / PIER_APART_M))
        taken.set(key, [...(taken.get(key) ?? []), at])
        out.push({ ...at, eastWestM: thickM, northSouthM: wideM, heightM: a.y + (b.y - a.y) * t - topM, baseM: 0, turnRad, kind: 'mapped', tone: 0 })
      }
      m += lengthM
    })
  }
  return out
}

/** 桥下的暗部：正下方一条淡的，顺着阳光偏开一条深的。红色分量是多暗 */
export function bridgeShades(bridges: readonly (readonly Point[])[], halfM: number, sun: { readonly x: number; readonly y: number; readonly z: number }): Ribbon[] {
  return bridges.flatMap((line): Ribbon[] => [
    { points: line.map(({ x, z }) => ({ x, z })), halfM: halfM * 1.7, color: [0.09, 0, 0] },
    { points: line.map(({ x, y, z }) => ({ x: x - sun.x / sun.y * y, z: z - sun.z / sun.y * y })), halfM: halfM * 1.25, color: [0.15, 0, 0] }, // 上下行常常各有一条，叠起来才够深
  ])
}

/** 地面轨道的路基和高架下的绿化带。绿色分量 1 表示桥下；蓝色分量是负的钢轨中心离中线多远，0 是普通的 1435 mm */
export const verges = (lines: readonly (readonly Point[])[]): Ribbon[] =>
  lines.map((line) => ({ points: line.map(({ x, z }) => ({ x, z })), halfM: 9, color: [0, (line[line.length >> 1]?.y ?? 0) > BRIDGE_FROM_M ? 1 : 0, 0 - (line[line.length >> 1]?.railAtM ?? 0)] }))
