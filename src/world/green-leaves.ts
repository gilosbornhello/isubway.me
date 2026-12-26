import { chance } from './city-districts.ts'
import { HERE, TILE } from './green-species.ts'

// 叶簇贴图：4×4 格，一格一种叶子的一小丛。全用算式画，不引图片。R 是离叶缘多远（0.5 正好在边上），G 是叶片深浅。

export const TILE_PX = 128, ATLAS_TILES = 4, ATLAS_PX = TILE_PX * ATLAS_TILES
/** 边上留空，缩小以后不串到隔壁 */
const EDGE = 0.045

/** 一片叶子：u 从叶柄到叶尖 0 至 1，v 是左右，返回离叶缘多远，里面为正。都按叶长算 */
type Blade = (u: number, v: number) => number
const oval = (wide: number, tip = 1): Blade => (u, v) => (u < 0 || u > 1 ? -1 : wide * Math.sin(Math.PI * u ** tip) ** 0.8 - Math.abs(v))
/** 掌状：几个尖角围着叶心 */
const palm = (points: number, deep: number): Blade => (u, v) => {
  const x = u - 0.45, r = Math.hypot(x, v), a = Math.atan2(v, x)
  return 0.5 * (1 - deep + deep * Math.abs(Math.cos(a * points / 2)) ** 0.7) * (Math.abs(a) > 2.7 ? 0.7 : 1) - r
}
const fan: Blade = (u, v) => { const r = Math.hypot(u, v), a = Math.abs(Math.atan2(v, u)); return Math.min(0.92 - 0.1 * Math.max(0, 1 - a * 7) - r, (0.95 - a) * r) }
/** 羽状：一根轴两边排细叶 */
const comb: Blade = (u, v) => (u < 0 || u > 1 ? -1 : Math.max(0.018 - Math.abs(v), Math.min(0.24 * Math.sin(Math.PI * u ** 0.7) - Math.abs(v), 0.5 * Math.abs(Math.sin((u - Math.abs(v) * 0.5) * 40)) * 0.05 - 0.008)))
const disc: Blade = (u, v) => 0.5 - Math.hypot(u - 0.5, v)

interface Leaf { readonly x: number; readonly y: number; readonly turn: number; readonly longM: number; readonly shade: number; readonly blade: Blade }

/** 一丛叶子：从里往外铺，外面的压在上面、颜色也亮 */
function bunch(seed: number, count: number, longM: number, blade: Blade, spread = 0.36): Leaf[] {
  return Array.from({ length: count }, (_, i) => {
    const share = 1 - i / count, a = i * 2.39996 + chance(seed, i, 1) * 0.9, r = spread * Math.sqrt(share) * (0.86 + 0.28 * chance(seed, i, 2)), own = longM * (0.78 + 0.44 * chance(seed, i, 3)), turn = a + (chance(seed, i, 4) - 0.5) * 1.3
    // 从叶柄画起，叶子才会朝外伸
    return { x: 0.5 + Math.cos(a) * r - Math.cos(turn) * own * 0.4, y: 0.5 + Math.sin(a) * r - Math.sin(turn) * own * 0.4, turn, longM: own, shade: 0.35 + 0.65 * chance(seed, i, 5) * (0.5 + 0.5 * i / count) + 0.1, blade }
  })
}
/** 一根小枝上对生的小叶 */
function sprigs(seed: number, count: number, pairs: number, longM: number, blade: Blade): Leaf[] {
  return Array.from({ length: count }, (_, i) => {
    const turn = i / count * 2 * Math.PI + chance(seed, i, 1) * 0.7, stemM = 0.36 + 0.1 * chance(seed, i, 2), shade = 0.4 + 0.6 * chance(seed, i, 3)
    return Array.from({ length: pairs * 2 }, (_, k) => {
      const along = (0.12 + 0.88 * Math.floor(k / 2) / pairs) * stemM, side = k % 2 ? 1 : -1
      return { x: 0.5 + Math.cos(turn) * along, y: 0.5 + Math.sin(turn) * along, turn: turn + side * 0.95, longM, shade: shade * (0.8 + 0.2 * chance(seed, i * 40 + k, 4)), blade }
    })
  }).flat()
}
/** 从上往下垂的枝条 */
const strands = (seed: number, count: number): Leaf[] => Array.from({ length: count }, (_, i) => {
  const x = 0.1 + 0.8 * (i + chance(seed, i, 1)) / count, bend = (chance(seed, i, 2) - 0.5) * 0.12, low = 0.05 + 0.32 * chance(seed, i, 3), n = 22
  return Array.from({ length: n }, (_, k) => { const t = k / n; return { x: x + bend * t * t, y: 0.95 - (0.95 - low) * t, turn: -Math.PI / 2 + (k % 2 ? 0.5 : -0.5), longM: 0.095, shade: 0.45 + 0.5 * chance(seed, i, 4) + 0.1 * (k % 2), blade: oval(0.13) } })
}).flat()
/** 从下往上长的草和芦苇 */
const blades = (seed: number, count: number): Leaf[] => Array.from({ length: count }, (_, i) => {
  const x = 0.16 + 0.68 * chance(seed, i, 1)
  return { x, y: 0.03, turn: Math.PI / 2 - (x - 0.5) * 0.9 + (chance(seed, i, 2) - 0.5) * 0.3, longM: 0.55 + 0.38 * chance(seed, i, 3), shade: 0.4 + 0.6 * chance(seed, i, 4), blade: oval(0.028, 0.7) }
})
/** 铺满一格，边上参差 */
const mat = (seed: number, side: number, longM: number, blade: Blade): Leaf[] => Array.from({ length: side * side }, (_, i) => ({
  x: 0.04 + 0.86 * ((i % side) + chance(seed, i, 1)) / side, y: 0.04 + 0.86 * (Math.floor(i / side) + chance(seed, i, 2)) / side, turn: chance(seed, i, 3) * 2 * Math.PI, longM: longM * (0.8 + 0.4 * chance(seed, i, 4)), shade: 0.25 + 0.75 * chance(seed, i, 5), blade,
}))

const flowers = (seed: number): Leaf[] => [...mat(seed, 9, 0.12, oval(0.2)).map((leaf) => ({ ...leaf, shade: leaf.shade * 0.22 })), ...mat(seed + 1, 7, 0.115, palm(5, 0.42))]
/** 直线的东西当成很长的一片叶子 */
const rod = (ax: number, ay: number, bx: number, by: number, halfM: number, shade = 0.8): Leaf => { const longM = Math.hypot(bx - ax, by - ay); return { x: ax, y: ay, turn: Math.atan2(by - ay, bx - ax), longM, shade, blade: (u, v) => Math.min(halfM / longM - Math.abs(v), u, 1 - u) } }
const ring = (x: number, y: number, r: number, halfM: number): Leaf => ({ x: x - r, y, turn: 0, longM: r * 2, shade: 0.3, blade: (u, v) => halfM / (r * 2) - Math.abs(Math.hypot(u - 0.5, v) - 0.5 + halfM / (r * 2)) })
const bars = (): Leaf[] => [rod(0, 0.93, 1, 0.93, 0.03), rod(0, 0.08, 1, 0.08, 0.03), ...Array.from({ length: 8 }, (_, i) => rod((i + 0.5) / 8, 0.02, (i + 0.5) / 8, 0.98, 0.02))]
const bike = (): Leaf[] => [ring(0.23, 0.27, 0.2, 0.021), ring(0.77, 0.27, 0.2, 0.021), rod(0.23, 0.27, 0.36, 0.6, 0.018), rod(0.36, 0.58, 0.68, 0.6, 0.02), rod(0.36, 0.58, 0.48, 0.25, 0.02), rod(0.48, 0.25, 0.68, 0.6, 0.02), rod(0.77, 0.27, 0.66, 0.76, 0.018), rod(0.23, 0.27, 0.48, 0.25, 0.018), rod(0.34, 0.58, 0.32, 0.7, 0.018), rod(0.24, 0.71, 0.42, 0.72, 0.03, 0.15), rod(0.58, 0.77, 0.72, 0.79, 0.022, 0.15)]

/** 一丛光枝：从底边当中长出来，一分三、再分三 */
const twigs = (x = 0.5, y = 0.05, turn = Math.PI / 2, long = 0.36, left = 3): Leaf[] => {
  const tx = x + Math.cos(turn) * long, ty = y + Math.sin(turn) * long
  return [rod(x, y, tx, ty, 0.004 + left * 0.0025, 0.3 + 0.2 * left), ...(left === 0 ? [] : [-0.62, 0.08, 0.7].flatMap((bend, i) => twigs(x + (tx - x) * (0.62 + i * 0.19), y + (ty - y) * (0.62 + i * 0.19), turn + bend, long * 0.66, left - 1)))]
}

const LEAVES_OF: readonly (readonly [tile: number, leaves: () => Leaf[]])[] = [
  [TILE.plane, () => bunch(1, 46, 0.23, palm(5, 0.45))], [TILE.camphor, () => bunch(2, 90, 0.17, oval(0.2))], [TILE.ginkgo, () => bunch(3, 78, 0.125, fan)], [TILE.metasequoia, () => bunch(4, 30, 0.36, comb, 0.3)],
  [TILE.goldenrain, () => sprigs(5, 9, 6, 0.125, oval(0.2))], [TILE.magnolia, () => bunch(6, 48, 0.25, oval(0.19))], [TILE.cherry, () => bunch(7, 78, 0.16, oval(0.23, 0.8))], [TILE.willow, () => strands(8, 11)],
  [TILE.mass, () => HERE.snow !== undefined ? twigs() : bunch(9, 170, 0.1, oval(0.27), 0.4)], [TILE.hedge, () => mat(10, 17, 0.12, oval(0.26))], [TILE.ivy, () => mat(11, 12, 0.15, palm(3, 0.36))], [TILE.fatsia, () => bunch(12, 13, 0.42, palm(8, 0.6), 0.3)],
  [TILE.reed, () => blades(13, 34)], [TILE.flower, () => flowers(14)], [TILE.bars, bars], [TILE.bike, bike],
]

/** 逐格画，每格一步。画完返回整张 RG 图 */
export function* leafPixels(): Generator<void, Uint8Array<ArrayBuffer>> {
  const data = new Uint8Array(ATLAS_PX * ATLAS_PX * 2)
  for (const [tile, leaves] of LEAVES_OF) {
    const near = new Float32Array(TILE_PX * TILE_PX).fill(-1)
    for (const leaf of leaves()) stamp(data, near, tile, leaf)
    yield
  }
  return data
}
const SOFT = 9
function stamp(data: Uint8Array, near: Float32Array, tile: number, { x, y, turn, longM, shade, blade }: Leaf): void {
  const c = Math.cos(turn), s = Math.sin(turn), reach = longM * 1.05 + 0.03, clip = (v: number) => Math.max(0, Math.min(TILE_PX - 1, Math.round(v * TILE_PX)))
  const isOpenTile = tile === TILE.bars, left = (tile % ATLAS_TILES) * TILE_PX, top = Math.floor(tile / ATLAS_TILES) * TILE_PX
  for (let j = clip(y - reach); j <= clip(y + reach); j++) for (let i = clip(x - reach); i <= clip(x + reach); i++) {
    const px = (i + 0.5) / TILE_PX, py = (j + 0.5) / TILE_PX, u = ((px - x) * c + (py - y) * s) / longM, v = ((py - y) * c - (px - x) * s) / longM
    const rim = isOpenTile ? 1 : Math.min(px, py, 1 - px, 1 - py) - EDGE, away = Math.min(blade(u, v) * longM, rim), own = j * TILE_PX + i, at = ((top + j) * ATLAS_PX + left + i) * 2
    if (away > (near[own] ?? -1)) { near[own] = away; data[at] = Math.round(255 * Math.max(0, Math.min(1, 0.5 + away * SOFT))) }
    // 叶脉附近亮一点，叶缘暗一点
    if (away > 0) data[at + 1] = Math.round(255 * Math.max(0, Math.min(1, shade * (0.82 + 0.18 * Math.min(1, away * 50)) + (Math.abs(v) < 0.018 ? 0.08 : 0))))
  }
}

/** 地面的细纹理，四边接得上。R 细石子，G 草叶，B 大小不一的起伏，A 裂纹和石块 */
export const GRAIN_PX = 256
export function* grainPixels(): Generator<void, Uint8Array<ArrayBuffer>> {
  const data = new Uint8Array(GRAIN_PX * GRAIN_PX * 4), wrap = (v: number, n: number) => ((v % n) + n) % n
  const noise = (x: number, y: number, n: number, use: number) => {
    const u = x * n, v = y * n, i = Math.floor(u), j = Math.floor(v), ease = (t: number) => t * t * (3 - 2 * t), a = ease(u - i), b = ease(v - j), at = (p: number, q: number) => chance(wrap(p, n), wrap(q, n), use)
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
  }
  const STONES = 11
  for (let j = 0; j < GRAIN_PX; j++) {
    for (let i = 0; i < GRAIN_PX; i++) {
      const x = (i + 0.5) / GRAIN_PX, y = (j + 0.5) / GRAIN_PX, at = (j * GRAIN_PX + i) * 4
      let first = 9, second = 9
      const cu = Math.floor(x * STONES), cv = Math.floor(y * STONES)
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        const p = cu + a, q = cv + b, d = Math.hypot(p + chance(wrap(p, STONES), wrap(q, STONES), 81) - x * STONES, q + chance(wrap(p, STONES), wrap(q, STONES), 82) - y * STONES)
        if (d < first) { second = first; first = d } else if (d < second) second = d
      }
      data[at] = 255 * (0.62 * chance(i, j, 83) + 0.38 * noise(x, y, 85, 84))
      data[at + 1] = 90 + 40 * noise(x, y, 30, 85)
      data[at + 2] = 255 * (0.5 * noise(x, y, 5, 86) + 0.3 * noise(x, y, 11, 87) + 0.2 * noise(x, y, 27, 88))
      data[at + 3] = 255 * Math.max(0, Math.min(1, (second - first) * 2.4))
    }
    if (j % 24 === 0) yield
  }
  // 一根根草叶，短而朝上，越往尖上越亮
  for (let k = 0; k < 2300; k++) {
    const x = chance(k, 0, 89) * GRAIN_PX, y = chance(k, 1, 89) * GRAIN_PX, lean = (chance(k, 2, 89) - 0.5) * 0.9, longPx = 7 + 11 * chance(k, 3, 89), light = 70 + 150 * chance(k, 4, 89)
    for (let t = 0; t < longPx; t++) data[(wrap(Math.floor(y + t), GRAIN_PX) * GRAIN_PX + wrap(Math.floor(x + lean * t), GRAIN_PX)) * 4 + 1] = light * (0.55 + 0.45 * t / longPx)
    if (k % 800 === 0) yield
  }
  return data
}
