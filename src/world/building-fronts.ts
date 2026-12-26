import type { RealRoad, RoadClass } from '../line/street-tiles.ts'
import { dice, type FacesStreet, type FrontWall } from './building-body.ts'
import { HERE } from './city-style.ts'
import type { Flat } from './city-geometry.ts'

// 有资料的楼哪面墙底下开店。资料里没有铺面，按规则推：墙朝着一条够近、大致平行的街，这一段街又算有铺面的。全是示意。

/** 各类街有几成的街段开着铺面，推定。没列的不开 */
const SHARES: Partial<Readonly<Record<RoadClass, number>>> = { pedestrian: 0.85, tertiary: 0.62, residential: 0.5, secondary: 0.55, primary: 0.45 }
/** 墙离车行道边多远之内才算沿街：太近的台阶会伸到路上，太远的中间隔着绿地。推定 */
const NEAR_M = 2.2, FAR_M = 15
/** 这么长一段街要开都开，要不开都不开。推定 */
const STRETCH_M = 70
const CELL_M = 40
/** 单行路画出来两边各多一条沟边，路缘往外这么多，见 street-net.ts */
const GUTTER_M = 0.35

interface Piece { readonly a: Flat; readonly b: Flat; readonly halfM: number; readonly gutterM: number; readonly share: number }

/** 只用同一格里的路：邻格读没读好不一定，同一栋楼不能一会儿有店一会儿没有 */
export function frontsOf(roads: readonly RealRoad[]): FacesStreet {
  const cells = new Map<string, Piece[]>()
  for (const { points, class: kind, widthM, oneway, bridge, tunnel } of roads) {
    // 不开店的路也记下来：铺面的台阶不能伸到它上面
    const share = (HERE?.shops.shares ?? SHARES)[kind] ?? 0
    if (bridge || tunnel || (share === 0 && (kind === 'footway' || kind === 'cycleway'))) continue
    points.forEach((b, i) => {
      const a = points[i - 1]
      if (!a) return
      const piece: Piece = { a, b, halfM: widthM / 2, gutterM: oneway ? GUTTER_M : 0, share }, reachM = piece.halfM + FAR_M
      for (let i = Math.floor((Math.min(a.x, b.x) - reachM) / CELL_M); i <= Math.floor((Math.max(a.x, b.x) + reachM) / CELL_M); i++) for (let j = Math.floor((Math.min(a.z, b.z) - reachM) / CELL_M); j <= Math.floor((Math.max(a.z, b.z) + reachM) / CELL_M); j++) {
        const key = `${i},${j}`, own = cells.get(key)
        if (own) own.push(piece)
        else cells.set(key, [piece])
      }
    })
  }
  const nearTo = (x: number, z: number) => (cells.get(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`) ?? []).map(({ a: from, b: to, halfM, gutterM, share }) => {
    const dx = to.x - from.x, dz = to.z - from.z, long2 = dx * dx + dz * dz, t = long2 > 0 ? Math.max(0, Math.min(1, ((x - from.x) * dx + (z - from.z) * dz) / long2)) : 0
    const toX = from.x + dx * t - x, toZ = from.z + dz * t - z, awayM = Math.hypot(toX, toZ)
    return { toX, toZ, awayM, gapM: awayM - halfM, gutterM, share }
  })
  const faces = ({ a, b, outX, outZ }: FrontWall, isAny = false): boolean => {
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, luck = dice(Math.floor(x / STRETCH_M), Math.floor(z / STRETCH_M), 61)
    let isFront = false
    for (const { toX, toZ, awayM, gapM, share } of nearTo(x, z)) {
      if (gapM <= NEAR_M && !isAny) return false
      if ((isAny ? share > 0 : luck < share) && gapM < FAR_M && toX * outX + toZ * outZ > awayM * 0.86) isFront = true
    }
    return isFront
  }
  // 斜着的墙两头离路不一样远，都量
  return Object.assign(faces, { gapM: ({ a, b }: FrontWall): number => Math.min(...[a, b, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }].flatMap(({ x, z }) => nearTo(x, z).map(({ gapM, gutterM }) => gapM - gutterM))) })
}
