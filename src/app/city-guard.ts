import { fitWhole, type ScreenBox } from '../world/city-frame.ts'
import type { Flat } from '../world/city-geometry.ts'
import type { ZoomScene } from '../world/zoom.ts'

// 量出界面在三维画面上占了哪里，标签躲开它们，看全城时按剩下的地方取景。

/** 不必每帧量：按钮只在换状态、改窗口时才动 */
const MEASURE_MS = 200
/** 取景按这么大的格子算，读数多一位数字不至于让镜头跟着挪 */
const GRID_PX = 16
/** 拉到这么远才需要取景 */
const FIT_FROM = 0.5
/** 取景变了，镜头滑过去的快慢，每秒 */
const EASE = 4
const OVERLAYS = '.zoom-strip, .zoom-card, .zoom-tool, .zoom-credit, .hud-desk.is-outside, .metro-limit, .is-touch > .metro-top, .is-touch > .hud-guide, .touch-key, .touch-lever, .touch-emergency, .atlas-ride, .atlas-panel'
/** 手机上漫游页角上的两颗钮：标签要躲开，但它们会收起，取景不跟着变 */
const CORNERS = '.atlas:not(.is-lines) :is(.atlas-exit, .atlas-metro)'

type Whole = Required<ZoomScene['whole']>
export interface ScreenGuard {
  /** 最近一次量到的，像素从 view 左上角算 */
  readonly blocked: readonly ScreenBox[]
  /** 看全城时对准哪里。还没拉远过为 null */
  readonly whole: Whole | null
  update(nowMs: number, seconds: number, value: number): void
}

/** root 里找得到全部按钮；points 是要看全的线网 */
export function createGuard(root: HTMLElement, view: HTMLElement, points: () => readonly Flat[]): ScreenGuard {
  let blocked: readonly ScreenBox[] = [], framing: readonly ScreenBox[] = [], measuredMs = -Infinity, fitted = '', goal: Whole | null = null, whole: Whole | null = null

  function measure(): void {
    const frame = view.getBoundingClientRect()
    const boxesOf = (selector: string) => [...root.querySelectorAll(selector)].flatMap((node): ScreenBox[] => {
      const { left, top, right, bottom, width } = node.getBoundingClientRect()
      return width > 0 && bottom > frame.top && top < frame.bottom && right > frame.left && left < frame.right ? [{ left: left - frame.left, top: top - frame.top, right: right - frame.left, bottom: bottom - frame.top }] : []
    })
    framing = boxesOf(OVERLAYS)
    blocked = [...framing, ...boxesOf(CORNERS)]
  }
  function fit(): void {
    const { clientWidth: width, clientHeight: height } = view, down = (px: number) => Math.floor(px / GRID_PX) * GRID_PX, up = (px: number) => Math.ceil(px / GRID_PX) * GRID_PX
    const boxes = framing.map(({ left, top, right, bottom }) => ({ left: down(left), top: down(top), right: up(right), bottom: up(bottom) })), key = JSON.stringify([width, height, boxes])
    if (key === fitted || width === 0 || height === 0) return
    fitted = key
    goal = { scale: 1, ...fitWhole(points(), width, height, boxes) }
  }

  return {
    get blocked() { return blocked },
    get whole() { return whole },
    update(nowMs, seconds, value) {
      if (nowMs - measuredMs >= MEASURE_MS) {
        measuredMs = nowMs
        measure()
        if (value > FIT_FROM) fit()
      }
      if (!goal) return
      const from = whole ?? goal, t = 1 - Math.exp(-EASE * seconds), near = Math.hypot(goal.x - from.x, goal.z - from.z) < 1
      whole = near ? goal : { x: from.x + (goal.x - from.x) * t, z: from.z + (goal.z - from.z) * t, scale: from.scale + (goal.scale - from.scale) * t }
    },
  }
}
