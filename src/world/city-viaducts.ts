import { BufferAttribute, type BufferGeometry } from 'three'
import { pathPoints } from '../line/shanghai-city.ts'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { Block } from './city-blocks.ts'
import { resample, type Deck, type Flat, type Point, type Ribbon, type Rgb } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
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

type Rails = Pick<ShanghaiNetwork, 'routes' | 'tracks'> & { readonly stationTracks?: ShanghaiNetwork['stationTracks'] }
/**
 * 每段地上轨道一条线，y 是轨面高度。几条交路共用的只出一次。
 * 站站停的走法排在前面，大站车另走的几股、站里没有车走的几股跟在后面：先占桥墩位置的还是原来那些，次序不变。
 */
export function openTracks({ routes, tracks, stationTracks = [] }: Rails, heights: TrackHeights, lowestM = -0.6): Point[][] {
  const seen = new Set<number>(), fineOf = (points: readonly number[]) => resample(pathPoints(points), STEP_M, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }))
  const lineOf = (index: number, startOf: () => number, heightAt: (m: number) => number): Point[][] => {
    const track = tracks[index]
    if (!track || seen.has(index)) return []
    seen.add(index)
    let m = startOf()
    const line = fineOf(track.points).map((p, i, all): Point => { const q = all[i - 1]; if (q) m += Math.hypot(p.x - q.x, p.z - q.z); return { ...p, y: heightAt(m) } })
    return runs(line, ({ y }) => y > lowestM)
  }
  const out = routes.flatMap(({ id, tracks: own }) => { const heightAt = heights.along(id); return own.flatMap((index) => lineOf(index, () => heights.startOf(id, index), heightAt)) })
  for (const { id, through } of routes) if (through) {
    const heightAt = heights.along(id, through.services[0]), lengthOf = (index: number): number => pathPoints(tracks[index]?.points ?? []).reduce((sum, p, i, all) => { const q = all[i - 1]; return q ? sum + Math.hypot(p.x - q.x, p.z - q.z) : 0 }, 0)
    through.tracks.forEach((index, i) => out.push(...lineOf(index, () => through.tracks.slice(0, i).reduce((sum, own) => sum + lengthOf(own), 0), heightAt)))
  }
  // 没有车走的股道不在高度网里，取旁边最近一处的
  const spots = out.flat(), idle = stationTracks.filter(({ structure, usedBy }) => structure !== 'underground' && usedBy.length === 0)
  return [...out, ...idle.map(({ points }) => fineOf(points).map((p): Point => ({ ...p, y: spots.reduce((best, q) => { const awayM = Math.hypot(p.x - q.x, p.z - q.z); return awayM < best.awayM ? { awayM, y: q.y } : best }, { awayM: Infinity, y: 0 }).y })))]
}

/** 离得比 apartM 近的两条轨道共用一座桥，和近处画的那一份同一个数；高差再大就是上下交叉，各走各的 */
const SHARED = { apartM: SHARED_M, stepM: 2.5, cellM: 50 } as const
/** 两个方向共用一座桥时，桥面取低的一条。两条的坡起点略有先后，不拉平的话对向桥面会盖住正在开的轨道 */
export function levelled(lines: readonly (readonly Point[])[]): Point[][] {
  const { apartM, stepM, cellM } = SHARED, cells = new Map<string, { readonly a: Point; readonly b: Point; readonly own: number }[]>()
  const cellOf = (v: number) => Math.floor(v / cellM)
  lines.forEach((line, own) => line.forEach((b, i) => {
    const a = line[i - 1]
    if (!a) return
    for (let x = cellOf(Math.min(a.x, b.x) - apartM); x <= cellOf(Math.max(a.x, b.x) + apartM); x++) for (let z = cellOf(Math.min(a.z, b.z) - apartM); z <= cellOf(Math.max(a.z, b.z) + apartM); z++) {
      const key = `${x},${z}`, list = cells.get(key)
      if (list) list.push({ a, b, own })
      else cells.set(key, [{ a, b, own }])
    }
  }))
  return lines.map((line, own) => line.map((p) => {
    let y = p.y
    for (const { a, b, own: other } of cells.get(`${cellOf(p.x)},${cellOf(p.z)}`) ?? []) {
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

export const metroDecks = (bridges: readonly (readonly Point[])[], color: Rgb): Deck[] =>
  bridges.map((points) => ({ points: points.map((p) => ({ ...p, y: p.y - METRO_DECK.sunkM })), halfM: METRO_DECK.halfM, depthM: METRO_DECK.depthM, color }))

/** 桥面一排八个点，前两个是顶面的左右边，次序见 deckGeometry */
const DECK_ROW = 8
/**
 * 给前 railCount 座轨道桥的顶面记下离中线几米，着色器照着画中间的道床和两边的栏板，不加三角形。
 * 不画钢轨：这一份不分线路，浦江线没有钢轨。
 */
export function withLanes(geometry: BufferGeometry, decks: readonly Deck[], railCount: number): BufferGeometry {
  const lane = new Float32Array((geometry.getAttribute('position').count) * 2)
  let at = 0
  for (const { points, halfM } of decks.slice(0, railCount)) for (let i = 0; i < points.length; i++, at += DECK_ROW) lane.set([-halfM, 1, halfM, 1], at * 2)
  return geometry.setAttribute('lane', new BufferAttribute(lane, 2))
}

/** 沿桥每隔一段一个墩。topM 是墩顶比给的高度低多少 */
export function piersAlong(bridges: readonly (readonly Point[])[], { topM, wideM, thickM }: { readonly topM: number; readonly wideM: number; readonly thickM: number }): Block[] {
  const taken = new Map<string, Flat[]>(), out: Block[] = []
  const isTaken = ({ x, z }: Flat) => {
    const i = Math.floor(x / PIER_APART_M), j = Math.floor(z / PIER_APART_M)
    return [-1, 0, 1].some((a) => [-1, 0, 1].some((b) => (taken.get(`${i + a},${j + b}`) ?? []).some((p) => Math.hypot(p.x - x, p.z - z) < PIER_APART_M)))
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
        const key = `${Math.floor(at.x / PIER_APART_M)},${Math.floor(at.z / PIER_APART_M)}`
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

/** 地面轨道的路基和高架下的绿化带。绿色分量 1 表示桥下 */
export const verges = (lines: readonly (readonly Point[])[]): Ribbon[] =>
  lines.map((line) => ({ points: line.map(({ x, z }) => ({ x, z })), halfM: 9, color: [0, (line[line.length >> 1]?.y ?? 0) > BRIDGE_FROM_M ? 1 : 0, 0] }))
