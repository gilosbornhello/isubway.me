import type { Shape } from './track-mesh.ts'

// 两根钢轨离轨道中线多远。轨距各线不同，记在 metro-power.json；没有写的就是 1435 mm。
// 道床、轨枕、扣件的断面都照 1435 mm 写，窄的线整体往里收、宽的往外放：钢轨外侧的宽度不变。这是推定，没有逐线的道床图。

/** 标准轨距 1435 加一个轨头宽，取半 */
export const RAIL_AT_M = 0.7525
const HEAD_HALF_M = 0.035
interface Gauged { /** 两根钢轨内侧面之间。不给就是 1.435 */ readonly gaugeM?: number }
export const railAtOf = ({ gaugeM }: Gauged): number => (gaugeM === undefined ? RAIL_AT_M : gaugeM / 2 + HEAD_HALF_M)
/** 每根钢轨比标准轨距往里收多少，宽轨是负的 */
export const drawnInOf = (own: Gauged): number => RAIL_AT_M - railAtOf(own)
/** 中间这么宽是水沟，不跟着收 */
const MIDDLE_M = 0.2
/** 断面往里收 byM。第三个数是给着色器的横坐标，留着原来的：着色器照 1435 mm 补轨枕和垫板，收过以后仍对着钢轨 */
export const drawnIn = (outline: Shape, byM: number): Shape => (byM === 0 ? outline : outline.map(([x, h, across = x]) => [Math.abs(x) < MIDDLE_M ? x : x - Math.sign(x) * byM, h, across] as const))
