import { BufferAttribute, BufferGeometry, Vector3 } from 'three'
import type { BridgePoint, RiverBridge } from '../line/river-bridge.ts'
import { resample, type Deck, type Point, type Ribbon, type Rgb } from './city-geometry.ts'

// 闵浦二桥的样子：钢桁架两层桥面、一座门形塔、两面斜拉索。跨度照资料，杆件、塔形和颜色是示意。

const STEEL: Rgb = [0.5, 0.6, 0.65], CONCRETE: Rgb = [0.84, 0.83, 0.79], CABLE: Rgb = [0.9, 0.88, 0.82], RAIL: Rgb = [0.8, 0.83, 0.84]
/** 上层公路盖着，下层照不到太阳：桥面、道床和下弦压暗一档。小灯大于 1，朝下的一面也是亮的 */
const FLOOR: Rgb = [0.58, 0.6, 0.6], BED: Rgb = [0.44, 0.46, 0.455], SHADED: Rgb = [0.39, 0.47, 0.52], LAMP: Rgb = [1.7, 1.56, 1.22]
/** 小灯离桁架、离上弦多远，多长。推定 */
const LAMP_AT = { inM: 0.55, underM: 0.55, halfLengthM: 0.9 } as const
/** 上层桥面厚度；下层桥面低于轨面多少，近景的道床正好盖在上面 */
const ROAD_DEEP_M = 1.2, FLOOR_SUNK_M = 0.46
const RAMP_HALF_M = 4.6
/** 匝道离开轨道以前架在门架上，之后才有自己的墩 */
const PORTALS_M = [20, 50], PIERS_FROM_M = 80
const UP = new Vector3(0, 1, 0)

/** 一根根方杆拼成的形体。side 是杆件宽度的方向 */
export function createBars() {
  const position: number[] = [], normal: number[] = [], color: number[] = [], index: number[] = []
  return {
    bar(a: Vector3, b: Vector3, side: Vector3, wideM: number, deepM: number, tint: Rgb, endScale = 1): void {
      const along = b.clone().sub(a).normalize(), w = side.clone().addScaledVector(along, -side.dot(along)).normalize(), d = new Vector3().crossVectors(along, w)
      const corner = (end: Vector3, i: number, j: number, scale: number) => end.clone().addScaledVector(w, i * wideM / 2 * scale).addScaledVector(d, j * deepM / 2 * scale)
      const face = (n: Vector3, corners: readonly Vector3[]) => {
        const first = position.length / 3
        for (const p of corners) { position.push(p.x, p.y, p.z); normal.push(n.x, n.y, n.z); color.push(...tint) }
        index.push(first, first + 1, first + 2, first, first + 2, first + 3)
      }
      for (const [i, j, n] of [[1, 0, w], [-1, 0, w.clone().negate()], [0, 1, d], [0, -1, d.clone().negate()]] as const) {
        const [p, q] = i !== 0 ? [[i, -1], [i, 1]] as const : [[-1, j], [1, j]] as const
        face(n, [corner(a, p[0], p[1], 1), corner(b, p[0], p[1], endScale), corner(b, q[0], q[1], endScale), corner(a, q[0], q[1], 1)])
      }
    },
    build(): BufferGeometry {
      const geometry = new BufferGeometry()
      for (const [name, list] of [['position', position], ['normal', normal], ['color', color]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(list), 3))
      return geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1))
    },
  }
}

/** frame 是塔、墩和门架，多远都画；detail 是桁架、索和轨道，远了收起来 */
export function bridgeGeometry(bridge: RiverBridge): { readonly frame: BufferGeometry; readonly detail: BufferGeometry } {
  const { size: { lengthM, towerM, railY, roadY, towerTopY, trussHalfM, roadHalfM, panels, cablesPerSide }, supportsM, place } = bridge
  const frame = createBars(), detail = createBars()
  if (lengthM === 0) return { frame: frame.build(), detail: detail.build() }
  const at = (s: number, lateralM: number, y: number) => { const { x, z } = place(s, lateralM); return new Vector3(x, y, z) }
  const rightAt = (s: number) => { const { heading } = place(s, 0); return new Vector3(Math.cos(heading), 0, Math.sin(heading)) }
  const aheadAt = (s: number) => new Vector3().crossVectors(UP, rightAt(s))

  // ---- 桁架：上下弦、竖杆、一正一反的斜杆，桥面下的横梁 ----
  const lowY = railY - 0.55, highY = roadY - ROAD_DEEP_M - 0.3, node = (i: number) => lengthM * i / panels
  for (let i = 0; i <= panels; i++) {
    const s = node(i), next = node(i + 1), right = rightAt(s)
    detail.bar(at(s, -trussHalfM, highY - 0.1), at(s, trussHalfM, highY - 0.1), aheadAt(s), 0.4, 0.6, STEEL)
    for (const side of [-1, 1]) {
      const x = side * trussHalfM
      detail.bar(at(s, x, lowY), at(s, x, highY), right, 0.36, 0.36, STEEL)
      detail.bar(at(s, side * (roadHalfM - 0.1), roadY), at(s, side * (roadHalfM - 0.1), roadY + 1), right, 0.14, 0.14, STEEL)
      if (i === panels) continue
      const lampX = side * (trussHalfM - LAMP_AT.inM), middle = (s + next) / 2, lampY = highY - LAMP_AT.underM
      detail.bar(at(middle - LAMP_AT.halfLengthM, lampX, lampY), at(middle + LAMP_AT.halfLengthM, lampX, lampY), right, 0.2, 0.12, LAMP)
      detail.bar(at(s, x, lowY), at(next, x, lowY), right, 0.5, 0.8, SHADED)
      detail.bar(at(s, x, highY), at(next, x, highY), right, 0.5, 0.7, STEEL)
      detail.bar(at(s, x, i % 2 ? highY : lowY), at(next, x, i % 2 ? lowY : highY), right, 0.34, 0.5, STEEL)
      detail.bar(at(s, side * (roadHalfM - 0.1), roadY + 0.95), at(next, side * (roadHalfM - 0.1), roadY + 0.95), right, 0.16, 0.16, STEEL)
    }
    if (i === panels) continue
    // 两条轨道。正在开的那条由近景画得更细，正好盖住这里
    for (const track of [-2, 2]) {
      detail.bar(at(s, track, railY - 0.4), at(next, track, railY - 0.4), right, 2.6, 0.2, BED)
      for (const rail of [-0.75, 0.75]) detail.bar(at(s, track + rail, railY - 0.25), at(next, track + rail, railY - 0.25), right, 0.07, 0.12, RAIL)
    }
  }

  // ---- 塔：两根柱子夹着桥面，三道横梁，往上略收 ----
  const legAt = (y: number) => 12.6 - 2.4 * y / towerTopY, ahead = aheadAt(towerM)
  for (const side of [-1, 1]) frame.bar(at(towerM, side * legAt(0), 0), at(towerM, side * legAt(towerTopY), towerTopY), ahead, 4.2, 2.8, CONCRETE, 0.72)
  for (const [y, deepM] of [[railY - 3.6, 2.6], [roadY + 26, 2.2], [towerTopY - 5, 2.6]] as const) frame.bar(at(towerM, -legAt(y), y), at(towerM, legAt(y), y), ahead, 2.6, deepM, CONCRETE)
  frame.bar(at(towerM, -17, 0.9), at(towerM, 17, 0.9), ahead, 11, 2.4, CONCRETE)
  for (const s of supportsM) {
    if (s === towerM) continue
    for (const side of [-1, 1]) frame.bar(at(s, side * 5.6, 0), at(s, side * 5.6, railY - 2.2), aheadAt(s), 2, 2, CONCRETE)
    frame.bar(at(s, -7.6, railY - 2.9), at(s, 7.6, railY - 2.9), aheadAt(s), 2.2, 1.3, CONCRETE)
  }
  for (const awayM of PORTALS_M) for (const s of [-awayM, lengthM + awayM]) {
    for (const side of [-1, 1]) frame.bar(at(s, side * 8.8, 0), at(s, side * 8.8, roadY - ROAD_DEEP_M - 1), aheadAt(s), 1.6, 1.4, CONCRETE)
    frame.bar(at(s, -12, roadY - ROAD_DEEP_M - 0.7), at(s, 12, roadY - ROAD_DEEP_M - 0.7), aheadAt(s), 1.6, 1.4, CONCRETE)
  }

  // ---- 斜拉索：一侧主跨、一侧锚跨，两面 ----
  for (const reachM of [lengthM - towerM - 6, -(towerM - 5)]) for (const side of [-1, 1]) for (let k = 1; k <= cablesPerSide; k++) {
    const share = k / cablesPerSide, topY = roadY + (towerTopY - roadY) * (0.5 + 0.44 * share), s = towerM + reachM * share
    detail.bar(at(towerM + Math.sign(reachM) * 1.4, side * legAt(topY), topY), at(s, side * (roadHalfM - 0.25), roadY + 0.2), rightAt(towerM), 0.3, 0.3, CABLE)
  }
  return { frame: frame.build(), detail: detail.build() }
}

/** 主桥上下两层的桥面 */
export function bridgeDecks({ size: { lengthM, panels, railY, roadY, roadHalfM, trussHalfM }, place }: RiverBridge): Deck[] {
  if (lengthM === 0) return []
  const line = (y: number): Point[] => Array.from({ length: panels + 1 }, (_, i) => { const { x, z } = place(lengthM * i / panels, 0); return { x, y, z } })
  return [{ points: line(roadY), halfM: roadHalfM, depthM: ROAD_DEEP_M, color: CONCRETE }, { points: line(railY - FLOOR_SUNK_M), halfM: trussHalfM, depthM: 1.7, color: FLOOR }]
}
/** 主桥两头的匝道，各自一条线。支着它的墩从离开轨道的地方开始立 */
export function bridgeRamps({ roads, locate, size: { lengthM } }: RiverBridge): { readonly decks: Deck[]; readonly piersOn: Point[][] } {
  const awayOf = (p: BridgePoint) => { const s = locate(p.x, p.z)?.s ?? 0; return Math.max(-s, s - lengthM) }
  const pieces = (fromM: number) => roads.flatMap((road) => { const cut = road.map((p) => ({ p, awayM: awayOf(p) })), half = cut.length >> 1; return [cut.slice(0, half), cut.slice(half)].map((list) => list.filter(({ awayM }) => awayM >= fromM).map(({ p }) => p)) })
  return { decks: pieces(-0.5).map((points) => ({ points, halfM: RAMP_HALF_M, depthM: ROAD_DEEP_M, color: CONCRETE })), piersOn: pieces(PIERS_FROM_M) }
}
/** 路面：主桥一整幅，匝道各一条 */
export function bridgeRoads(bridge: RiverBridge, color: Rgb): Ribbon[] {
  const lift = (points: readonly Point[]) => resample(points, 30, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t })).map((p) => ({ ...p, y: p.y + 0.06 }))
  const [upper] = bridgeDecks(bridge)
  return [...(upper ? [{ points: lift(upper.points), halfM: upper.halfM - 0.4, color }] : []), ...bridgeRamps(bridge).decks.map(({ points, halfM }) => ({ points: lift(points), halfM: halfM - 0.3, color }))]
}
