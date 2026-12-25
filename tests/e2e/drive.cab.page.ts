import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import rawVehicle from '../../data/vehicles/sh-01a06.json'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import { loadLine, loadVehicle, toVehicleData } from '../../src/line/load.ts'
import { text } from '../../src/ui/text.zh.ts'
import type { Gaze } from '../../src/world/camera.ts'
import { IDLE_READING, type CabReading } from '../../src/world/cab.ts'
import { createWorldScene, type WorldScene } from '../../src/world/scene.ts'

// 只在测试里用：世界画面加上驾驶台。装法与 src/app/drive.ts 相同。

const linePackage = await loadLine(rawLine), vehicle = toVehicleData(await loadVehicle(rawVehicle))
export const words = text.hud.cab.words((action) => text.hud.keyName(DEFAULT_BINDINGS[action][0] ?? ''))
let world: WorldScene | undefined

function current(): WorldScene {
  if (!world) throw new Error('先调用 open')
  return world
}
export function open(width: number, height: number, hasCab: boolean): void {
  close()
  world = createWorldScene(linePackage, { vehicle, ...(hasCab && { cab: { words } }) })
  world.resize(width, height)
  world.canvas.style.cssText += ';position:fixed;inset:0;z-index:9'
  document.body.append(world.canvas)
}
export function close(): { readonly geometries: number; readonly textures: number } {
  const memory = world?.renderer.info.memory
  world?.dispose()
  world = undefined
  return { geometries: memory?.geometries ?? 0, textures: memory?.textures ?? 0 }
}

export interface Shot { readonly frontM: number; readonly gaze?: Partial<Gaze>; readonly cab?: Partial<CabReading> }
export function draw({ frontM, gaze, cab }: Shot): void {
  current().render(frontM, { timeS: 0, doorProgress: 0, events: [], gaze: { view: 'front', yaw: 0, pitch: 0, ...gaze }, ...(cab && { cab: { ...IDLE_READING, ...cab } }) })
}
export function measure(shot: Shot): { readonly calls: number; readonly triangles: number; readonly textures: number; readonly controls: Record<string, unknown> } {
  draw(shot)
  const { renderer: { info: { render, memory } }, cabControls } = current()
  return { calls: render.calls, triangles: render.triangles, textures: memory.textures, controls: Object.fromEntries(cabControls()) }
}
export function picture(shot: Shot): string {
  draw(shot)
  return current().canvas.toDataURL('image/png')
}
/** 两次画出来的图，在一块范围里每通道平均差多少。范围是 0..1，左上为原点 */
export async function difference(before: string, after: string, [left, top, right, bottom]: readonly [number, number, number, number]): Promise<number> {
  const read = async (url: string) => {
    // 页面的安全策略不让 fetch 读 data 地址
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (letter) => letter.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' })), context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    if (!context) throw new Error('没有二维画布')
    context.drawImage(image, 0, 0)
    return context.getImageData(left * image.width, top * image.height, (right - left) * image.width, (bottom - top) * image.height).data
  }
  const [a, b] = [await read(before), await read(after)]
  return a.reduce((sum, value, i) => sum + Math.abs(value - (b[i] ?? 0)), 0) / a.length
}
