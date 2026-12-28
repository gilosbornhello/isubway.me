import type { PierPlan, PierSpot } from '../line/pier-plan.ts'
import type { Flat, RealJunction, RealRoad, RealTrack } from '../line/street-tiles.ts'
import type { Block } from './city-blocks.ts'
import { METRO_HALF_M, type MetroRoom } from './main-rail-metro.ts'

// 轨道桥的示意桥墩给真的街道和国铁让路：墩子不落在车行道里、国铁股道的限界里，也不压路口。只挪墩子，桥面和轨道不动。
// 全网一次算好存成 data/<城市>/piers.json（tools/piers.ts），画的时候照着摆，见 line/pier-plan.ts。
// 先试原处一根；不行就两边各立一根，上面架一道横梁跨过车道；只有一边有地方就偏着立一根；再不行顺着桥挪几米，都不行就空过去，这一跨长一点。

/** 顺着桥最多挪多少，每次挪多少。墩距三十米，再远就碰到下一根了 */
const SLIDES_M: readonly number[] = [0, 3, -3, 6, -6, 9, -9, 12, -12]
/** 柱边离车行道边至少这么远；路口中心周围这么大一圈不立柱 */
const KERB_M = 0.3, JUNCTION_M = 9
/** 两边的柱子：宽，离桥中线最近、最远 */
export const LEG = { wideM: 1.2, fromM: 2, mostM: 24, stepM: 0.5 } as const
export const SLIM_M = 1.4
/** main-rail-metro.ts 里车体连顶上设备算到轨面以上这么高 */
const CAR_M = 4
/** 偏到这么近还在桥面底下，单立一根就够，不必跨过整条路去做门架；再偏一点的，两边都没有地方才用 */
const UNDER_M = 3.5, ONE_SIDE_M = 5, BEAM_M = 1.6, CELL_M = 60

type Walked = Pick<RealRoad, 'class' | 'points' | 'widthM' | 'bridge' | 'tunnel'>
interface Side { readonly a: Flat; readonly b: Flat; readonly halfM: number }
const DRIVEN: ReadonlySet<string> = new Set<RealRoad['class']>(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service'])

/** 国铁股道中线两边这么宽里不立东西：直线建筑限界半宽 2.44 m，公开标准 */
const RAIL_HALF_M = 2.44
export interface Ground { readonly roads: readonly Walked[]; readonly junctions: readonly Pick<RealJunction, 'at'>[]; readonly tracks?: readonly Pick<RealTrack, 'points' | 'bridge' | 'tunnel'>[] }
export interface GroundMap { /** 离最近的车行道边、路口圈边还有多远，负数是在里面。只看 reachM 以内的 */ clearOf(at: Flat, reachM: number): number }
export function createGround({ roads, junctions, tracks = [] }: Ground): GroundMap {
  const sides = new Map<string, Side[]>(), cell = (v: number) => Math.floor(v / CELL_M)
  const add = (own: Side): void => {
    const { a, b, halfM } = own
    for (let i = cell(Math.min(a.x, b.x) - halfM); i <= cell(Math.max(a.x, b.x) + halfM); i++) for (let j = cell(Math.min(a.z, b.z) - halfM); j <= cell(Math.max(a.z, b.z) + halfM); j++) {
      const list = sides.get(`${i},${j}`)
      if (list) list.push(own)
      else sides.set(`${i},${j}`, [own])
    }
  }
  // 桥上和地下的路不占地面
  for (const { class: kind, points, widthM, bridge, tunnel } of roads) if (DRIVEN.has(kind) && !bridge && !tunnel) points.forEach((b, i) => { const a = points[i - 1]; if (a) add({ a, b, halfM: widthM / 2 }) })
  for (const { points, bridge, tunnel } of tracks) if (!bridge && !tunnel) points.forEach((b, i) => { const a = points[i - 1]; if (a) add({ a, b, halfM: RAIL_HALF_M }) })
  for (const { at } of junctions) add({ a: at, b: at, halfM: JUNCTION_M })
  return {
    clearOf({ x, z }, reachM) {
      let best = Infinity
      for (let i = cell(x - reachM); i <= cell(x + reachM); i++) for (let j = cell(z - reachM); j <= cell(z + reachM); j++) for (const { a, b, halfM } of sides.get(`${i},${j}`) ?? []) {
        const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0
        best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t) - halfM)
      }
      return best
    },
  }
}

/** 从桥墩原来的位置顺着桥、横着桥各走多远。横的向右为正 */
export function footOf({ x, z, turnRad }: Pick<Block, 'x' | 'z' | 'turnRad'>, alongM: number, asideM: number): Flat {
  const ux = Math.cos(turnRad), uz = Math.sin(turnRad)
  return { x: x + ux * alongM - uz * asideM, z: z + uz * alongM + ux * asideM }
}
/** 顺着桥 alongM 处，横着从 fromM 到 toM 的一根柱子或者一道横梁，碰不碰底下那条地铁的车。见 underTracks */
export type Blocked = (alongM: number, fromM: number, toM: number, isBeam: boolean) => boolean
/** 桥从另一条地铁上面过：柱子照国铁的限界让，横梁只要不碰车。topM 是墩顶高。
 *  room 只有上海给：横梁离底下的轨面至少 beamM，让开接触网；柱子不立在底下那条线的站台上，也不隔着站台去够对面 */
export function underTracks(metro: MetroRoom, topM: number, at: (alongM: number, asideM: number) => Flat, room?: { readonly beamM: number; isOnPlatform(at: Flat, topM: number): boolean }): Blocked {
  return (alongM, fromM, toM, isBeam) => {
    if (!isBeam) {
      const asideM = (fromM + toM) / 2, steps = Math.ceil(Math.abs(asideM))
      return metro.hits(at(alongM, asideM), RAIL_HALF_M + (toM - fromM) / 2, 0, topM) || (room !== undefined && Array.from({ length: steps + 1 }, (_, i) => (steps ? asideM * i / steps : 0)).some((by) => room.isOnPlatform(at(alongM, by), topM)))
    }
    const count = Math.ceil(toM - fromM)
    return Array.from({ length: count + 1 }, (_, i) => fromM + (toM - fromM) * i / count).some((asideM) => metro.hits(at(alongM, asideM), METRO_HALF_M, topM - BEAM_M - (room ? room.beamM - CAR_M : 0), topM))
  }
}
/** 这一根该立在哪。wideM 是横着桥的宽，at 是顺着桥、横着桥各走多远的地方。null 是都放不下，不画 */
export function findSpot(wideM: number, at: (alongM: number, asideM: number) => Flat, ground: GroundMap, isBlocked: Blocked = () => false): PierSpot | null {
  const isFree = (alongM: number, asideM: number, halfM: number): boolean => ground.clearOf(at(alongM, asideM), halfM + KERB_M) >= halfM + KERB_M && !isBlocked(alongM, asideM - halfM, asideM + halfM, false)
  const isSpanned = (alongM: number, legs: readonly number[]): boolean => !isBlocked(alongM, Math.min(0, ...legs) - LEG.wideM / 2, Math.max(0, ...legs) + LEG.wideM / 2, true)
  for (const alongM of SLIDES_M) {
    // 隔离带窄，放不下原来的宽墩就用窄的
    for (const isSlim of [false, true]) if (isFree(alongM, 0, (isSlim ? SLIM_M : wideM) / 2)) return { alongM, isSlim, legs: [] }
    const reach = (sign: 1 | -1): number | null => { for (let m = LEG.fromM; m <= LEG.mostM; m += LEG.stepM) if (isFree(alongM, sign * m, LEG.wideM / 2)) return sign * m; return null }
    const left = reach(-1), right = reach(1)
    const under = [left, right].filter((m): m is number => m !== null && Math.abs(m) <= UNDER_M).sort((a, b) => Math.abs(a) - Math.abs(b))[0]
    if (under !== undefined && (left === null || right === null || Math.abs(left + right) > 1) && isSpanned(alongM, [under])) return { alongM, isSlim: false, legs: [under] }
    // 只有一边立得下、又紧挨着桥的，偏着立一根，横梁挑到桥中间
    const isPair = left !== null && right !== null, legs = [left, right].filter((m): m is number => m !== null && (isPair || Math.abs(m) <= ONE_SIDE_M))
    if (legs.length && isSpanned(alongM, legs)) return { alongM, isSlim: false, legs }
  }
  return null
}
export function standPier(pier: Block, { alongM, isSlim, legs }: PierSpot): Block[] {
  const [first, second = 0] = legs
  if (first === undefined) return [{ ...pier, ...footOf(pier, alongM, 0), northSouthM: isSlim ? SLIM_M : pier.northSouthM }]
  const leg = (asideM: number): Block => ({ ...pier, ...footOf(pier, alongM, asideM), asideM, eastWestM: Math.min(pier.eastWestM, LEG.wideM), northSouthM: LEG.wideM, heightM: pier.heightM - BEAM_M })
  return [...legs.map(leg), { ...pier, ...footOf(pier, alongM, (first + second) / 2), asideM: (first + second) / 2, northSouthM: Math.abs(second - first) + LEG.wideM, heightM: BEAM_M, baseM: pier.heightM - BEAM_M }]
}
/** 全城那一层照存好的摆，piers 照 piersAlong 给的次序来。根数和算的时候不同就照原样立：套错了会立到别的轨道中间 */
export const standFar = (piers: readonly Block[], plan: PierPlan | null): readonly Block[] => (!plan || (plan.count ?? piers.length) !== piers.length ? piers : piers.flatMap((pier, i) => { const spot = plan.far.get(i); return spot ? standPier(pier, spot) : spot === null ? [] : [pier] }))
/** piers 照 piersAlong 给的来 */
export const piersOffRoads = (piers: readonly Block[], ground: GroundMap): Block[] => piers.flatMap((pier) => { const spot = findSpot(pier.northSouthM, (alongM, asideM) => footOf(pier, alongM, asideM), ground); return spot ? standPier(pier, spot) : [] })
