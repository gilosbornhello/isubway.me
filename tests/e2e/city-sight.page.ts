import { WebGLRenderer } from 'three'
import network from '../../data/shanghai/network.json'
import city from '../../data/shanghai/city.json'
import corridor from '../../data/shanghai/corridor.json'
import { trainOf } from '../../src/line/metro-fleet.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { SLOT_POINTS } from '../../src/world/city-material.ts'
import { createOutdoors, type Outdoors } from '../../src/world/city-view.ts'
import { HEIGHT, place, takeRoute, VIEWS, WIDTH } from '../unit/city-sight.shared.ts'

// 同一帧画两遍：只画看得见的、槽边只查附近的；和一样不少全画、槽边段段都查。两张要逐像素相同。

let outdoors: Outdoors | null = null, renderer: WebGLRenderer | null = null, isWhole = false
export function open(): void {
  renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(WIDTH, HEIGHT)
  document.body.replaceChildren(renderer.domElement)
  // JSON 里的联合类型读进来是普通字符串，格式由数据校验保证
  outdoors = createOutdoors({ data: { network: network as unknown as ShanghaiNetwork, city: city as unknown as ShanghaiCity, corridor: corridor as unknown as ShanghaiCorridor }, vehicle: trainOf('1-xinzhuang-to-fujin-road').shape })
  while (!outdoors.build(1000)) { /* 一口气搭完 */ }
  const { city: model } = outdoors, update = model.update.bind(model)
  const setSlot = model.setSlot.bind(model)
  model.setSlot = (points, open) => {
    setSlot(points, open)
    if (!isWhole) return
    model.uniforms.slotReach.value.set(-1e6, 1e6, 0, 0)
    for (const span of model.uniforms.slotSpan.value) span.set(1, SLOT_POINTS - 1)
  }
  model.update = ({ sight, ...view }) => { update({ ...view, ...(sight && !isWhole && { sight }) }) }
}
export interface Same { readonly frames: number; /** 有差别的像素，各帧合计 */ readonly differing: number; readonly worst: number; readonly culled: number; readonly whole: number; /** 最后一帧有几种颜色，太少就是没画出来 */ readonly colours: number }
/** 一路往前开、镜头左右转，每一帧都对 */
export function compare(name: string, stepsM: readonly number[]): Same {
  const view = VIEWS[name]
  if (!view || !outdoors || !renderer) throw new Error(`没有这个看点：${name}`)
  const world = outdoors, screen = renderer, gl = screen.getContext()
  takeRoute(world, view)
  const draw = (moreM: number, yawRad: number, whole: boolean): { readonly data: Uint8Array; readonly triangles: number } => {
    isWhole = whole
    const { camera, origin, shot } = place(world, view, moreM, yawRad), data = new Uint8Array(WIDTH * HEIGHT * 4)
    world.render(screen, camera, origin, shot)
    gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, data)
    return { data, triangles: screen.info.render.triangles }
  }
  let differing = 0, worst = 0, culled = 0, whole = 0, colours = 0
  for (const [i, moreM] of stepsM.entries()) {
    const yawRad = view.value === 1 ? 0 : Math.sin(i * 1.3) * 0.5
    // 附近的街和绿化分很多帧摆，摆完再比
    for (let k = 0; k < 3000 && (k < 3 || !world.city.streets()?.isSettled || !world.city.greens()?.isSettled); k++) { const { camera, origin, shot } = place(world, view, moreM, yawRad); isWhole = false; world.render(screen, camera, origin, shot) }
    const some = draw(moreM, yawRad, false), all = draw(moreM, yawRad, true)
    colours = new Set(new Uint32Array(some.data.buffer)).size
    culled = Math.max(culled, some.triangles)
    whole = Math.max(whole, all.triangles)
    for (let k = 0; k < all.data.length; k += 4) {
      const by = Math.max(Math.abs((all.data[k] ?? 0) - (some.data[k] ?? 0)), Math.abs((all.data[k + 1] ?? 0) - (some.data[k + 1] ?? 0)), Math.abs((all.data[k + 2] ?? 0) - (some.data[k + 2] ?? 0)))
      if (by > 0) { differing++; worst = Math.max(worst, by) }
    }
  }
  return { frames: stepsM.length, differing, worst, culled, whole, colours }
}
export const png = (): string => renderer?.domElement.toDataURL('image/png') ?? ''
