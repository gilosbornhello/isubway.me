import type { Flat } from './city-geometry.ts'
import { WHOLE_VIEW, type ZoomScene } from './zoom.ts'

// 看全城时镜头对准哪里、退多远：让整张线网落在界面没占的地方。只算数。

/** 画面上被界面占住的一块，CSS 像素，从三维画面左上角算 */
export interface ScreenBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** 离画面边、离按钮各留多少。终点旁边还要放得下站名 */
const EDGE = { xPx: 40, yPx: 30 } as const
const PAD_PX = 12
/** 从近到远试，每次多退这么多 */
const SCALE = { least: 0.7, most: 2.2, step: 1.03 } as const
/** 对准点在线网正中往四面试这么远，隔这么远试一处；格子从这一点数起 */
const SEARCH = { reachM: 20_000, stepM: 1600, atX: 4000, atZ: 10_000 } as const

interface View { readonly focalPx: number; readonly distanceM: number }

export function fitWhole(points: readonly Flat[], width: number, height: number, blocked: readonly ScreenBox[]): ZoomScene['whole'] {
  const { pitchRad, distanceM, fovDeg, flatFovDeg } = WHOLE_VIEW, sin = Math.sin(pitchRad), cos = Math.cos(pitchRad)
  const halfTan = (deg: number) => Math.tan(deg * Math.PI / 360)
  // 透视和等轴各算一遍，切换时都不必重新对准
  const views = [fovDeg, flatFovDeg].map((deg): View => ({ focalPx: height / 2 / halfTan(deg), distanceM: distanceM * halfTan(fovDeg) / halfTan(deg) }))
  const walls = blocked.map(({ left, top, right, bottom }) => ({ left: left - PAD_PX, top: top - PAD_PX, right: right + PAD_PX, bottom: bottom + PAD_PX }))
  const middle = centreOf(points), onGrid = (m: number, at: number) => at + Math.round((m - at) / SEARCH.stepM) * SEARCH.stepM, atX = onGrid(middle.x, SEARCH.atX), atZ = onGrid(middle.z, SEARCH.atZ)
  // 最外面的先试，不合适的早点放弃
  const ordered = [...points].sort((a, b) => Math.hypot(b.x - middle.x, b.z - middle.z) - Math.hypot(a.x - middle.x, a.z - middle.z))

  /** 这样对准有多好；碰到边或按钮为负。先看离得最近的有多少像素，窄画面里左右先卡住，再看上下是否居中；上下先卡住时左右怎么摆都一样，取居中的 */
  function roomAt(x: number, z: number, scale: number): number {
    let room = Infinity, tall = Infinity, wide = Infinity
    for (const view of views) for (const p of ordered) {
      // 镜头朝正北俯看，屏幕坐标可以直接写出来
      const south = p.z - z, perM = view.focalPx / (view.distanceM * scale - south * cos)
      if (perM <= 0) return -1
      const sx = width / 2 + (p.x - x) * perM, sy = height / 2 + south * sin * perM
      tall = Math.min(tall, sy - EDGE.yPx, height - EDGE.yPx - sy)
      wide = Math.min(wide, sx - EDGE.xPx, width - EDGE.xPx - sx)
      room = Math.min(room, wide, tall)
      for (const w of walls) room = Math.min(room, Math.max(w.left - sx, sx - w.right, w.top - sy, sy - w.bottom))
      if (room < 0) return -1
    }
    return room + tall / 2 + wide / 10
  }

  for (let scale: number = SCALE.least; scale < SCALE.most; scale *= SCALE.step) {
    let best: ZoomScene['whole'] | null = null, most = 0
    for (let x = atX - SEARCH.reachM; x <= atX + SEARCH.reachM; x += SEARCH.stepM) for (let z = atZ - SEARCH.reachM; z <= atZ + SEARCH.reachM; z += SEARCH.stepM) {
      const room = roomAt(x, z, scale)
      if (room >= most) { most = room; best = { x, z, scale } }
    }
    if (best) return best
  }
  return { ...middle, scale: SCALE.most }
}

function centreOf(points: readonly Flat[]): Flat {
  let left = Infinity, right = -Infinity, north = Infinity, south = -Infinity
  for (const { x, z } of points) {
    left = Math.min(left, x); right = Math.max(right, x)
    north = Math.min(north, z); south = Math.max(south, z)
  }
  return { x: (left + right) / 2, z: (north + south) / 2 }
}
