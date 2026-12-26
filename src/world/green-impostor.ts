import { ATLAS_PX, ATLAS_TILES, TILE_PX } from './green-leaves.ts'
import { BARK, type Quad } from './green-shapes.ts'
import { FORMS, kindOf } from './green-species.ts'

// 远处的树：把近看的那一棵从四个高度各画一张小图，远了就贴一张对着镜头的面。
// 用同一份枝叶在内存里画，不碰显卡，所以每次、每台机器都一样；太阳高度的那一张同时当地上的树影。

export const CELL_PX = 80, COLUMNS = 8, ROWS = FORMS * 4 / COLUMNS
export const SHEET = { width: CELL_PX * COLUMNS, height: CELL_PX * ROWS } as const
/** 四个高度角，弧度。第三个是太阳的高度，由调用方给 */
export const elevations = (sunRad: number): readonly [number, number, number, number] => [0.07, 0.42, sunRad, 1.3]
/** 一格画多大一块地方：从哪个高度看都装得下 */
export const spanOf = (form: number): number => { const { heightM, crownM } = kindOf(form); return Math.hypot(heightM, crownM) * 1.06 }

/** 叶簇缩小四倍以后的盖住多少和深浅 */
interface Small { readonly px: number; readonly cover: Float32Array; readonly shade: Float32Array }
function shrunk(leaves: Uint8Array): Small {
  const px = ATLAS_PX / 4, cover = new Float32Array(px * px), shade = new Float32Array(px * px)
  for (let j = 0; j < ATLAS_PX; j++) for (let i = 0; i < ATLAS_PX; i++) {
    const from = (j * ATLAS_PX + i) * 2, to = (j >> 2) * px + (i >> 2)
    if ((leaves[from] ?? 0) > 127) { cover[to] = (cover[to] ?? 0) + 1 / 16; shade[to] = (shade[to] ?? 0) + (leaves[from + 1] ?? 0) / 255 / 16 }
  }
  return { px, cover, shade }
}

/** RGBA：法线的左右、上下，深浅（0.12 以下是树皮），盖住多少 */
export function* impostorPixels(trees: readonly (readonly Quad[])[], leaves: Uint8Array, sunRad: number): Generator<void, Uint8Array<ArrayBuffer>> {
  const { width, height } = SHEET, data = new Uint8Array(width * height * 4), small = shrunk(leaves), angles = elevations(sunRad)
  yield
  for (const [form, quads] of trees.entries()) for (const [k, angle] of angles.entries()) {
    const cell = form * 4 + k
    draw(quads, small, angle, { heightM: kindOf(form).heightM, spanM: spanOf(form) }, data, (cell % COLUMNS) * CELL_PX, Math.floor(cell / COLUMNS) * CELL_PX)
    yield
  }
  return data
}

function draw(quads: readonly Quad[], { px, cover, shade }: Small, angle: number, { heightM, spanM }: { readonly heightM: number; readonly spanM: number }, data: Uint8Array, left: number, top: number): void {
  const c = Math.cos(angle), s = Math.sin(angle), n = CELL_PX, near = new Float32Array(n * n).fill(-Infinity), own = new Float32Array(n * n * 3), tilePx = TILE_PX / 4
  for (const { at, normals: [normal], shade: dark, mat } of quads) {
    // 从 +z 上方看：右是 +x，上是 (0, cos, -sin)
    const seen = at.map(([x, y, z]) => ({ x: (x / spanM + 0.5) * n, y: (((y - heightM / 2) * c - z * s) / spanM + 0.5) * n, d: (y - heightM / 2) * s + z * c }))
    const facing = normal[2] * c + normal[1] * s, up = normal[1] * c - normal[2] * s, isBark = mat === BARK, tile = isBark ? 0 : mat % 16, tx = (tile % ATLAS_TILES) * tilePx, ty = Math.floor(tile / ATLAS_TILES) * tilePx
    for (const [ia, ib, ic] of [[0, 1, 2], [0, 2, 3]] as const) {
      const a = seen[ia], b = seen[ib], e = seen[ic]
      if (!a || !b || !e) continue
      const area = (b.x - a.x) * (e.y - a.y) - (e.x - a.x) * (b.y - a.y)
      if (Math.abs(area) < 1e-6) continue
      const [ua, va, ub, vb, ue, ve] = ia === 0 && ib === 1 ? [0, 0, 1, 0, 1, 1] : [0, 0, 1, 1, 0, 1]
      // 树枝细得不到一个像素，也至少画一个
      const spare = isBark ? 0.35 : 0, x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, e.x) - spare)), x1 = Math.min(n - 1, Math.floor(Math.max(a.x, b.x, e.x) + spare)), y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, e.y))), y1 = Math.min(n - 1, Math.floor(Math.max(a.y, b.y, e.y)))
      const slack = isBark ? -0.25 : 0
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px2 = x + 0.5, py = y + 0.5, wb = ((px2 - a.x) * (e.y - a.y) - (e.x - a.x) * (py - a.y)) / area, we = ((b.x - a.x) * (py - a.y) - (px2 - a.x) * (b.y - a.y)) / area, wa = 1 - wb - we
        if (wa < slack || wb < slack || we < slack) continue
        const i = y * n + x, d = a.d * wa + b.d * wb + e.d * we
        if (d <= (near[i] ?? 0)) continue
        let tone = 0.05 + 0.05 * dark
        if (!isBark) {
          const u = Math.min(tilePx - 1, Math.floor((ua * wa + ub * wb + ue * we) * tilePx)), v = Math.min(tilePx - 1, Math.floor((va * wa + vb * wb + ve * we) * tilePx)), t = (ty + v) * px + tx + u, full = cover[t] ?? 0
          if (full < 0.45) continue
          tone = 0.16 + 0.84 * dark * (0.62 + 0.5 * (shade[t] ?? 0) / full)
        }
        near[i] = d
        own.set([normal[0], up, Math.min(1, tone)], i * 3)
        if (facing < -0.4) own[i * 3 + 2] = Math.min(1, tone) * 0.9
      }
    }
  }
  write(near, own, data, left, top)
}

/** 边上的空格也填上邻居的颜色，缩小时不会渗进黑边；盖住多少取周围九格，边缘才柔和 */
function write(near: Float32Array, own: Float32Array, data: Uint8Array, left: number, top: number): void {
  const n = CELL_PX, isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && (near[y * n + x] ?? -Infinity) > -Infinity
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const to = ((top + y) * SHEET.width + left + x) * 4, sum = [0, 0, 0]
    let full = 0, weight = 0
    const reach = isIn(x, y) ? 1 : 4
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      if (!isIn(x + dx, y + dy)) continue
      const from = ((y + dy) * n + x + dx) * 3, w = isIn(x, y) ? (dx === 0 && dy === 0 ? 1 : 0) : 1 / (dx * dx + dy * dy)
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) full += dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1
      weight += w
      for (const k of [0, 1, 2]) sum[k] = (sum[k] ?? 0) + (own[from + k] ?? 0) * w
    }
    const [nx = 0, ny = 0, tone = 0.6] = weight > 0 ? sum.map((v) => v / weight) : [0, 0, 0.6]
    data[to] = Math.round(127.5 + 127.5 * Math.max(-1, Math.min(1, nx)))
    data[to + 1] = Math.round(127.5 + 127.5 * Math.max(-1, Math.min(1, ny)))
    data[to + 2] = Math.round(255 * tone)
    data[to + 3] = x === 0 || y === 0 || x === n - 1 || y === n - 1 ? 0 : Math.round(255 * full / 16)
  }
}
