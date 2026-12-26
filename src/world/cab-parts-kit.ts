import { BoxGeometry, CylinderGeometry, ExtrudeGeometry, type BufferGeometry } from 'three'
import { roundedRect, type createSolids, type Placement, type SolidKind } from './cab.ts'

// 驾驶室小件共用的几样画法。都并进台面和四壁原有的网格，不多一次绘制。

export type Solids = ReturnType<typeof createSolids>
export type Size = readonly [widthM: number, heightM: number, depthM: number]
export type Spot = readonly [x: number, y: number, z: number]

export const INK = {
  seam: 0x171b1d, frame: 0x2b3236, guard: 0x79858b, edge: 0x98a4aa, steel: 0xb9c0c2, worn: 0xc9cfcf, screw: 0x9aa2a4, rubber: 0x16181a, rib: 0x25292b,
  leather: 0x2c2622, stitch: 0x8d8371, knob: 0x1b1f21, mark: 0xe9ece6, module: 0x333b40, door: 0x626c6a, blind: 0x9a9480, paper: 0xd8d6c8, line: 0x9b9d98, warn: 0xc99a1e, lens: 0xc9cdc4,
} as const

export interface Pen {
  box(kind: SolidKind, hex: number, size: Size, at: Placement): void
  /** 圆柱，不转时朝上 */
  rod(kind: SolidKind, hex: number, radiusM: number, longM: number, at: Placement, sides?: number): void
  add(kind: SolidKind, hex: number, geometry: BufferGeometry, at?: Placement): void
}
export function penOf(solids: Solids): Pen {
  return {
    box: (kind, hex, [w, h, d], at) => solids.add(kind, hex, new BoxGeometry(w, h, d), at),
    rod: (kind, hex, radiusM, longM, at, sides = 10) => solids.add(kind, hex, new CylinderGeometry(radiusM, radiusM, longM, sides), at),
    add: (kind, hex, geometry, at) => solids.add(kind, hex, geometry, at),
  }
}

/** 转过角度的一块小面板。上面的零件照平放时写位置：x 向右，up 离面多高，z 朝司机 */
export function tilted(pen: Pen, [x0, y0, z0]: Spot, tiltRad: number): Pen {
  const cos = Math.cos(tiltRad), sin = Math.sin(tiltRad)
  const move = ({ x = 0, y = 0, z = 0, turnX = 0, ...turns }: Placement): Placement => ({ ...turns, x: x0 + x, y: y0 + y * cos - z * sin, z: z0 + y * sin + z * cos, turnX: turnX + tiltRad })
  return {
    box: (kind, hex, size, at) => pen.box(kind, hex, size, move(at)),
    rod: (kind, hex, radiusM, longM, at, sides) => pen.rod(kind, hex, radiusM, longM, move(at), sides),
    add: (kind, hex, geometry, at = {}) => pen.add(kind, hex, geometry, move(at)),
  }
}

/** 一圈细框，正面在 z = 0。角上三段、边上一道小斜面，比 slab 省 */
export function rim(widthM: number, heightM: number, radiusM: number, wideM: number, thickM: number, x = 0, y = 0): BufferGeometry {
  const shape = roundedRect(widthM, heightM, radiusM, x, y), bevelM = Math.min(wideM, thickM) * 0.25
  shape.holes.push(roundedRect(widthM - wideM * 2, heightM - wideM * 2, Math.max(0.0005, radiusM - wideM), x, y))
  return new ExtrudeGeometry(shape, { depth: thickM - 2 * bevelM, bevelThickness: bevelM, bevelSize: bevelM, bevelOffset: -bevelM, bevelSegments: 1, curveSegments: 3 }).translate(0, 0, bevelM - thickM)
}
