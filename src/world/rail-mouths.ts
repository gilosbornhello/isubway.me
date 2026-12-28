import type { TrackFrame } from './frame.ts'

// 场线并进正线的地方：近处的栏板、围栏、支柱不能立在场线的车要走的地方。场线从哪里过由 tools/city-yards.ts 算好，写在 track-rise.json 的 yards。

/** 场线中线两边各让这么宽。车宽约 3 m，再留一点。推定 */
const HALF_M = 1.7
/** 桥上的栏板和地面的围栏站在离轨道中线多远；支柱站在多远 */
export const WALL_BAND = [3.6, 4.7] as const, MAST_BAND = [3.95, 4.25] as const
/** 第三轨和它的罩子；站台边 */
export const RAIL_BAND = [1.4, 1.65] as const, EDGE_BAND = [1.85, 3] as const
/** 场线比正线低过、高过 MOST_M，就是从桥下、桥上过去的，不管它；高过 HIGH_M，车底碰不着栏板，只有支柱还要让 */
const MOST_M = 4.2, HIGH_M = 1.2
/** 场线低过这么多，车身就顶着正线的桥面边了，桥面在它里面收住 */
const SUNK_M = -0.3
/** 沿正线多密记一格；先隔多远粗找一遍；离得比这还远的场线不看 */
const CELL_M = 3, COARSE_M = 40, REACH_M = 45

export interface Mouths {
  /** 从离本线 atM 的那一股往 side 看，离它 band 这么远的地方有没有场线的车过 */
  hits(m: number, atM: number, side: -1 | 1, band: readonly [fromM: number, toM: number]): boolean
  /** 那一股的桥面往 side 能铺到离它多远，mostM 是没有场线时的一半宽 */
  deckM(m: number, atM: number, side: -1 | 1, mostM: number): number
}

/** 从 m 起一米一米往 byM 那头让，让到旁边没有场线的车过为止 */
export function clearAt(mouths: Mouths | undefined, m: number, byM: -1 | 1, side: -1 | 1, band: readonly [fromM: number, toM: number]): number {
  let at = m
  while (mouths?.hits(at, 0, side, band)) at += byM
  return at
}

/** yards 是一股股场线，每三个数一点：x、z、轨面高，分米。这条线旁边一股也没有就是 null。lapM 是环线一圈多长：环线的里程没有头尾，只算一圈 */
export function mouthsOf(frame: TrackFrame, yards: readonly (readonly number[])[], lapM?: number): Mouths | null {
  const startM = lapM === undefined ? frame.fromM : 0, endM = lapM ?? frame.toM, wrap = (m: number): number => (lapM === undefined ? m : m - Math.floor(m / lapM) * lapM)
  const cells = new Map<number, (readonly [lateralM: number, upM: number])[]>(), count = Math.max(1, Math.ceil((endM - startM) / COARSE_M))
  const marks = Array.from({ length: count + 1 }, (_, i) => { const m = startM + (endM - startM) * i / count, { x, z } = frame.at(m); return { m, x, z } })
  for (const yard of yards) {
    const [firstX = 0, firstZ = 0] = yard.map((v) => v / 10), farM = yard.reduce((most, v, i) => (i % 3 === 0 ? Math.max(most, Math.hypot(v / 10 - firstX, (yard[i + 1] ?? 0) / 10 - firstZ)) : most), 0)
    // 多半的场线离这条线很远，先整股挑一遍
    const close = marks.filter(({ x, z }) => Math.hypot(x - firstX, z - firstZ) < farM + 2 * REACH_M)
    if (close.length > 0) for (let i = 3; i < yard.length; i += 3) {
      const [x0 = 0, z0 = 0, y0 = 0, x1 = 0, z1 = 0, y1 = 0] = yard.slice(i - 3, i + 3).map((v) => v / 10), longM = Math.hypot(x1 - x0, z1 - z0), steps = Math.max(1, Math.ceil(longM / CELL_M)), middle = { x: (x0 + x1) / 2, z: (z0 + z1) / 2 }
      const near = close.filter(({ x, z }) => Math.hypot(x - middle.x, z - middle.z) < REACH_M + longM / 2)
      if (near.length > 0) for (let k = 0; k <= steps; k++) {
        const t = k / steps, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, y = y0 + (y1 - y0) * t, away = (p: { readonly x: number; readonly z: number }) => Math.hypot(p.x - x, p.z - z)
        let { m } = near.reduce((a, b) => (away(b) < away(a) ? b : a)), at = frame.at(m)
        // 粗找到的一处最多差 20 多米，顺着朝向挪几回就对上了
        for (let n = 0; n < 3; n++) { m = Math.min(frame.toM, Math.max(frame.fromM, m + (x - at.x) * Math.sin(at.heading) - (z - at.z) * Math.cos(at.heading))); at = frame.at(m) }
        const lateralM = (x - at.x) * Math.cos(at.heading) + (z - at.z) * Math.sin(at.heading)
        if (Math.abs(y - at.y) > MOST_M || away(at) - Math.abs(lateralM) > 1) continue
        const key = Math.round(wrap(m) / CELL_M), own = cells.get(key)
        if (own) own.push([lateralM, y - at.y]); else cells.set(key, [[lateralM, y - at.y]])
      }
    }
  }
  const near = (m: number) => { const key = Math.round(wrap(m) / CELL_M); return [key - 1, key, key + 1].flatMap((own) => cells.get(own) ?? []) }
  return cells.size === 0 ? null : {
    hits: (m, atM, side, [fromM, toM]) => near(m).some(([lateralM, upM]) => { const outM = (lateralM - atM) * side; return (upM < HIGH_M || fromM === MAST_BAND[0]) && outM > fromM - HALF_M && outM < toM + HALF_M }),
    deckM: (m, atM, side, mostM) => near(m).reduce((least, [lateralM, upM]) => { const outM = (lateralM - atM) * side - HALF_M; return upM < SUNK_M && outM > HALF_M ? Math.min(least, outM) : least }, mostM),
  }
}
