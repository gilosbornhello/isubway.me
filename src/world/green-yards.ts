import type { Block, Cell } from './city-blocks.ts'
import { chance } from './city-districts.ts'
import { resample, type Flat, type Point } from './city-geometry.ts'
import { YARD } from './green-ground.ts'
import type { Placement } from './green-layer.ts'
import { DYE } from './green-species.ts'

// 示意街区里院子怎么布置，江边的栏杆，高架下面种什么。和 green-ground.ts 画的地面对得上；都是示意，不代表真实的小区。

/** 能不能放：不压楼、不碰树、不上街。reachM 是占地半径 */
export type IsFree = (x: number, z: number, reachM: number) => boolean
type Kind = Placement['kind']
const BRIGHT = [DYE.pink, DYE.yellow, DYE.violet, DYE.photinia] as const
const SEGMENT_M = 6

/** 一格地块里的全部小件 */
export function yardOf({ key, parcel, blocks }: Cell, isFree: IsFree): Placement[] {
  if (!parcel) return []
  const { x, z, turnRad, eastWestM: wideM, northSouthM: deepM, use } = parcel, c = Math.cos(turnRad), s = Math.sin(turnRad), out: Placement[] = [], pick = (i: number, use2: number) => chance(key, i, use2)
  const at = (u: number, v: number): Flat => ({ x: x + u * c - v * s, z: z + u * s + v * c })
  const put = (kind: Kind, u: number, v: number, turn: number, reachM: number, more: Partial<Placement> = {}): boolean => {
    const p = at(u, v)
    if (blocks.some((b) => isOver(b, p, reachM)) || !isFree(p.x, p.z, reachM)) return false
    out.push({ kind, ...p, turnRad: turnRad + turn, tone: pick(out.length, 110), ...more })
    return true
  }
  /** 沿地块四边、离边 insetM 处走一圈；大门留口 */
  const around = (insetM: number, stepM: number, gapM: number, use2: (u: number, v: number, turn: number, i: number) => void): void => {
    const w = wideM - insetM * 2, d = deepM - insetM * 2, nu = Math.floor(w / stepM), nv = Math.floor(d / stepM)
    for (const side of [-1, 1]) {
      for (let i = 0; i < nu; i++) { const u = ((i + 0.5) / nu - 0.5) * w; if (side < 0 || Math.abs(u) > gapM + stepM / 2) use2(u, side * d / 2, 0, i + (side > 0 ? 100 : 0)) }
      for (let i = 0; i < nv; i++) use2(side * w / 2, ((i + 0.5) / nv - 0.5) * d, Math.PI / 2, i + (side > 0 ? 300 : 200))
    }
  }
  const spot = (kind: Kind, reachM: number, seed: number, more: Partial<Placement> = {}): void => { for (let i = 0; i < 10; i++) if (put(kind, (pick(seed * 16 + i, 111) - 0.5) * (wideM - 34), (pick(seed * 16 + i, 112) - 0.5) * (deepM - 34), pick(seed, 113) < 0.5 ? 0 : Math.PI / 2, reachM, more)) return }
  const bright = (seed: number): Partial<Placement> => ({ dye: BRIGHT[Math.floor(pick(seed, 114) * 4)] ?? DYE.pink })
  const isHome = use === 'slab' || use === 'tower'

  if (isHome || use === 'shed') {
    const wall: Kind = use === 'shed' || pick(0, 115) < 0.5 ? 'wall' : 'fence', w = wideM - YARD.wallM * 2, d = deepM - YARD.wallM * 2
    around(YARD.wallM, SEGMENT_M, YARD.gateHalfM + 1, (u, v, turn) => { put(wall, u, v, turn, 0.3, { scale: [(turn ? d / Math.floor(d / SEGMENT_M) : w / Math.floor(w / SEGMENT_M)) / SEGMENT_M, 1, 1] }) })
    put('gate', 0, deepM / 2 - YARD.wallM, 0, 0.4)
  }
  if (isHome) {
    around(YARD.hedgeM, 3, YARD.gateHalfM + 4.5, (u, v, turn, i) => { if (pick(i, 116) > 0.12) put('hedge', u, v, turn, 0.4, pick(Math.floor(i / 5), 117) < 0.2 ? { dye: DYE.photinia } : {}) })
    put('bed', 0, 0, 0, 2.2, bright(1))
    for (const [i, [kind, reachM]] of ([['bins', 3.2], ['gym', 3.8], ['slide', 3.4], ['pavilion', 3], ['pergola', 4.4], ['bikes', 4.8], ['bikes', 4.8], ['rock', 1.4], ['bench', 1], ['bench', 1], ['bench', 1], ['bed', 2.2]] as const).entries()) spot(kind, reachM, i + 2, kind === 'bed' ? bright(i) : {})
    for (let i = 0; i < 26; i++) spot(i % 3 ? 'ball' : 'lamp', 0.8, i + 20, pick(i, 118) < 0.3 ? { dye: DYE.photinia } : {})
  }
  for (const [i, b] of blocks.entries()) dress(b, i)
  /** 楼脚下的绿篱和南边的晾衣架 */
  function dress(b: Block, i: number): void {
    if (b.baseM > 0 || (b.kind !== 'slab' && b.kind !== 'tower' && b.kind !== 'lane' && b.kind !== 'house' && b.kind !== 'office')) return
    const dx = b.x - x, dz = b.z - z, u0 = dx * c + dz * s, v0 = dz * c - dx * s, n = Math.floor(b.eastWestM / 3.2)
    if (b.kind !== 'lane') for (const side of [-1, 1]) for (let k = 0; k < n; k++) if (k % 5 !== 2) put(pick(i * 64 + k, 119) < 0.12 ? 'ball' : 'hedge', u0 + ((k + 0.5) / n - 0.5) * b.eastWestM, v0 + side * (b.northSouthM / 2 + 1.5), 0, 0.4)
    if (b.kind === 'slab' || b.kind === 'lane' || b.kind === 'house') for (const t of [-0.28, 0.24]) if (pick(i * 8 + (t > 0 ? 1 : 0), 120) < 0.6) put('washing', u0 + t * b.eastWestM, v0 + b.northSouthM / 2 + (b.kind === 'lane' ? 1.6 : 4), 0, 1)
  }
  if (use === 'green') {
    put('pavilion', 0, 0, 0, 3)
    for (const [i, kind] of (['pergola', 'bed', 'bed', 'rock', 'rock', 'gym', 'bed'] as const).entries()) spot(kind, kind === 'pergola' ? 4.4 : 2.6, i + 2, kind === 'bed' ? bright(i) : {})
    for (let i = 0; i < 60; i++) spot(i % 4 === 0 ? 'bench' : i % 4 === 1 ? 'lamp' : 'ball', 1, i + 20, pick(i, 118) < 0.35 ? { dye: DYE.photinia } : {})
  }
  if (use === 'office') for (let i = 0; i < 16; i++) spot(i % 3 === 0 ? 'bed' : i % 3 === 1 ? 'bench' : 'ball', i % 3 === 0 ? 2.4 : 1, i + 2, bright(i))
  if (use === 'shed') for (let i = 0; i < 9; i++) spot(i < 6 ? 'stack' : 'ball', 3, i + 2)
  if (use === 'village') { around(1.2, SEGMENT_M, 3, (u, v, turn, i) => { if (pick(i, 121) < 0.4) put('vines', u, v, turn, 0.8) }); for (let i = 0; i < 14; i++) spot(i % 2 ? 'vines' : 'ball', 1.2, i + 2) }
  return out
}
const isOver = (b: Block, p: Flat, marginM: number): boolean => { const c = Math.cos(b.turnRad), s = Math.sin(b.turnRad), dx = p.x - b.x, dz = p.z - b.z; return Math.abs(dx * c + dz * s) < b.eastWestM / 2 + marginM && Math.abs(dz * c - dx * s) < b.northSouthM / 2 + marginM }

/** 沿线摆的东西：江边栏杆、桥下的八角金盘和桥墩上的爬山虎。先按格子存好，走近了再取 */
export interface Trails { near(x: number, z: number, reachM: number, isFree: IsFree): Placement[] }
const CELL_M = 200, RAIL_M = 4, UNDER_M = 1.9
interface Segment { readonly a: Flat; readonly b: Flat; readonly halfM: number; readonly kind: 'river' | 'under' }
export function createTrails({ rivers, bridges, piers }: { readonly rivers: readonly { readonly points: readonly Flat[]; readonly halfM: number }[]; readonly bridges: readonly (readonly Point[])[]; readonly piers: readonly Block[] }): Trails {
  const cells = new Map<string, Segment[]>(), posts = new Map<string, Block[]>()
  const keep = <T>(map: Map<string, T[]>, { x, z }: Flat, item: T): void => { const key = `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`, list = map.get(key); if (list) list.push(item); else map.set(key, [item]) }
  const cut = (points: readonly Flat[]) => resample(points, 80, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }))
  const store = (points: readonly Flat[], halfM: number, kind: Segment['kind']): void => cut(points).forEach((b, i, all) => { const a = all[i - 1]; if (a) keep(cells, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, { a, b, halfM, kind }) })
  for (const { points, halfM } of rivers) store(points, halfM, 'river')
  for (const line of bridges) store(line, 0, 'under')
  for (const pier of piers) keep(posts, pier, pier)
  const around = <T>(map: Map<string, T[]>, x: number, z: number, reachM: number): T[] => {
    const out: T[] = []
    for (let i = Math.floor((x - reachM) / CELL_M); i <= Math.floor((x + reachM) / CELL_M); i++) for (let j = Math.floor((z - reachM) / CELL_M); j <= Math.floor((z + reachM) / CELL_M); j++) out.push(...map.get(`${i},${j}`) ?? [])
    return out
  }
  return {
    near(x, z, reachM, isFree) {
      const out: Placement[] = [], isIn = (p: Flat, m: number) => Math.hypot(p.x - x, p.z - z) < m
      for (const { a, b, halfM, kind } of around(cells, x, z, reachM + halfMostM(rivers) + 80)) {
        const long = Math.hypot(b.x - a.x, b.z - a.z), stepM = kind === 'river' ? RAIL_M : UNDER_M, count = Math.max(1, Math.round(long / stepM)), ux = (b.x - a.x) / (long || 1), uz = (b.z - a.z) / (long || 1), turnRad = Math.atan2(uz, ux)
        for (let k = 0; k < count; k++) for (const side of [-1, 1]) {
          const m = (k + 0.5) / count * long, key = [Math.floor(a.x * 2) + k * 7, Math.floor(a.z * 2) + side] as const, offM = kind === 'river' ? halfM + 0.9 : 2.35 + 2.7 * chance(...key, 122), p = { x: a.x + ux * m - uz * offM * side, z: a.z + uz * m + ux * offM * side }
          if (kind === 'river') { if (isIn(p, reachM) && isFree(p.x, p.z, 0)) out.push({ kind: 'rail', ...p, turnRad, tone: 0.5, scale: [long / count / RAIL_M, 1, 1] }) }
          else if (isIn(p, 85) && chance(...key, 123) < 0.8 && isFree(p.x, p.z, 0.4)) { const big = 0.55 + 0.6 * chance(...key, 124); out.push({ kind: chance(...key, 125) < 0.88 ? 'fatsia' : 'ball', ...p, turnRad: chance(...key, 126) * 6, tone: chance(...key, 127), scale: [big, big * 0.85, big] }) }
        }
      }
      for (const pier of around(posts, x, z, reachM)) if (isIn(pier, 170) && pier.heightM > 3 && chance(Math.floor(pier.x), Math.floor(pier.z), 128) < 0.6 && isFree(pier.x, pier.z, -1)) {
        // 爬到七成高，顶上留出混凝土
        out.push({ kind: 'ivy', x: pier.x, z: pier.z, turnRad: pier.turnRad, tone: chance(Math.floor(pier.x), 3, 129), scale: [pier.eastWestM, pier.heightM * (0.45 + 0.35 * chance(Math.floor(pier.z), 4, 130)), pier.northSouthM] })
      }
      return out
    },
  }
}
const halfMostM = (rivers: readonly { readonly halfM: number }[]): number => Math.max(0, ...rivers.map(({ halfM }) => halfM))
