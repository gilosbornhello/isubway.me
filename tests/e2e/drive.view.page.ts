import { InstancedMesh, Vector3 } from 'three'
import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import type { SimEvent } from '../../src/core/index.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'
import { openHud, type Hud, type HudOptions, type HudSight, type HudView, type LeftRefusal } from '../../src/ui/hud.ts'
import type { Gaze } from '../../src/world/camera.ts'
import { createTrackFrame, originMAt } from '../../src/world/frame.ts'
import { createWorldScene, type Moment, type WorldScene } from '../../src/world/scene.ts'

// 只在测试里用：正式画面连同车站、列车、乘客和视角。装法与 src/app/drive.ts 相同，
// 正式页面本身由 loop.view.app.test.ts 用真的键盘去开。

const linePackage = await loadLine(rawLine), line = toLineData(linePackage), vehicle = toVehicleData(await loadVehicle(rawVehicle))
const frame = createTrackFrame(linePackage)
let world: WorldScene | undefined
let hud: Hud | undefined
let calls: string[] = []
let lastDraw: () => void = () => undefined

export interface Shot { readonly frontM: number; readonly timeS?: number; readonly doorProgress?: number; readonly events?: readonly SimEvent[]; readonly gaze?: Partial<Gaze> }
const momentOf = ({ timeS = 0, doorProgress = 0, events = [], gaze }: Shot): Moment => ({ timeS, doorProgress, events, gaze: { view: 'front', yaw: 0, pitch: 0, ...gaze } })

/** isGraybox 只用来作显存的基线 */
export function openWorld(width: number, height: number, isGraybox = false): void {
  close()
  world = createWorldScene(linePackage, isGraybox ? { look: 'graybox' } : { vehicle })
  world.resize(width, height)
  world.canvas.style.cssText += ';position:fixed;inset:0;z-index:9'
  document.body.append(world.canvas)
}
export function currentWorld(): WorldScene {
  if (!world) throw new Error('先调用 openWorld')
  return world
}
export function draw(shot: Shot): void {
  currentWorld().render(shot.frontM, momentOf(shot))
}
export function close(): void {
  lastDraw = () => undefined
  hud?.close()
  world?.dispose()
  hud = world = undefined
}

export interface Drawn { readonly calls: number; readonly triangles: number; readonly geometries: number; readonly textures: number; readonly programs: number; readonly names: readonly string[] }
/** 画一次，返回用量和场景里显示着的有名字的物体 */
export function measure(shot: Shot): Drawn {
  draw(shot)
  const { renderer, scene } = currentWorld(), names: string[] = []
  scene.traverseVisible(({ name }) => { if (name) names.push(name) })
  const { render, memory, programs } = renderer.info
  return { calls: render.calls, triangles: render.triangles, geometries: memory.geometries, textures: memory.textures, programs: programs?.length ?? 0, names }
}

/** 画了多少个人 */
export function peopleDrawn(shot: Shot): number {
  draw(shot)
  let count = 0
  currentWorld().scene.traverseVisible((object) => { if (object instanceof InstancedMesh && object.name.startsWith('body')) count += object.count })
  return count
}

export function picture(shot: Shot): string {
  draw(shot)
  return currentWorld().canvas.toDataURL('image/png')
}

/** 站内一点落在画面哪里，0..1，左上为原点；在镜头后面为 null */
export function locate(shot: Shot, m: number, lateral: number, height: number): { x: number; y: number } | null {
  draw(shot)
  const { camera } = currentWorld(), origin = frame.at(originMAt(frame, shot.frontM)), [x, y, z] = frame.at(m).place(lateral, height)
  camera.updateMatrixWorld()
  const at = new Vector3(x - origin.x, y - origin.y, z - origin.z), isBehind = at.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0
  const p = at.project(camera)
  return isBehind ? null : { x: (p.x + 1) / 2, y: (1 - p.y) / 2 }
}

export function openPanel(options: Omit<HudOptions, 'line'>): void {
  close()
  calls = []
  const scene = world = createWorldScene(linePackage, { vehicle })
  hud = openHud(document.body, { ...options, line }, {
    onPress: (action) => { calls.push(`press:${action}`) },
    onRelease: (action) => { calls.push(`release:${action}`) },
    onHintDone: () => undefined, onDoorsConfirmed: () => undefined,
    onWindowSize(width, height) {
      scene.resize(width, height)
      lastDraw() // 改尺寸会清空画布，正式页也是当场重画
    },
  })
  hud.window.append(scene.canvas)
}
export const takeCalls = (): string[] => calls.splice(0)
export function show(view: HudView, sight?: HudSight): void {
  hud?.update(view, sight)
  const { current } = view.frame
  lastDraw = () => world?.render(current.train.x, momentOf({ frontM: current.train.x, doorProgress: current.doors.progress, gaze: { view: sight?.view ?? 'front' } }))
  lastDraw()
}
export const refuse = (reason: LeftRefusal): void => hud?.refuseLeftView(reason)
export const hasPlatformAt = (frontM: number): boolean => currentWorld().hasPlatformAt(frontM)
