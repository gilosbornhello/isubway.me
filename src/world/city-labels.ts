import { Vector3, type PerspectiveCamera } from 'three'
import type { ScreenBox } from './city-frame.ts'

// 画面上该标哪些字：投到屏幕，要紧的先占位，压住别人的不标，也尽量不盖住线路。只算位置，字由界面画。

export interface Spot { readonly x: number; readonly y: number; readonly z: number }
export interface LabelSpot extends Spot {
  readonly id: string; readonly text: string
  /** 越大越要紧。小于 0 不标 */
  readonly weight: number
  /** 给样式用：当前站、地标、线路…… */
  readonly kind?: string
}
export interface PlacedLabel { readonly id: string; readonly text: string; readonly kind: string; /** 标签中心，CSS 像素 */ readonly x: number; readonly y: number; readonly widthPx: number; readonly heightPx: number }

const LINE_PX = 24
const EDGE_PX = 6
/** 离按钮和读数至少这么远，字宽是估的，要留一点 */
const CLEAR_PX = 4
/** 标签浮在地点上方多高 */
const LIFT_PX = 20
/** 放在旁边时离地点多远 */
const ASIDE_PX = 10
/** 盖住这么多处线路以内还能接受 */
const MOST_COVERED = 2
/** 重到这个份上，盖住线路也要标：自己的列车和这一趟的站 */
const MUST = 800
/** 中文约一字宽，西文和数字半字宽 */
const widthOf = (text: string) => [...text].reduce((sum, letter) => sum + (letter.charCodeAt(0) > 255 ? 14 : 8), 18)

/** camera 的世界矩阵须是最新的。spots 和 lines 与镜头同一坐标；给了 lines 就换着方向躲开它们。blocked 是界面占住的地方，一点不碰 */
export function chooseLabels(spots: readonly LabelSpot[], camera: PerspectiveCamera, width: number, height: number, most: number, lines: readonly Spot[] = [], blocked: readonly ScreenBox[] = []): PlacedLabel[] {
  const at = new Vector3(), out: PlacedLabel[] = []
  const onScreen = ({ x, y, z }: Spot) => {
    at.set(x, y, z).project(camera)
    return at.z < -1 || at.z > 1 ? null : { x: (at.x + 1) / 2 * width, y: (1 - at.y) / 2 * height }
  }
  const dots = lines.flatMap((spot) => onScreen(spot) ?? [])
  const coveredBy = ({ x, y, widthPx }: PlacedLabel) => dots.reduce((sum, p) => sum + (Math.abs(p.x - x) < widthPx / 2 && Math.abs(p.y - y) < LINE_PX / 2 ? 1 : 0), 0)
  const fits = (label: PlacedLabel) => label.x - label.widthPx / 2 >= EDGE_PX && label.x + label.widthPx / 2 <= width - EDGE_PX && label.y - LINE_PX / 2 >= EDGE_PX && label.y + LINE_PX / 2 <= height - EDGE_PX
    && out.every((other) => Math.abs(other.x - label.x) >= (other.widthPx + label.widthPx) / 2 || Math.abs(other.y - label.y) >= LINE_PX)
    && !blocked.some((box) => label.x - label.widthPx / 2 < box.right + CLEAR_PX && label.x + label.widthPx / 2 > box.left - CLEAR_PX && label.y - LINE_PX / 2 < box.bottom + CLEAR_PX && label.y + LINE_PX / 2 > box.top - CLEAR_PX)
  for (const spot of spots.filter(({ weight }) => weight >= 0).sort((a, b) => b.weight - a.weight)) {
    if (out.length >= most) break
    const p = onScreen(spot)
    if (!p) continue
    const { id, text, kind = 'station' } = spot, widthPx = widthOf(text), side = widthPx / 2 + ASIDE_PX
    // 先试正上方，再试左右、下方和四个斜角
    const places = dots.length === 0 ? [[0, -LIFT_PX]] : [[0, -LIFT_PX], [side, 0], [-side, 0], [0, LIFT_PX], [side, -LIFT_PX], [-side, -LIFT_PX], [side, LIFT_PX], [-side, LIFT_PX]]
    let best: PlacedLabel | null = null, least = spot.weight >= MUST ? Infinity : MOST_COVERED + 1
    for (const [dx = 0, dy = 0] of places) {
      const label: PlacedLabel = { id, text, kind, x: p.x + dx, y: p.y + dy, widthPx, heightPx: LINE_PX }
      if (!fits(label)) continue
      const covered = coveredBy(label)
      if (covered < least) { least = covered; best = label }
      if (covered === 0) break
    }
    if (best) out.push(best)
  }
  return out
}
