import type { Material, Mesh } from 'three'
import type { ExteriorPath } from './exterior-path.ts'
import type { Range, Section } from './frame.ts'
import { drawHall } from './station-draw.ts'
import { hallsIn, type Hall } from './station-hall.ts'
import { createKit } from './station-pen.ts'
import { paintOf } from './station-walls.ts'
import { boundsOf, createSurfaceMesh, type SurfaceMesh } from './track-mesh.ts'

// 有造型的车站：两块固定大小的网格轮流用，只留离车头最近的两座。站距都在 500 m 以上，画面里不会同时要三座。

export const HALL_QUADS = 12_000
const KEPT = 2
/** 每一帧最多新画一座，免得一顿 */
export interface ExteriorHalls {
  readonly meshes: readonly Mesh[]
  /** 现在画着的是哪几座 */
  shown(): Hall[]
  update(frontM: number, range: Range, origin: Section): void
  dispose(): void
}
interface Slot { readonly surface: SurfaceMesh; hall: Hall | null; base: Section | null }

/** kinds 是着色器认的种类：平常的面、站厅里的物件、站厅的墙 */
export function createExteriorHalls(path: ExteriorPath, material: Material, kinds: { readonly plain: number; readonly room: number; readonly wall: number }): ExteriorHalls {
  const slots: Slot[] = path.looks?.some(({ design }) => design) ? Array.from({ length: KEPT }, () => ({ surface: createSurfaceMesh(HALL_QUADS, material), hall: null, base: null })) : []
  for (const { surface } of slots) surface.mesh.visible = false
  function fill(slot: Slot, hall: Hall): void {
    const { style } = hall.design, { colour, mateColour } = hall.look, paint = (kind: number) => paintOf(style, kind, colour, mateColour), base = path.frame.at(hall.stopM)
    slot.surface.refill(base, boundsOf(path.frame, hall, base, 45), (pen) => drawHall(createKit(pen, path.frame), hall, { own: paint(kinds.room), wall: paint(kinds.wall), open: paint(kinds.plain) }, hall.mate ? createKit(pen, hall.mate.frame) : undefined))
    slot.hall = hall
    slot.base = base
  }
  const awayFrom = (m: number, { fromM, toM }: Range) => Math.max(fromM - m, m - toM, 0)
  return {
    meshes: slots.map(({ surface }) => surface.mesh),
    shown: () => slots.flatMap(({ surface: { mesh }, hall }) => (hall && mesh.visible ? [hall] : [])),
    update(frontM, range, origin) {
      if (slots.length === 0) return
      const wanted = hallsIn(path, range).sort((a, b) => awayFrom(frontM, a) - awayFrom(frontM, b)).slice(0, KEPT), next = wanted.find((hall) => slots.every((slot) => slot.hall !== hall)), free = next && slots.find(({ hall }) => !hall || !wanted.includes(hall))
      if (next && free) fill(free, next)
      for (const { surface: { mesh }, hall, base } of slots) {
        mesh.visible = hall !== null && wanted.includes(hall)
        if (base) mesh.position.set(base.x - origin.x, base.y - origin.y, base.z - origin.z)
        mesh.updateMatrixWorld()
      }
    },
    dispose() { for (const { surface } of slots) surface.dispose() },
  }
}
