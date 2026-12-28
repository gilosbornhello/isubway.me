import type { Block } from '../../src/world/city-blocks.ts'
import type { Deck, Flat, Point } from '../../src/world/city-geometry.ts'
import { mainRailAround, PART, type Box, type MainRailPlan } from '../../src/world/main-rail.ts'

// 车要占的地方有没有东西：把画出来的面拿车体的六个面去切，切完还有剩就是碰着了。停车位和全程两处用例共用。

/** 每 STEP_M 量一片；比地面低 TUNNEL_M，车就在隧道里了 */
export const STEP_M = 2, TUNNEL_M = -3
/** 车体：半宽、轨面以上从多高到多高 */
export interface Body { readonly halfM: number; readonly lowM: number; readonly highM: number }
type Corner = readonly [number, number, number]
export interface Face { readonly corners: readonly Corner[]; readonly what: string }
export interface Frame extends Point { readonly heading: number }

/** 一片面有没有伸进这一片车体：拿车体的六个面依次去切，切完还有剩就是碰着了 */
export function isHit(frame: Frame, { corners }: Face, { halfM, lowM, highM }: Body): boolean {
  const cos = Math.cos(frame.heading), sin = Math.sin(frame.heading)
  let left = corners.map(([x, y, z]): Corner => { const dx = x - frame.x, dz = z - frame.z; return [dx * cos + dz * sin, y - frame.y, dx * sin - dz * cos] })
  for (const [axis, sign, most] of [[0, 1, halfM], [0, -1, halfM], [1, 1, highM], [1, -1, -lowM], [2, 1, STEP_M / 2], [2, -1, STEP_M / 2]] as const) {
    left = left.flatMap((b, i): Corner[] => {
      const a = left.at(i - 1) ?? b, da = most - sign * a[axis], db = most - sign * b[axis], t = da / (da - db)
      const cut: Corner[] = da < 0 !== db < 0 ? [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]] : []
      return db >= 0 ? [...cut, b] : cut
    })
    if (!left.length) return false
  }
  return true
}
/** 方块的六个面。across 是横着的半宽方向 */
function boxFaces({ x, z }: Flat, lowM: number, highM: number, wide: number, long: number, turnRad: number, what: string): Face[] {
  const cos = Math.cos(turnRad), sin = Math.sin(turnRad), at = (a: number, b: number, y: number): Corner => [x + (cos * a * wide + sin * b * long) / 2, y, z + (sin * a * wide - cos * b * long) / 2], ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const
  return [...ring.map(([a, b], i): Face => { const [c, d] = ring[(i + 1) % 4] ?? [a, b]; return { what, corners: [at(a, b, lowM), at(c, d, lowM), at(c, d, highM), at(a, b, highM)] } }), ...[lowM, highM].map((y): Face => ({ what, corners: ring.map(([a, b]) => at(a, b, y)) }))]
}
export const deckFaces = ({ points, halfM, depthM, depths }: Deck): Face[] => points.flatMap((b, i): Face[] => {
  const a = points[i - 1]
  if (!a) return []
  const longM = Math.hypot(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / longM * halfM, nz = (b.x - a.x) / longM * halfM, lowA = a.y - (depths?.[i - 1] ?? depthM), lowB = b.y - (depths?.[i] ?? depthM), at = (side: number, p: Point, y: number): Corner => [p.x + nx * side, y, p.z + nz * side]
  return [[at(-1, a, a.y), at(1, a, a.y), at(1, b, b.y), at(-1, b, b.y)], [at(-1, a, lowA), at(1, a, lowA), at(1, b, lowB), at(-1, b, lowB)], ...[-1, 1].map((side) => [at(side, a, lowA), at(side, a, a.y), at(side, b, b.y), at(side, b, lowB)])].map((corners) => ({ corners, what: '地铁的桥面' }))
})
export const pierFaces = ({ x, z, baseM, heightM, eastWestM, northSouthM, turnRad }: Block): Face[] => boxFaces({ x, z }, baseM, baseM + heightM, eastWestM, northSouthM, turnRad, '地铁的桥墩')
export const railFaces = (plan: MainRailPlan, focus: Flat): Face[] => {
  const { quads, boxes } = mainRailAround(plan, focus), nameOf = (part: number) => (part === PART.concrete ? '桥身' : part === PART.wall ? '挡墙' : part === PART.bank ? '路堤' : part === PART.roof ? '雨棚' : part === PART.tile || part === PART.edge ? '站台' : '股道')
  return [...quads.filter(({ part }) => part !== PART.wire).map(({ corners, part }): Face => ({ corners: corners.map(({ x, y, z }): Corner => [x, y, z]), what: `国铁私铁的${nameOf(part)}` })), ...boxes.flatMap(({ x, y, z, wide, high, long, heading }: Box) => boxFaces({ x, z }, y, y + high, wide, long, heading, '国铁私铁的柱子'))]
}

const CELL_M = 50, cellOf = (v: number): number => Math.floor(v / CELL_M)
export function gridOf(faces: readonly Face[]): (at: Flat) => readonly Face[] {
  const cells = new Map<string, Face[]>()
  for (const face of faces) {
    const xs = face.corners.map(([x]) => x), zs = face.corners.map(([, , z]) => z)
    for (let i = cellOf(Math.min(...xs) - 4); i <= cellOf(Math.max(...xs) + 4); i++) for (let j = cellOf(Math.min(...zs) - 4); j <= cellOf(Math.max(...zs) + 4); j++) { const own = cells.get(`${i},${j}`); if (own) own.push(face); else cells.set(`${i},${j}`, [face]) }
  }
  return ({ x, z }) => cells.get(`${cellOf(x)},${cellOf(z)}`) ?? []
}
