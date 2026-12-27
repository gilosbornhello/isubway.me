import { unpackDecks, type RoadDeckPoint } from '../line/road-decks.ts'
import type { TrackRise } from '../line/track-rise.ts'
import { resample, type Flat } from './city-geometry.ts'
import { SPLIT_ID } from './street-clear.ts'
import { milesOf, nearestOn, spotOn, type Lift, type Way } from './street-net.ts'
import { turnedAll } from './street-side.ts'

// 贴地的轨道上面抬起来过去的路。路还是原来那几条，只多了一个高度，车和人从平地一直走上去，坡脚不用换一批。

/** 一座桥：由哪几条路连成，桥面中线多高多宽。lanes 是 0，路面由街道那一层画 */
export interface Over { readonly ways: readonly number[]; readonly points: readonly RoadDeckPoint[]; readonly lift: Lift }
/** 路面铺在桥身上面这么多，不和桥身抢 */
const UP_M = 0.07
/** 半幅桥最宽也到不了这么远，更远的不用算 */
const WIDE_M = 30
/** 每隔这么远一点，坡才是弯过去的 */
const STEP_M = 6

const liftOf = (points: readonly RoadDeckPoint[]): Lift => {
  const xs = points.map(({ x }) => x), zs = points.map(({ z }) => z), west = Math.min(...xs) - WIDE_M, east = Math.max(...xs) + WIDE_M, north = Math.min(...zs) - WIDE_M, south = Math.max(...zs) + WIDE_M
  return ({ x, z }) => {
    let best = Infinity, y = 0
    if (x > west && x < east && z > north && z < south) points.forEach((b, i) => {
      const a = points[i - 1] ?? b, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))), awayM = Math.hypot(a.x + dx * t - x, a.z + dz * t - z)
      if (awayM < best) { best = awayM; y = awayM < b.halfM + 1.5 ? a.y + (b.y - a.y) * t : 0 }
    })
    return y + Math.min(y, UP_M)
  }
}
export const oversOf = (rows: TrackRise['overs'] = []): Over[] => unpackDecks({ lines: rows.map(([, line]) => line) }).map((points, i) => ({ ways: rows[i]?.[0] ?? [], points, lift: liftOf(points) }))
/** 路网在翻过来的一面算，桥也跟着翻 */
export const turnedOvers = (overs: readonly Over[]): Over[] => overs.map(({ ways, points: own }) => { const points = turnedAll(own); return { ways, points, lift: liftOf(points) } })

/** 抬起来的几条路带上高度，在坡脚分成平地和坡两截。平地的一截照旧 */
export const raiseWays = (ways: readonly Way[], overs: readonly Over[]): Way[] => ways.flatMap((way) => {
  const over = overs.find((own) => own.ways.includes(way.id))
  if (!over) return [way]
  const line = { points: way.points, at: milesOf(way.points) }, longM = line.at.at(-1) ?? 0, { lift, points } = over
  const cuts = [points[0], points.at(-1)].flatMap((tip) => { const m = tip ? nearestOn(line, tip) : 0; return m > 3 && m < longM - 3 ? [m] : [] }).sort((a, b) => a - b), all = [0, ...cuts, longM], joint = (k: number) => way.id + (5 + k) * SPLIT_ID
  return all.slice(1).map((toM, k): Way => {
    const fromM = all[k] ?? 0, isUp = lift(spotOn(line, (fromM + toM) / 2)) > 0, own = [spotOn(line, fromM), ...way.points.filter((_, i) => { const m = line.at[i] ?? 0; return m > fromM + 0.5 && m < toM - 0.5 }), spotOn(line, toM)].map(({ x, z }) => ({ x, z }))
    // 落了地的一截换个编号，不再算资料里在上面过的路
    return { ...way, id: k || !isUp ? joint(k) : way.id, ends: [k ? joint(k) : way.ends[0], k < cuts.length ? joint(k + 1) : way.ends[1]], ...(isUp ? { lift, gapL: 0, points: resample(own, STEP_M, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) } : { points: own }) }
  })
})
