import type { StreetTile, StreetTiles } from '../line/street-tiles.ts'
import type { CityMask } from '../line/shanghai-mask.ts'
import { TILE_M } from '../line/street-tiles-codec.ts'
import { isWithin, type Ring } from './building-shape.ts'
import type { Body } from './building-body.ts'

// 示意的楼给真的让地方：楼画全了的片区整片让，只有零星几栋的，压着真楼和真路的那几栋让。

const CELL_M = 5, SIDE = TILE_M / CELL_M
/** 路边的人行道 */
const WALK_M = 3
const marks = new WeakMap<StreetTile, Uint8Array>()

/** 这几样真的用地上不长楼 */
const BARE: ReadonlySet<string> = new Set(['water', 'pitch', 'railway', 'plaza', 'park', 'garden'])
/** 一格里哪些小块被真楼、真路、水面和球场占了 */
function marksOf(tile: StreetTile): Uint8Array {
  const known = marks.get(tile)
  if (known) return known
  const own = new Uint8Array(SIDE * SIDE), [west, north] = tile.box
  const mark = (x: number, z: number): void => { const i = Math.floor((x - west) / CELL_M), j = Math.floor((z - north) / CELL_M); if (i >= 0 && j >= 0 && i < SIDE && j < SIDE) own[j * SIDE + i] = 1 }
  const along = (a: { x: number; z: number }, b: { x: number; z: number }, halfM: number): void => {
    const long = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(long / CELL_M * 1.4)), sx = -(b.z - a.z) / (long || 1), sz = (b.x - a.x) / (long || 1), k = Math.ceil(halfM / CELL_M * 1.4)
    for (let i = 0; i <= n; i++) for (let j = -k; j <= k; j++) { const by = k === 0 ? 0 : j / k * halfM; mark(a.x + (b.x - a.x) * i / n + sx * by, a.z + (b.z - a.z) * i / n + sz * by) }
  }
  const fill = (ring: Ring): void => {
    ring.forEach((a, i) => { along(a, ring[(i + 1) % ring.length] ?? a, 0) })
    const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z)
    for (let x = Math.min(...xs) + CELL_M / 2; x < Math.max(...xs); x += CELL_M) for (let z = Math.min(...zs) + CELL_M / 2; z < Math.max(...zs); z += CELL_M) if (isWithin(ring, { x, z })) mark(x, z)
  }
  for (const { ring } of tile.buildings) fill(ring)
  for (const { ring, kind } of tile.areas) if (BARE.has(kind)) fill(ring)
  for (const { points, widthM, tunnel, bridge } of tile.roads) if (!tunnel && !bridge) points.forEach((b, i) => { const a = points[i - 1]; if (a) along(a, b, widthM / 2 + WALK_M) })
  marks.set(tile, own)
  return own
}
export const samples = (ring: Ring) => ring.flatMap((a, i) => { const b = ring[(i + 1) % ring.length] ?? a, n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 6)); return Array.from({ length: n }, (_, k) => ({ x: a.x + (b.x - a.x) * k / n, z: a.z + (b.z - a.z) * k / n })) })

/** 真楼里不画的：压着露天轨道的（多半是高架站房，游戏自己画站台，不然车从屋顶里穿出来），和地标占着同一处的。遮罩里地标的占地有的记作 landmark，有的记作 water */
const HELD: ReadonlySet<string> = new Set(['landmark', 'water'])
export function clearOf(mask: Pick<CityMask, 'coverAt'>): (body: Body) => boolean {
  return ({ x, z, outer }) => {
    if (HELD.has(mask.coverAt(x, z))) return false
    const seen = samples(outer).map((p) => mask.coverAt(p.x, p.z, 2))
    return !seen.includes('track') && seen.filter((cover) => HELD.has(cover)).length < seen.length * 0.3
  }
}

/** loaded 是已经读好的几格。没读好的地方照样画示意的，不留空地 */
export function takenBy(tiles: StreetTiles, loaded: readonly StreetTile[]): (body: Body) => boolean {
  const byKey = new Map(loaded.map((tile) => [`${Math.floor(tile.box[0] / TILE_M)},${Math.floor(tile.box[1] / TILE_M)}`, tile])), tileAt = (x: number, z: number) => byKey.get(`${Math.floor(x / TILE_M)},${Math.floor(z / TILE_M)}`)
  return ({ x, z, outer }) => {
    if (tileAt(x, z) && tiles.covers(x, z)) return true
    return [{ x, z }, ...samples(outer)].some((p) => { const tile = tileAt(p.x, p.z); return tile !== undefined && marksOf(tile)[Math.floor((p.z - tile.box[1]) / CELL_M) * SIDE + Math.floor((p.x - tile.box[0]) / CELL_M)] === 1 })
  }
}
