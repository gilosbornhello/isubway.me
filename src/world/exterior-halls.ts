import type { Material, Mesh } from 'three'
import type { ExteriorPath } from './exterior-path.ts'
import type { Range, Section } from './frame.ts'
import { drawGates } from './station-gates.ts'
import { drawHall } from './station-draw.ts'
import { hallsIn, type Hall } from './station-hall.ts'
import { createKit } from './station-pen.ts'
import { paintOf } from './station-walls.ts'
import { boundsOf, createSurfaceMesh, type SurfaceMesh } from './track-mesh.ts'

// 有造型的车站：两块固定大小的网格轮流用，只留离车头最近的两座。站距都在 500 m 以上，画面里不会同时要三座。

export const HALL_QUADS = 12_000
/** 站台门的框另放一块：长站台四排门要四千多块，和车站挤在一起，最大的站会装不下 */
export const GATE_QUADS = 6_000
const KEPT = 2
/** 每一帧最多新画一座，免得一顿 */
export interface ExteriorHalls {
  readonly meshes: readonly Mesh[]
  /** 站台门的门框和固定玻璃，另成几块，跟着各自的站换 */
  readonly gateMeshes: readonly Mesh[]
  /** 现在画着的是哪几座 */
  shown(): Hall[]
  update(frontM: number, range: Range, origin: Section): void
  dispose(): void
}
interface Slot { readonly surface: SurfaceMesh; readonly gates: SurfaceMesh | null; hall: Hall | null; base: Section | null }

/** kinds 是着色器认的种类：平常的面、站厅里的物件、站厅的墙。doors 是各客门在车头后多远，站台门照它摆 */
export function createExteriorHalls(path: ExteriorPath, material: Material, doors: readonly number[], kinds: { readonly plain: number; readonly room: number; readonly wall: number }, doorM?: number): ExteriorHalls {
  const slots: Slot[] = path.looks?.some(({ design }) => design) ? Array.from({ length: KEPT }, () => ({ surface: createSurfaceMesh(HALL_QUADS, material), gates: path.looks?.some(({ gate }) => gate) ? createSurfaceMesh(GATE_QUADS, material) : null, hall: null, base: null })) : []
  const surfacesOf = ({ surface, gates }: Slot) => (gates ? [surface, gates] : [surface])
  for (const { mesh } of slots.flatMap(surfacesOf)) mesh.visible = false
  for (const { gates } of slots) if (gates) gates.mesh.name = 'gate-frames'
  function fill(slot: Slot, hall: Hall): void {
    const { style } = hall.design, { colour, mateColour } = hall.look, paint = (kind: number) => paintOf(style, kind, colour, mateColour), base = path.frame.at(hall.stopM), bounds = boundsOf(path.frame, hall, base, 45), mateFrame = hall.mate?.frame
    slot.surface.refill(base, bounds, (pen) => {
      drawHall(createKit(pen, path.frame), hall, { own: paint(kinds.room), wall: paint(kinds.wall), open: paint(kinds.plain) }, mateFrame && createKit(pen, mateFrame))
    })
    slot.gates?.refill(base, bounds, (pen) => {
      if (hall.gate) drawGates(createKit(pen, path.frame), mateFrame && createKit(pen, mateFrame), path, hall, doors, paint(hall.isUnder ? kinds.room : kinds.plain), doorM)
    })
    slot.hall = hall
    slot.base = base
  }
  const awayFrom = (m: number, { fromM, toM }: Range) => Math.max(fromM - m, m - toM, 0)
  return {
    meshes: slots.map(({ surface }) => surface.mesh), gateMeshes: slots.flatMap(({ gates }) => (gates ? [gates.mesh] : [])),
    shown: () => slots.flatMap(({ surface: { mesh }, hall }) => (hall && mesh.visible ? [hall] : [])),
    update(frontM, range, origin) {
      if (slots.length === 0) return
      const wanted = hallsIn(path, range).sort((a, b) => awayFrom(frontM, a) - awayFrom(frontM, b)).slice(0, KEPT), next = wanted.find((hall) => slots.every((slot) => slot.hall !== hall)), free = next && slots.find(({ hall }) => !hall || !wanted.includes(hall))
      if (next && free) fill(free, next)
      for (const slot of slots) for (const { mesh } of surfacesOf(slot)) {
        const { hall, base } = slot
        mesh.visible = hall !== null && wanted.includes(hall) && (mesh === slot.surface.mesh || hall.gate !== null)
        if (base) mesh.position.set(base.x - origin.x, base.y - origin.y, base.z - origin.z)
        mesh.updateMatrixWorld()
      }
    },
    dispose() { for (const surface of slots.flatMap(surfacesOf)) surface.dispose() },
  }
}
