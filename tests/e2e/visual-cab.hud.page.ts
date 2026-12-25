import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'
import { openHud, type DeskState, type Hud, type HudOptions, type HudSight, type HudView } from '../../src/ui/hud.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createWorldScene, type WorldScene } from '../../src/world/scene.ts'

// 只在测试里用：驾驶台布局的界面和真的三维台面装在一起，次序与 src/app/drive.ts 相同。快照由 Node 里的内核送来。

const linePackage = await loadLine(rawLine), line = toLineData(linePackage), vehicle = toVehicleData(await loadVehicle(rawVehicle))
const words = text.hud.cab.words((action) => { const [code] = DEFAULT_BINDINGS[action]; return code ? text.hud.keyName(code) : null })
let hud: Hud | undefined
let world: WorldScene | undefined
let calls: string[] = []
let redraw: () => void = () => undefined

export const takeCalls = (): string[] => calls.splice(0)
export function open(options: Omit<HudOptions, 'line'>): void {
  close()
  calls = []
  const scene = world = createWorldScene(linePackage, { vehicle, cab: { words } })
  hud = openHud(document.body, { ...options, line, layout: 'cab' }, {
    onPress: (action) => { calls.push(`press:${action}`) },
    onRelease: (action) => { calls.push(`release:${action}`) },
    onHintDone: () => undefined, onDoorsConfirmed: () => undefined,
    onWindowSize(width, height) {
      scene.resize(width, height)
      redraw()
    },
  })
  hud.window.append(scene.canvas)
}
export function close(): void {
  redraw = () => undefined
  hud?.close()
  world?.dispose()
  hud = world = undefined
}
export function show(view: HudView, sight: HudSight = { view: 'front', isLeftAvailable: true }, yaw = 0): void {
  redraw = () => {
    if (!hud || !world) return
    const { train, atc, clockS, doors } = view.frame.current
    hud.update(view, sight)
    world.render(train.x, {
      timeS: clockS, doorProgress: doors.progress, events: [], gaze: { view: sight.view, yaw, pitch: 0 },
      cab: { ...hud.desk(), speedKmh: train.v * 3.6, limitKmh: atc.codeKmh, handle: view.handle, timeS: clockS, isSteady: false },
    })
    hud.placeControls(world.cabControls())
  }
  redraw()
}
/** 再画一次，按着的按钮才会显示成按下 */
export const again = (): void => redraw()
export const desk = (): DeskState | undefined => hud?.desk()
export function picture(): string {
  redraw()
  return world?.canvas.toDataURL('image/png') ?? ''
}
/** 三维台面自己报的位置，换成页面坐标 */
export function drawnBoxes(): Record<string, { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }> {
  const area = world?.canvas.getBoundingClientRect()
  if (!world || !area) throw new Error('先调用 open')
  return Object.fromEntries([...world.cabControls()].map(([key, { left, top, width, height }]) => [key, {
    left: area.left + left * area.width, top: area.top + top * area.height, right: area.left + (left + width) * area.width, bottom: area.top + (top + height) * area.height,
  }]))
}
