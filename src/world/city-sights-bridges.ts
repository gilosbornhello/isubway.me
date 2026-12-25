import type { Rgb } from './city-geometry.ts'
import type { LandmarkPlace } from './city-landmarks.ts'
import { steps, type Pen } from './city-landmarks-pen.ts'
import { SIGHT_DATA, radOf, spotOf, type SightBridge } from './city-sights-data.ts'

// 黄浦江上四座大桥和外白渡桥。跨度、塔高照公开资料；桥面沿用已有的示意高架，塔形、索和颜色是示意。
// 塔和拱并进地标的形体，细索单独一份，走远了不画。

const CONCRETE: Rgb = [0.82, 0.82, 0.79], CABLE: Rgb = [0.88, 0.88, 0.85], ARCH: Rgb = [0.72, 0.78, 0.82], IRON: Rgb = [0.55, 0.61, 0.62], ROAD: Rgb = [0.83, 0.82, 0.78]
/** 示意高架的路面高度和塔柱要让开的半宽：两幅路面并排，各宽 24 m，略有歪斜 */
const DECK_Y = 9, LEG_M = 25, EDGE_M = 19

/** 塔柱在某个高度离桥中线多远 */
function legAt(tower: string, t: number): number {
  if (tower === 'H') return LEG_M - 5 * t
  // 桥面以上往里收，合成一根
  const meet = tower === 'Y' ? 0.66 : 0.74, from = tower === 'Y' ? 0.12 : 0.08
  return Math.max(0, LEG_M * (1 - Math.max(0, t - from) / (meet - from)))
}

function drawTower(pen: Pen, tower: string, topM: number): void {
  const rows = [0, 0.12, 0.25, 0.4, 0.55, 0.66, 0.74, 1]
  for (const side of [-1, 1]) rows.slice(1).forEach((t, i) => {
    const low = rows[i] ?? 0, a = legAt(tower, low), b = legAt(tower, t)
    if (a === 0 && side < 0) return
    pen.bar([0, topM * low, side * a], [0, topM * t, side * b], 5.4 - 1.6 * t, CONCRETE, 6)
  })
  pen.bar([0, 5.6, -LEG_M], [0, 5.6, LEG_M], 5, CONCRETE, 2.6)
  if (tower === 'H') for (const t of [0.42, 0.9]) pen.bar([0, topM * t, -legAt(tower, t)], [0, topM * t, legAt(tower, t)], 4.4, CONCRETE, 5)
}

/** 坐标顺着桥：x 沿桥，z 横过桥 */
function on(pen: Pen, bridge: SightBridge, draw: () => void): void {
  const { x, z } = spotOf(bridge.at)
  pen.within(x, z, radOf(bridge.axisDeg), draw)
}

const archAt = (topM: number, halfM: number, x: number): Rgb => { const y = topM * (1 - (x / halfM) ** 2); return [x, y, LEG_M - 12 * y / topM] }
function drawArch(pen: Pen, topM: number, halfM: number): void {
  const xs = steps(28).map((t) => (2 * t - 1) * halfM), other = ([x, y, z]: Rgb): Rgb => [x, y, -z]
  xs.slice(1).forEach((x, i) => {
    const a = archAt(topM, halfM, xs[i] ?? x), b = archAt(topM, halfM, x)
    pen.bar(a, b, 4, ARCH, 6); pen.bar(other(a), other(b), 4, ARCH, 6)
    if (b[1] > 34 && i % 2 === 0) pen.bar(b, other(b), 2.4, ARCH)
  })
}

function drawTruss(pen: Pen, topM: number, lengthM: number, wideM: number): void {
  const panels = 11, spanM = lengthM / 2, half = wideM / 2, deckY = 1.4, riseM = topM - deckY
  pen.box(0, 0, lengthM, wideM, 0.7, deckY, ROAD); pen.box(0, 0, 3, wideM + 1.6, 0, 1.2, CONCRETE)
  for (const span of [-1, 1]) for (const side of [-half, half]) {
    // 上弦中间高、两头落到桥面
    const at = (i: number): Rgb => { const t = i / panels; return [span * (t * spanM), deckY + riseM * Math.min(1, 4.2 * t * (1 - t)) , side] }
    for (let i = 1; i <= panels; i++) {
      const a = at(i - 1), b = at(i)
      pen.bar(a, b, 0.6, IRON); pen.bar([a[0], deckY, side], [b[0], deckY, side], 0.6, IRON)
      if (i < panels) pen.bar([b[0], deckY, side], b, 0.45, IRON)
      if (i > 1 && i < panels) pen.bar(i <= panels / 2 ? a : [a[0], deckY, side], i <= panels / 2 ? [b[0], deckY, side] : b, 0.35, IRON)
      if (side > 0 && i > 2 && i < panels - 2) pen.bar(b, [b[0], b[1], -side], 0.4, IRON)
    }
  }
}

/** 塔、拱和外白渡桥，并进地标 */
export function drawBridges(pen: Pen): LandmarkPlace[] {
  return SIGHT_DATA.bridges.map((bridge): LandmarkPlace => {
    const { id, name, kind, topM: { value: topM, level }, mainSpanM, tower = 'H', lengthM, wideM } = bridge, halfM = (mainSpanM?.value ?? 0) / 2
    on(pen, bridge, () => {
      if (kind === 'truss') drawTruss(pen, topM, lengthM?.value ?? 0, wideM?.value ?? 0)
      else if (kind === 'arch') drawArch(pen, topM, halfM)
      else for (const side of [-1, 1]) pen.within(side * halfM, 0, 0, () => drawTower(pen, tower, topM))
    })
    return { id, name, ...spotOf(bridge.at), topM, isHeightKnown: level === 'public' }
  })
}

/** 斜拉索和吊杆 */
export function drawCables(pen: Pen): void {
  for (const bridge of SIGHT_DATA.bridges) {
    const { kind, topM: { value: topM }, mainSpanM, cablesPerSide, tower = 'H' } = bridge
    if (!mainSpanM || !cablesPerSide) continue
    const halfM = mainSpanM.value / 2, count = cablesPerSide.value
    on(pen, bridge, () => {
      if (kind === 'arch') {
        for (const t of steps(count * 2).slice(1, -1)) { const [x, y, z] = archAt(topM, halfM, (2 * t - 1) * halfM); if (y > DECK_Y + 8) for (const side of [-1, 1]) pen.bar([x, DECK_Y - 1, side * (z - 1)], [x, y, side * z], 0.4, CABLE) }
        return
      }
      for (const end of [-1, 1]) for (const way of [-1, 1]) for (const side of [-1, 1]) for (let k = 1; k <= count; k++) {
        const share = k / count, t = 0.68 + 0.28 * share, reachM = (halfM - 12) * (way === end ? 0.86 : 1) * (0.1 + 0.9 * share)
        pen.bar([end * halfM + way, topM * t, side * Math.max(0.8, legAt(tower, t))], [end * halfM + way * reachM, DECK_Y + 0.4, side * EDGE_M], 0.36, CABLE)
      }
    })
  }
}
