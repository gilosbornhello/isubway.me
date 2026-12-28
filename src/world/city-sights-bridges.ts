import { spanBridges } from '../line/span-bridges.ts'
import type { Rgb } from './city-geometry.ts'
import type { LandmarkPlace } from './city-landmarks.ts'
import { steps, type Pen } from './city-landmarks-pen.ts'
import { SIGHT_DATA, bridgeFeet, radOf, sightShapes, spotOf, type SightBridge } from './city-sights-data.ts'
import { layItems } from './sight-kit.ts'
import type { Parts } from './sight-parts.ts'

// 黄浦江上四座大桥和外白渡桥。跨度、塔高照公开资料；桥面沿用已有的示意高架，塔形、索和颜色是示意。
// 塔和拱并进地标的形体，细索单独一份，走远了不画。

const CONCRETE: Rgb = [0.82, 0.82, 0.79], CABLE: Rgb = [0.88, 0.88, 0.85], ARCH: Rgb = [0.72, 0.78, 0.82], IRON: Rgb = [0.55, 0.61, 0.62], ROAD: Rgb = [0.83, 0.82, 0.78]
/** 示意高架的路面高度和塔柱要让开的半宽：两幅路面并排，各宽 24 m，略有歪斜 */
const DECK_Y = 9, LEG_M = 25, EDGE_M = 19
/** 江海上的大悬索桥桥面离水多高。没有查到，照通航大船的桥取 */
const OPEN_DECK_M = 60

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
    pen.bar(a, b, 4, ARCH, 6, false); pen.bar(other(a), other(b), 4, ARCH, 6, false)
    if (b[1] > 34 && i % 2 === 0) pen.bar(b, other(b), 2.4, ARCH, 2.4, false)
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
      pen.bar(a, b, 0.6, IRON, 0.6, false); pen.bar([a[0], deckY, side], [b[0], deckY, side], 0.6, IRON, 0.6, false)
      if (i < panels) pen.bar([b[0], deckY, side], b, 0.45, IRON, 0.45, false)
      if (i > 1 && i < panels) pen.bar(i <= panels / 2 ? a : [a[0], deckY, side], i <= panels / 2 ? [b[0], deckY, side] : b, 0.35, IRON, 0.35, false)
      if (side > 0 && i > 2 && i < panels - 2) pen.bar(b, [b[0], b[1], -side], 0.4, IRON, 0.4, false)
    }
  }
}

/** 写了塔位的桥：塔在桥自己坐标里的 x，悬索桥的桥面中间高、两头落到地面 */
function openBridge(bridge: SightBridge) {
  const { kind, mainSpanM, tower = '' } = bridge, mid = spotOf(bridge.at), c = Math.cos(radOf(bridge.axisDeg)), s = Math.sin(radOf(bridge.axisDeg)), spanM = mainSpanM?.value ?? 0
  const towers = bridgeFeet(bridge).map(({ x, z }) => (x - mid.x) * c + (z - mid.z) * s).sort((a, b) => a - b), isGate = tower.startsWith('门'), isRing = tower.includes('环'), isHung = kind === 'suspension'
  const sideM = towers.length === 1 ? spanM : spanM * (isHung ? 0.36 : 0.5), ends = [Math.min(...towers) - sideM, Math.max(...towers) + sideM] as const
  const highM = isHung && isGate ? OPEN_DECK_M : DECK_Y + 5
  const deckAt = (x: number): number => { const t = Math.max(0, Math.min(1, (x < 0 ? (x - ends[0]) / sideM : (ends[1] - x) / sideM))); return 1.5 + (highM - 1.5) * t * t * (3 - 2 * t) }
  return { towers, ends, sideM, isGate, isRing, isHung, deckAt }
}
function drawOpen(pen: Pen, bridge: SightBridge): void {
  const { towers, ends, isGate, isRing, deckAt } = openBridge(bridge), topM = bridge.topM.value, xs = steps(16).map((t) => ends[0] + (ends[1] - ends[0]) * t)
  xs.slice(1).forEach((x, i) => { const a = xs[i] ?? x; pen.bar([a, deckAt(a), 0], [x, deckAt(x), 0], 30, ROAD, 3, false) })
  for (const x of towers) pen.within(x, 0, 0, () => {
    if (isGate) drawTower(pen, 'H', topM)
    else if (isRing) { const ring = steps(16).map((t): Rgb => { const a = (t - 0.5) * 2 * Math.PI * 0.94; return [0, topM * 0.5 - topM * 0.5 * Math.cos(a) * -1, LEG_M * 1.1 * Math.sin(a)] }); ring.slice(1).forEach((p, i) => { pen.bar(ring[i] ?? p, p, 6, ARCH, 6, false) }) }
    else pen.bar([0, 0, 0], [0, topM, 0], 5, CONCRETE, 5)
  })
}
function hangOpen(pen: Pen, bridge: SightBridge): void {
  const { towers, ends, isGate, isHung, deckAt } = openBridge(bridge), topM = bridge.topM.value, line = (a: Rgb, b: Rgb, wideM: number) => { pen.bar(a, b, wideM, CABLE, wideM, false) }
  if (isHung) {
    // 主缆：塔顶之间垂到桥面上方，两头落到锚碇
    const from = [ends[0], ...towers], to = [...towers, ends[1]]
    for (const z of isGate ? [-LEG_M + 5, LEG_M - 5] : [-14, 14]) from.forEach((a, i) => {
      const b = to[i] ?? a, ya = towers.includes(a) ? topM - 2 : deckAt(a), yb = towers.includes(b) ? topM - 2 : deckAt(b), isMain = towers.includes(a) && towers.includes(b), low = deckAt(0) + 5
      const y = (t: number): number => (isMain ? low + (topM - 2 - low) * (2 * t - 1) ** 2 : ya + (yb - ya) * t - 0.12 * Math.abs(yb - ya) * 4 * t * (1 - t)), at = (t: number): Rgb => [a + (b - a) * t, y(t), z]
      steps(12).slice(1).forEach((t, k) => { line(at(k / 12), at(t), 1.1); if (t < 1) line([at(t)[0], deckAt(at(t)[0]), z], at(t), 0.4) })
    })
    return
  }
  const count = bridge.cablesPerSide?.value ?? 10
  for (const x of towers) for (const way of [-1, 1]) for (let k = 1; k <= count; k++) {
    const isInner = towers.length > 1 && way * x < 0, reachM = ((isInner ? Math.abs(x) : openBridge(bridge).sideM) - 10) * (0.12 + 0.88 * k / count), end = x + way * reachM
    line([x, topM * (0.6 + 0.36 * k / count), 0], [end, deckAt(end) + 1, 0], 0.6)
  }
}

/** 过江大桥另有一份资料的，这里只留名字 */
const isSpan = ({ id }: SightBridge): boolean => spanBridges().some((own) => own.id === id)
/** 塔、拱和外白渡桥，并进地标 */
export function drawBridges(pen: Pen): LandmarkPlace[] {
  return SIGHT_DATA.bridges.map((bridge): LandmarkPlace => {
    const { id, name, kind, topM: { value: topM, level }, mainSpanM, tower = 'H', lengthM, wideM } = bridge, halfM = (mainSpanM?.value ?? 0) / 2
    if (!isSpan(bridge)) on(pen, bridge, () => {
      if (kind === 'kit') layItems({ pen }, sightShapes().spans?.[id]?.items ?? [], sightShapes().colors, [])
      else if (bridge.towersAt) drawOpen(pen, bridge)
      else if (kind === 'truss') drawTruss(pen, topM, lengthM?.value ?? 0, wideM?.value ?? 0)
      else if (kind === 'arch') drawArch(pen, topM, halfM)
      else for (const side of [-1, 1]) pen.within(side * halfM, 0, 0, () => drawTower(pen, tower, topM))
    })
    return { id, name, ...spotOf(bridge.at), topM, isHeightKnown: level === 'public' }
  })
}

/** 轨道穿过去的那几处，近处才摆的小件 */
export function spanParts(parts: Parts): void {
  const { spans = {}, colors } = sightShapes()
  for (const { id, at, axisDeg } of SIGHT_DATA.bridges) { const { x, z } = spotOf(at); parts.within(x, z, radOf(axisDeg), () => { layItems({ parts }, spans[id]?.items ?? [], colors, []) }) }
}

/** 斜拉索和吊杆 */
export function drawCables(pen: Pen): void {
  for (const bridge of SIGHT_DATA.bridges) {
    const { kind, topM: { value: topM }, mainSpanM, cablesPerSide, tower = 'H' } = bridge
    if (isSpan(bridge)) continue
    if (bridge.towersAt) { on(pen, bridge, () => { hangOpen(pen, bridge) }); continue }
    if (!mainSpanM || !cablesPerSide) continue
    const halfM = mainSpanM.value / 2, count = cablesPerSide.value
    on(pen, bridge, () => {
      if (kind === 'arch') {
        for (const t of steps(count * 2).slice(1, -1)) { const [x, y, z] = archAt(topM, halfM, (2 * t - 1) * halfM); if (y > DECK_Y + 8) for (const side of [-1, 1]) pen.bar([x, DECK_Y - 1, side * (z - 1)], [x, y, side * z], 0.4, CABLE, 0.4, false) }
        return
      }
      for (const end of [-1, 1]) for (const way of [-1, 1]) for (const side of [-1, 1]) for (let k = 1; k <= count; k++) {
        const share = k / count, t = 0.68 + 0.28 * share, reachM = (halfM - 12) * (way === end ? 0.86 : 1) * (0.1 + 0.9 * share)
        pen.bar([end * halfM + way, topM * t, side * Math.max(0.8, legAt(tower, t))], [end * halfM + way * reachM, DECK_Y + 0.4, side * EDGE_M], 0.36, CABLE, 0.36, false)
      }
    })
  }
}
