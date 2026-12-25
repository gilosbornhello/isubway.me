import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import type { SimEvent } from '../../src/core/index.ts'
import { loadLine, toLineData } from '../../src/line/load.ts'
import { openHud, type Hud, type HudOptions, type HudView } from '../../src/ui/hud.ts'
import { createWorldScene, type WorldScene } from '../../src/world/scene.ts'

// 只在测试里用：仪表和真的三维画面装在一起，装法与以后 app 接入时相同。快照由 Node 里的内核算好送来。

const linePackage = await loadLine(rawLine)
const line = toLineData(linePackage)
let hud: Hud | undefined
let world: WorldScene | undefined
let calls: string[] = []
let lastX = 0

export const takeCalls = (): string[] => calls.splice(0)

export function open(options: Omit<HudOptions, 'line'>): void {
  close()
  calls = []
  const scene = world = createWorldScene(linePackage)
  hud = openHud(document.body, { ...options, line }, {
    onPress: (action) => { calls.push(`press:${action}`) },
    onRelease: (action) => { calls.push(`release:${action}`) },
    onHintDone: (id) => { calls.push(`hint:${id}`) },
    onDoorsConfirmed: (isConfirmed) => { calls.push(`confirmed:${isConfirmed}`) },
    onWindowSize(width, height) {
      scene.resize(width, height)
      if (lastX) scene.render(lastX)
    },
  })
  hud.window.append(scene.canvas)
}

/** 先事件后画面，和主循环的次序相同 */
export function show(view: HudView, events: readonly SimEvent[] = []): void {
  if (events.length > 0) hud?.handleEvents(events, view.frame.current)
  hud?.update(view)
  lastX = view.frame.current.train.x
  world?.render(lastX)
}

export function close(): void {
  hud?.close()
  world?.dispose()
}

/** 指针尖和刻度各自相对表心的角度（度）与距离，按画面上的实际位置量 */
export function measureGauge(): { limit: Polar; speed: Polar; ticks: Record<string, Polar> } {
  const of = (selector: string, x: number, y: number): Polar => polar(document.querySelector<SVGGraphicsElement>(selector), x, y)
  const ticks = [...document.querySelectorAll<SVGLineElement>('.gauge-tick')]
  return {
    limit: of('.gauge-limit', 0, -87),
    speed: of('.gauge-speed', 0, -68),
    ticks: Object.fromEntries(ticks.map((tick) => [tick.dataset.value ?? '', polar(tick, tick.x1.baseVal.value, tick.y1.baseVal.value)])),
  }
}

interface Polar { readonly angle: number; readonly radius: number }
function polar(node: SVGGraphicsElement | null, x: number, y: number): Polar {
  const centre = document.querySelector<SVGGraphicsElement>('.gauge-hub')?.getBoundingClientRect(), matrix = node?.getScreenCTM()
  if (!centre || !matrix) throw new Error('找不到表盘')
  const at = new DOMPoint(x, y).matrixTransform(matrix)
  const dx = at.x - (centre.left + centre.right) / 2, dy = at.y - (centre.top + centre.bottom) / 2
  return { angle: Math.atan2(dx, -dy) * 180 / Math.PI, radius: Math.hypot(dx, dy) }
}
