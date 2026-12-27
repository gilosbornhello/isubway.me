import type { ExteriorPath } from './exterior-path.ts'
import { ticks, type Range } from './frame.ts'
import { finish } from './materials.ts'
import { banded, brick, railFinish, tube, type RailView, lay } from './rail-view.ts'
import { drawCap, rectangle, type Pen, type Shape } from './track-mesh.ts'

// 盾构区间里的东西：一侧疏散平台、扶手和联络通道的门，一侧电缆支架和电缆，低处的消防水管，最低点的泵房门。
// 布置是示意。联络通道隔多远照地铁设计规范（GB 50157）不大于 600 m 的要求取，位置不是真位置；哪里有泵房没有资料，画在纵断面的低点。

const LOOK = {
  walk: railFinish(0xa3a9a6, 0.8, 'cast'), edge: finish(0xd9b13a, 0.6), under: finish(0x59605f, 0.9), rail: finish(0xa9b1b2, 0.45), rack: finish(0x6c7476, 0.6), cable: finish(0x23282a, 0.7), cableB: finish(0x40484a, 0.7), pipe: finish(0x9b2f28, 0.5), clamp: finish(0x7e8688, 0.5),
  frame: finish(0x8b9391, 0.7), door: finish(0x5f7d74, 0.5), pump: finish(0x7c868a, 0.5), handle: finish(0xc3c9ca, 0.4), exit: finish(0x3fae6c, 0.5, 0, 0.9),
} as const
/** 平台在右，第三轨在左侧常见；第三轨也在右边时平台挪到左边 */
export const WALKWAY = { nearM: 1.78, farM: 2.6, topM: 0.95, thickM: 0.12 } as const
/** 规范上限 */
export const PASSAGE_M = 600
const FINE = [{ behindM: 8, aheadM: 46 }, { behindM: 10, aheadM: 50 }] as const, WIDE = [{ behindM: 25, aheadM: 90 }, { behindM: 30, aheadM: 90 }] as const
/** 四层支架，每层离轨面多高、管壁在那里多宽 */
const RACKS = [1.35, 1.75, 2.15, 2.55] as const

export interface TunnelPart { readonly part: Range; readonly lidM: number; readonly view: RailView | undefined; /** 疏散平台在哪一侧 */ readonly walkSide: -1 | 1; /** 只有一面墙的地方只画靠墙的一套：平台和水管，或者电缆。门都不画 */ readonly only?: 'walk' | 'cables'; /** 管壁在这个高度离中线多远 */ wallAt(h: number): number }

export function drawTunnelFittings(pen: Pen, { frame }: ExteriorPath, { part, lidM, view, walkSide, only, wallAt }: TunnelPart): void {
  const wide = banded(part, view, ...WIDE), fine = banded(part, view, ...FINE).near, put = (range: Range, stepM: number, outline: Shape, faces: Parameters<typeof lay>[4]['finishes']): void => lay(pen, frame, range, [], { outline, finishes: faces, stepM, tileM: 1 })
  const across = (side: number, a: number, b: number): readonly [number, number] => (side > 0 ? [a, b] : [-b, -a]), { nearM, topM, thickM } = WALKWAY, farM = Math.max(WALKWAY.farM, wallAt(WALKWAY.topM)), hasWalk = only !== 'cables', hasCables = only !== 'walk'
  const spans = [...(wide.near ? [[wide.near, 6] as const] : []), ...wide.far.map((range) => [range, 12] as const)], cableSide = -walkSide
  if (hasWalk && lidM > topM) for (const [range, stepM] of spans) {
    const [l, r] = across(walkSide, nearM, farM), slab = rectangle(l, r, topM - thickM, topM)
    put(range, stepM, slab, [LOOK.walk, walkSide > 0 ? LOOK.walk : LOOK.edge, LOOK.under, walkSide > 0 ? LOOK.edge : LOOK.walk])
  }
  if (hasWalk && fine && lidM > 2) {
    const x = walkSide * (wallAt(1.95) - 0.07)
    for (const m of ticks(fine, 2.4)) {
      if (m + 2.4 > fine.toM) continue
      tube(pen, frame.at(m).place(x, 1.95), frame.at(m + 2.4).place(x, 1.95), 0.022, LOOK.rail, [m, m + 2.4], 4)
      tube(pen, frame.at(m).place(x, 1.95), frame.at(m).place(walkSide * wallAt(1.88), 1.88), 0.014, LOOK.rail, [m, m], 3)
      // 平台下面的托架
      brick(pen, frame, { fromM: m, toM: m + 0.12 }, across(walkSide, nearM + 0.12, wallAt(topM - 0.3)), [topM - 0.3, topM - thickM], LOOK.under, false)
    }
  }
  // 消防水管：平台底下，红色
  const pipeX = walkSide * (wallAt(0.42) - 0.14)
  if (hasWalk && wide.near) put(wide.near, 6, Array.from({ length: 5 }, (_, i) => { const a = Math.PI - i * 2 * Math.PI / 4; return [pipeX + 0.08 * Math.cos(a), 0.42 + 0.08 * Math.sin(a)] as const }), [LOOK.pipe])

  RACKS.forEach((h, row) => {
    if (!hasCables || lidM < h + 0.2) return
    const wall = wallAt(h), at = (from: number, to: number) => across(cableSide, wall - from, wall - to)
    for (const [range, stepM] of spans) for (const [from, to, tall, face] of row % 2 ? [[0.3, 0.05, 0.1, LOOK.cableB] as const] : [[0.32, 0.21, 0.075, LOOK.cable] as const, [0.17, 0.05, 0.09, LOOK.cable] as const]) {
      const [l, r] = at(from, to)
      put(range, stepM, cableSide > 0 ? [[l, h + 0.02], [l, h + tall], [r, h + tall]] : [[l, h + tall], [r, h + tall], [r, h + 0.02]], [face])
    }
    if (!fine) return
    // 托臂只看得见正面和底面
    const [l, r] = at(0.36, -0.02)
    for (const m of ticks(fine, 1.2)) {
      if (m + 0.05 > fine.toM) continue
      drawCap(pen, frame, m, [[l, h - 0.04], [r, h - 0.04]], [[l, h + 0.012], [r, h + 0.012]], LOOK.rack)
      lay(pen, frame, { fromM: m, toM: m + 0.045 }, [], { stepM: 6, outline: [[r, h - 0.04], [l, h - 0.04]], finishes: [LOOK.rack] })
    }
  })
  if (only || lidM < 3.2 || !wide.near) return
  for (const m of ticks(wide.near, PASSAGE_M)) if (m + 3 < wide.near.toM) {
    drawDoor(pen, frame, m, walkSide, wallAt(2), topM, LOOK.door)
    brick(pen, frame, { fromM: m + 0.7, toM: m + 1.1 }, across(walkSide, wallAt(3.1) - 0.12, wallAt(3.1)), [3.14, 3.3], LOOK.exit, false)
  }
  for (const m of ticks(wide.near, 30)) if (m + 3 < wide.near.toM && isLowest(frame, m)) drawDoor(pen, frame, m + 6, cableSide, wallAt(0.9), -0.25, LOOK.pump)
}
/** 纵断面在这里比前后都低 */
const isLowest = (frame: ExteriorPath['frame'], m: number): boolean => { const y = frame.at(m).y; return frame.at(m - 30).y > y + 0.01 && frame.at(m + 30).y >= y + 0.01 && frame.at(m - 120).y > y + 0.1 && frame.at(m + 120).y > y + 0.1 }

/** 双扇防火门，嵌在一圈门框里 */
function drawDoor(pen: Pen, frame: ExteriorPath['frame'], m: number, side: number, wallM: number, floorM: number, face: typeof LOOK.door): void {
  const lat = (from: number, to: number): readonly [number, number] => (side > 0 ? [wallM - to, wallM - from] : [-wallM + from, -wallM + to]), high = floorM + 2.05
  for (const from of [m, m + 1.7]) brick(pen, frame, { fromM: from, toM: from + 0.14 }, lat(-0.3, 0.1), [floorM, high + 0.12], LOOK.frame)
  brick(pen, frame, { fromM: m, toM: m + 1.84 }, lat(-0.3, 0.1), [high, high + 0.14], LOOK.frame, false)
  for (const from of [m + 0.14, m + 0.93]) {
    brick(pen, frame, { fromM: from, toM: from + 0.77 }, lat(-0.2, 0.03), [floorM, high], face)
    brick(pen, frame, { fromM: from === m + 0.14 ? from + 0.62 : from + 0.07, toM: from === m + 0.14 ? from + 0.68 : from + 0.13 }, lat(0.03, 0.07), [floorM + 0.95, floorM + 1.2], LOOK.handle, false)
  }
}
