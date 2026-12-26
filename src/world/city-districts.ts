import type { Flat } from './city-geometry.ts'

// 示意街区的分片。每片有自己的朝向和街区大小：靠近大江、高架的顺着它走，其余各偏一点，远看才不是一整张方格纸。

const QUARTER = Math.PI / 2
/** 街区转 90 度还是同一张格子，折到正负 45 度以内 */
const fold = (angle: number): number => angle - Math.round(angle / QUARTER) * QUARTER

/** 固定的伪随机数，0 至 1。同一格、同一用途永远同一个数 */
export function chance(i: number, j: number, use: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(use + 1, 0x9e3779b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export interface Directions {
  /** 最近一段线的走向，弧度，由东向南为正，在正负 45 度以内。够不着为 null */
  near(x: number, z: number, reachM: number): number | null
}
const INDEX_M = 400
export function createDirections(lines: readonly (readonly Flat[])[]): Directions {
  const cells = new Map<string, (readonly [Flat, Flat])[]>()
  for (const line of lines) line.forEach((b, k) => {
    const a = line[k - 1]
    if (!a) return
    for (let i = Math.floor(Math.min(a.x, b.x) / INDEX_M); i <= Math.floor(Math.max(a.x, b.x) / INDEX_M); i++) for (let j = Math.floor(Math.min(a.z, b.z) / INDEX_M); j <= Math.floor(Math.max(a.z, b.z) / INDEX_M); j++) {
      const list = cells.get(`${i},${j}`)
      if (list) list.push([a, b])
      else cells.set(`${i},${j}`, [[a, b]])
    }
  })
  return {
    near(x, z, reachM) {
      let bestM = reachM, best: number | null = null
      for (let i = Math.floor((x - reachM) / INDEX_M); i <= Math.floor((x + reachM) / INDEX_M); i++) for (let j = Math.floor((z - reachM) / INDEX_M); j <= Math.floor((z + reachM) / INDEX_M); j++) {
        for (const [a, b] of cells.get(`${i},${j}`) ?? []) {
          const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz
          if (square === 0) continue
          const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)), awayM = Math.hypot(x - a.x - dx * t, z - a.z - dz * t)
          if (awayM < bestM) { bestM = awayM; best = fold(Math.atan2(dz, dx)) }
        }
      }
      return best
    },
  }
}

export interface Plot extends Flat {
  /** 全市唯一，也是这一格的随机种子 */
  readonly key: number
  readonly turnRad: number
  /** 街区的大小，含街道 */
  readonly eastM: number; readonly southM: number
}
export interface Districts {
  readonly count: number
  plots(index: number): readonly Plot[]
  /** 中心在这个圆里的格子 */
  around(x: number, z: number, radiusM: number): Plot[]
}
const DISTRICT_M = 2200
/** 片区中心挪开多少，边界才不是直的 */
const JITTER = 0.6
const GUIDED_M = 1900
export interface Bounds { readonly westM: number; readonly eastM: number; readonly northM: number; readonly southM: number }

/** 中心和四角 */
const SPOTS = [[0, 0], [-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const
export function createDistricts({ westM, eastM, northM, southM }: Bounds, guides: Directions): Districts {
  const columns = Math.round((eastM - westM) / DISTRICT_M), rows = Math.round((southM - northM) / DISTRICT_M)
  const seedOf = (i: number, j: number): Flat => ({ x: westM + (i + 0.5 + (chance(i, j, 1) - 0.5) * JITTER) * DISTRICT_M, z: northM + (j + 0.5 + (chance(i, j, 2) - 0.5) * JITTER) * DISTRICT_M })
  /**
   * (x, z) 归不归第 i 列第 j 行这一片：四周九片里数它的中心最近，一样近的先数到的算。
   * 每格要问二十几遍，先算自己这片，有一片更近就不往下比。跑得到的点只会用到旁边两圈的中心
   */
  function createOwned(i: number, j: number): (x: number, z: number) => boolean {
    const seedX = new Float64Array(25), seedZ = new Float64Array(25)
    for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) { const seed = seedOf(i + a - 2, j + b - 2); seedX[a * 5 + b] = seed.x; seedZ[a * 5 + b] = seed.z }
    const ownX = seedX[12] ?? 0, ownZ = seedZ[12] ?? 0
    return (x, z) => {
      const a0 = Math.floor((x - westM) / DISTRICT_M) - i + 2, b0 = Math.floor((z - northM) / DISTRICT_M) - j + 2
      if (a0 < 1 || a0 > 3 || b0 < 1 || b0 > 3) return false
      const own = (ownX - x) ** 2 + (ownZ - z) ** 2
      for (let a = a0 - 1; a <= a0 + 1; a++) for (let b = b0 - 1; b <= b0 + 1; b++) {
        const at = a * 5 + b, square = ((seedX[at] ?? 0) - x) ** 2 + ((seedZ[at] ?? 0) - z) ** 2
        if (square < own || (square === own && at < 12)) return false
      }
      return true
    }
  }
  const known = new Map<number, readonly Plot[]>()
  function plots(index: number): readonly Plot[] {
    const kept = known.get(index)
    if (kept) return kept
    const i = index % columns, j = Math.floor(index / columns), seed = seedOf(i, j), guided = guides.near(seed.x, seed.z, GUIDED_M)
    const turnRad = guided === null ? (chance(i, j, 3) - 0.5) * 0.7 : guided + (chance(i, j, 3) - 0.5) * 0.08
    const eastM = 235 + 95 * chance(i, j, 4), southM = 175 + 75 * chance(i, j, 5), c = Math.cos(turnRad), s = Math.sin(turnRad)
    const at = (right: number, down: number): Flat => ({ x: seed.x + right * c - down * s, z: seed.z + right * s + down * c }), out: Plot[] = []
    const a1 = Math.ceil(DISTRICT_M * 1.1 / eastM), b1 = Math.ceil(DISTRICT_M * 1.1 / southM)
    const isOwned = createOwned(i, j)
    // 四角都在本片里才算一格；片区边上放不下整格的，切成四小格再试。剩下的窄条就是大路和绿地
    const isInside = (a: number, b: number, share: number): boolean => {
      for (const [u, v] of SPOTS) { const right = (a + u * share) * eastM, down = (b + v * share) * southM; if (!isOwned(seed.x + right * c - down * s, seed.z + right * s + down * c)) return false }
      return true
    }
    for (let b = -b1; b <= b1; b++) for (let a = -a1; a <= a1; a++) {
      const key = (index * 1024 + (b + b1) * 32 + a + a1) * 5
      if (isInside(a, b, 1)) { out.push({ ...at(a * eastM, b * southM), key, turnRad, eastM, southM }); continue }
      ;[[-0.25, -0.25], [0.25, -0.25], [0.25, 0.25], [-0.25, 0.25]].forEach(([p = 0, q = 0], k) => {
        if (isInside(a + p, b + q, 0.5)) out.push({ ...at((a + p) * eastM, (b + q) * southM), key: key + 1 + k, turnRad, eastM: eastM / 2, southM: southM / 2 })
      })
    }
    known.set(index, out)
    return out
  }
  return {
    count: columns * rows, plots,
    around(x, z, radiusM) {
      const reachM = radiusM + DISTRICT_M * 1.6, out: Plot[] = []
      for (let j = Math.max(0, Math.floor((z - reachM - northM) / DISTRICT_M)); j < Math.min(rows, Math.ceil((z + reachM - northM) / DISTRICT_M)); j++) {
        for (let i = Math.max(0, Math.floor((x - reachM - westM) / DISTRICT_M)); i < Math.min(columns, Math.ceil((x + reachM - westM) / DISTRICT_M)); i++) {
          for (const plot of plots(j * columns + i)) if (Math.hypot(plot.x - x, plot.z - z) <= radiusM) out.push(plot)
        }
      }
      return out
    },
  }
}
