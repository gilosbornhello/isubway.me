import type { BufferGeometry, Mesh } from 'three'
import { withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { heights, routes } from './metro-platforms.shared.ts'
import { styledPath } from './station-layout.shared.ts'

/** 和 atlas.ts 里配的一样：造型、供电、对向轨道都有 */
export function matedPath(id: string): ExteriorPath {
  const route = routes.route(id), opposite = routes.route(route.info.opposite), supply = supplyOf(route.info.line)
  return { ...withMate(styledPath(id), route, opposite, heights.along(opposite.id)), ...(supply && { supply }) }
}

/** 一块面上取点，换到离某条中线多远、离轨面多高，看有没有伸进限界 */
export function intrusions(mesh: Mesh, path: ExteriorPath, m: number): number[][] {
  const { geometry } = mesh as Mesh<BufferGeometry>, at = geometry.getAttribute('position'), origin = path.frame.at(m), out: number[][] = [], count = Math.min(at.count, geometry.drawRange.count / 6 * 4)
  const idle = (path.besides?.list ?? []).map(({ frame, offsetAt }) => ['站里另一股', frame, offsetAt] as const)
  for (const [track, frame, offsetAt] of [['本线', path.frame, () => 0], ...(path.mate ? [['对向', path.mate.frame, path.mate.offsetAt] as const] : []), ...idle] as const) {
    const near = Array.from({ length: 13 }, (_, i) => m - 90 + i * 9).filter((own) => offsetAt(own) !== null).map((own) => ({ own, at: frame.at(own) }))
    for (let q = 0; q < count; q += 4) for (let u = 0.05; u < 1; u += 0.3) for (let v = 0.05; v < 1; v += 0.3) {
      const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], [x, y, z] = [0, 1, 2].map((k) => w.reduce((sum, own, c) => sum + own * at.getComponent(q + c, k), 0)), px = (x ?? 0) + mesh.position.x + origin.x, py = (y ?? 0) + mesh.position.y + origin.y, pz = (z ?? 0) + mesh.position.z + origin.z
      for (const { own, at: s } of near) {
        const dx = px - s.x, dz = pz - s.z, alongM = dx * Math.sin(s.heading) - dz * Math.cos(s.heading)
        if (Math.abs(alongM) > 1) continue
        const lateral = dx * Math.cos(s.heading) + dz * Math.sin(s.heading), high = py - s.y
        // 第三轨端头往上翘，最高 0.43 m；站里另一股的断口就在站两头，从它上面量起
        // 本线的站台边照列车宽度定，这次没有动
        if (Math.abs(lateral) < (track === '本线' ? (path.berth?.nearM ?? 1.65) - 0.15 : 1.6) && high > (track === '站里另一股' ? 0.45 : 0.4) && high < 3.8) out.push([track === '本线' ? 0 : 1, own, lateral, high])
      }
    }
  }
  return out
}
