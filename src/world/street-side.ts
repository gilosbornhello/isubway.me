import type { StreetTile } from '../line/street-tiles.ts'
import type { Flat } from './city-geometry.ts'
import { IS_LEFT } from './city-style.ts'
import type { Paving } from './street-paint.ts'

// 车靠哪边走。跟着这座城 pack.json 的 roadSide，见 city-style.ts。

/**
 * 路、路口、灯、车和人全按靠右行算。靠左行的城把南北翻过来算，算好了再翻回去，左右就都对调了，路口的去向、箭头和灯也一起对。
 * 靠右行的原样还回去。
 */
export const turned = <T extends Flat>(own: T): T => (IS_LEFT ? { ...own, z: -own.z, ...('turnRad' in own && typeof own.turnRad === 'number' && { turnRad: -own.turnRad }), isTurned: true } : own)
export const turnedAll = <T extends Flat>(list: readonly T[]): readonly T[] => (IS_LEFT ? list.map(turned) : list)
/** 折线：路、示意街道 */
export const turnedLines = <T extends { readonly points: readonly Flat[] }>(list: readonly T[]): readonly T[] => (IS_LEFT ? list.map((own) => ({ ...own, points: turnedAll(own.points) })) : list)
/** 只翻路网和街具用得到的几样；楼、水面和树照原来的一面看。一块翻一次，存着 */
const kept = new WeakMap<StreetTile, StreetTile>()
export function turnedTile(tile: StreetTile): StreetTile {
  if (!IS_LEFT) return tile
  let own = kept.get(tile)
  if (!own) kept.set(tile, own = { ...tile, roads: [...turnedLines(tile.roads)], spots: tile.spots.map((spot) => ({ ...spot, at: turned(spot.at) })), areas: tile.areas.filter(({ kind }) => kind === 'parking').map((area) => ({ ...area, ring: turnedAll(area.ring) })) })
  return own
}
/** 路面算好以后翻回去：点翻了，三角形的次序也要倒 */
export function turnPaving({ geometry, chunks }: Paving): Paving {
  if (!IS_LEFT) return { geometry, chunks }
  const at = geometry.getAttribute('position').array, index = geometry.index?.array ?? []
  for (let i = 2; i < at.length; i += 3) at[i] = -(at[i] ?? 0)
  for (let i = 0; i < index.length; i += 3) { const a = index[i] ?? 0; index[i] = index[i + 1] ?? 0; index[i + 1] = a }
  return { geometry, chunks: chunks.map((own) => ({ ...own, z: -own.z })) }
}
