import { isShanghai } from '../line/city-facts.ts'
import type { LowBridge } from './exterior-path.ts'
import type { TrackFrame } from './frame.ts'
import { undersideAt } from './street-deck.ts'
import type { Over } from './street-over.ts'

// 抬起来从轨道上面过的街道桥，桥底只比轨面高 5.5 m 上下，比接触网的柱子还矮。量出它盖住哪一截，桥下改用低净空的吊挂，见 power-draw.ts。
// 公路高架的桥底都在轨面 6.6 m 以上，照平常的画就够。

/** 桥中线离轨道不到这么远才算压着；两边各看这么宽，对向轨道和两侧的柱子都在里面；桥底高过轨面 clearM 的不用管 */
const LOOK = { hitM: 3, wideM: 9, acrossM: 1.5, alongM: 45, stepM: 0.5, clearM: 6.4 } as const

export function lowBridgesOf(frame: TrackFrame, project: (x: number, z: number) => number, overs: readonly Pick<Over, 'points'>[]): LowBridge[] {
  if (!isShanghai()) return []
  return overs.flatMap(({ points }) => {
    let best = Infinity, middleM = 0
    points.forEach((b, i) => {
      const a = points[i - 1] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 2))
      for (let k = 1; k <= count; k++) { const x = a.x + (b.x - a.x) * k / count, z = a.z + (b.z - a.z) * k / count, m = project(x, z), own = frame.at(m), awayM = Math.hypot(own.x - x, own.z - z); if (awayM < best) { best = awayM; middleM = m } }
    })
    if (best > LOOK.hitM) return []
    const under = (at: { readonly x: number; readonly z: number }) => undersideAt(points, at)
    let fromM = Infinity, toM = -Infinity
    for (let m = middleM - LOOK.alongM; m <= middleM + LOOK.alongM; m += LOOK.stepM) {
      const own = frame.at(m)
      for (let by = -LOOK.wideM; by <= LOOK.wideM; by += LOOK.acrossM) {
        const [x, , z] = own.place(by, 0), y = under({ x, z })
        if (y !== null && y > own.y && y < own.y + LOOK.clearM) { fromM = Math.min(fromM, m); toM = Math.max(toM, m); break }
      }
    }
    return toM > fromM ? [{ fromM, toM, undersideAt: under }] : []
  })
}
