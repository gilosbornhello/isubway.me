import type { BufferGeometry, Mesh } from 'three'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, type Exterior, type ExteriorPath } from '../../src/world/exterior.ts'

// 有造型的车站画出来以后，取网格里的点来量。几个测试共用。
export { styledPath } from './station-layout.shared.ts'
export const exteriorAt = (path: ExteriorPath, id: string): Exterior => createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() })

export interface Dot { readonly aheadM: number; readonly lateral: number; readonly height: number; readonly colour: string }
/** 车站那几块网格里的点，换到离停车点往前、往右、离轨面多高。沿弯道逐点换算，整座站都准 */
export function hallDots(exterior: Exterior, { frame }: ExteriorPath, stopM: number, fromM: number, toM: number): Dot[] {
  const origin = frame.at(stopM), sections = Array.from({ length: Math.ceil(toM - fromM) + 1 }, (_, i) => ({ m: fromM + i, at: frame.at(stopM + fromM + i) })), out: Dot[] = []
  for (const mesh of exterior.halls as readonly Mesh<BufferGeometry>[]) {
    if (!mesh.visible) continue
    const at = mesh.geometry.getAttribute('position'), colour = mesh.geometry.getAttribute('color'), count = mesh.geometry.drawRange.count / 6 * 4
    for (let i = 0; i < count; i++) {
      const x = at.getX(i) + mesh.position.x + origin.x, y = at.getY(i) + mesh.position.y + origin.y, z = at.getZ(i) + mesh.position.z + origin.z
      // 横向最远的东西离轨道不到 40 m，直线距离超出这么多的一定不在这一段里
      if (Math.hypot(x - origin.x, z - origin.z) > Math.max(Math.abs(fromM), Math.abs(toM)) + 45) continue
      // 先按停车点的方向估一个断面，再照那个断面自己的方向修正，几步就落到最近的一个
      let k = -fromM, best: { m: number; at: ReturnType<typeof frame.at>; along: number } | null = null
      for (let step = 0; step < 12; step++) {
        const own = sections[Math.max(0, Math.min(sections.length - 1, Math.round(k)))]
        if (!own) break
        const { m, at: s } = own, along = (x - s.x) * Math.sin(s.heading) - (z - s.z) * Math.cos(s.heading)
        if (Math.abs(along) <= 0.51) { best = { m, at: s, along }; break }
        const next = m - fromM + (Math.abs(along) < 1 ? Math.sign(along) : along)
        if (next < -60 || next > sections.length + 60 || Math.max(0, Math.min(sections.length - 1, Math.round(next))) === m - fromM) break
        k = next
      }
      if (best) out.push({ aheadM: best.m + best.along, lateral: (x - best.at.x) * Math.cos(best.at.heading) + (z - best.at.z) * Math.sin(best.at.heading), height: y - best.at.y, colour: [colour.getX(i), colour.getY(i), colour.getZ(i)].map((c) => c.toFixed(3)).join() })
    }
  }
  return out
}
export const quadsOf = (exterior: Exterior): number[] => (exterior.halls as readonly Mesh<BufferGeometry>[]).map((mesh) => (mesh.visible ? mesh.geometry.drawRange.count / 6 : 0))
