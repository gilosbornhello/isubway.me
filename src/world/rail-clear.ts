import { CENTRE_HEIGHT_M, INNER_RADIUS_M } from './lights.ts'

// 一条线头顶要留多高：接触线离轨面、一股一洞的圆洞多大、方箱和站厅在轨道上方的顶。
// 地铁各线用同一套示意尺寸。市域机场线的受电弓落下时就有 4.64 m，照地铁的高度画弓子比线还高，所以另给一套，见 data/shanghai/research/airport-line.json 的 power.contactWireM。

export interface Clear {
  /** 接触线离轨面，洞里和露天 */
  readonly wireUnderM: number; readonly wireOpenM: number
  /** 方箱和站厅，轨道正上方的顶离轨面 */
  readonly roofM: number
  /** 一股一洞的圆洞：内半径，洞心离轨面 */
  readonly radiusM: number; readonly centreM: number
  /** 洞底填平到哪里。小洞的底正好让道床盖住，不用填 */
  readonly floorM?: number
}
export const USUAL: Clear = { wireUnderM: 4.05, wireOpenM: 4.6, roofM: CENTRE_HEIGHT_M + INNER_RADIUS_M, radiusM: INNER_RADIUS_M, centreM: CENTRE_HEIGHT_M }
/** 吊架、铝排和绝缘要这么高 */
const HANG_M = 0.7
/** 接触线高 wireM、圆洞内半径 radiusM 的一套。洞心离轨面取半径的一半，下面填平：没有断面资料，推定 */
export const tallClear = (wireM: number, radiusM: number): Clear => ({ wireUnderM: wireM, wireOpenM: wireM, roofM: wireM + HANG_M, radiusM, centreM: radiusM / 2, floorM: -0.5 })
export const clearOf = ({ clear }: { readonly clear?: Clear }): Clear => clear ?? USUAL
/** 圆洞的壁在离轨面 h 处离中线多远 */
export const tubeReach = ({ radiusM, centreM }: Clear, h: number): number => Math.sqrt(Math.max(0, radiusM ** 2 - (h - centreM) ** 2))
