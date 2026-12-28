import type { LampSpot } from './exterior-fronts.ts'
import type { ExteriorPath } from './exterior-path.ts'
import type { Range } from './frame.ts'
import type { RailView } from './rail-view.ts'
import type { Car, VehicleShape } from './station.ts'
import type { Pen } from './track-mesh.ts'

// 不走钢轨的线怎么画。磁浮的导轨梁和车体在自己的脚本里（maglev-kit.ts），选了那条线才下载；
// 这里只留一个空位，免得别的线也背着它。

/** 导轨梁和车体的尺寸，m。横向从中线量，高度从梁顶面量。全部来自资料，见 line/added-lines.ts */
export interface BeamSize {
  readonly topHalfM: number
  /** 梁顶到翼缘底、到梁底 */
  readonly flangeM: number; readonly depthM: number
  readonly webHalfM: number
  /** 每跨多长，也就是隔多远一根支柱 */
  readonly spanM: number
  /** 车体两边包到梁顶以下多深，内侧离梁边多远 */
  readonly wrapM: number; readonly clearM: number
}
export interface BeamPart {
  readonly part: Range
  readonly view: RailView | undefined
  footAt(m: number): number
  /** 对向的梁离本线多远。共用一排支柱时才给 */
  readonly mateAt?: (m: number) => number
  /** 不立支柱的地方：旁边那根梁的支柱已经托着 */
  hasPier?(m: number): boolean
}
export interface OtherPens { readonly body: Pen; readonly front: Pen; readonly rear: Pen; leaf(side: -1 | 1, by: -1 | 1): Pen }
export interface RailKit {
  drawBeam(pen: Pen, path: ExteriorPath, own: BeamPart): void
  drawCar(pen: Pen, car: Car, vehicle: VehicleShape): void
  drawDetails(pen: Pen, car: Car, vehicle: VehicleShape): void
  /** 路上别的车：车身、两头和门扇合在一份形体里，pen 按部分分开 */
  drawOther(pens: OtherPens, car: Car, vehicle: VehicleShape): void
  /** 车头灯在哪里，outM 从车体端面往外量 */
  lampOf(vehicle: VehicleShape): LampSpot
}

let kit: RailKit | null = null
export const useRailKit = (own: RailKit): void => { kit = own }
/** 还没下载好就开画，是接线接错了，当场报出来，不拿钢轨顶上 */
export function railKit(): RailKit {
  if (!kit) throw new Error('磁浮的画法还没有载入')
  return kit
}
