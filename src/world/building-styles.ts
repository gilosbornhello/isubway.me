import type { BuildingUse } from './building-body.ts'
import type { RoofKind } from './building-shape.ts'
import type { BuildingType } from '../line/street-style.ts'
import { inkOf } from './city-style.ts'

// 各类楼的样子：开间、层高、窗、阳台、颜色、屋顶。全是示意，按上海常见的做法定，不代表任何一栋真实的楼。
// 同一小区共用一组大的选择，每栋再偏一点。

export const STYLES = ['lane', 'slab', 'tower', 'office', 'shop', 'mall', 'school', 'hospital', 'works', 'house', 'station', 'crown', 'public'] as const
export type Style = typeof STYLES[number]
type Rgb = readonly [number, number, number]
export interface Look {
  readonly style: Style
  readonly bayM: number; readonly storeyM: number; /** 底层另算多高，0 是和楼上一样 */ readonly groundM: number
  readonly wall: Rgb; readonly trim: Rgb; readonly roof: Rgb
  /** 窗占开间几成、窗台占层高几成、窗高几成、凹进多深 */
  readonly wide: number; readonly sill: number; readonly tall: number; readonly recessM: number
  /** 每几个开间一组阳台、一组占几间、从第几间数起；0 是没有 */
  readonly period: number; readonly span: number; readonly phase: number; /** 封了几成 */ readonly closed: number
  /** 挂空调外机的窗占几成 */ readonly cooled: number
  readonly parapetM: number; readonly hasShops: boolean; readonly wear: number; /** 夜里亮几成 */ readonly lit: number
  readonly roofKind: RoofKind
  /** 照这座城自己的资料来的，墙上和屋顶上装什么也在里面。上海没有 */ readonly own?: BuildingType
}

const styleOf: Readonly<Record<BuildingUse, Style | null>> = { house: 'house', lane: 'lane', slab: 'slab', tower: 'tower', office: 'office', shop: 'shop', mall: 'mall', school: 'school', hospital: 'hospital', works: 'works', station: 'station', public: 'public', shed: 'works', crown: 'crown', other: null }
/** 不知道用途的，按高矮和大小归到相近的一类 */
export function styleFor(use: BuildingUse, heightM: number, planM2: number, pick: number): Style {
  const own = styleOf[use]
  // 资料里的用途说的是谁在用，不是长什么样：几十层的「店」是写字楼，六层的「平房」是工房
  if (own === 'slab' || own === 'house' || own === 'lane') return heightM > 34 ? 'tower' : heightM > 15 ? 'slab' : own
  if (own === 'shop') return heightM > 45 ? 'office' : heightM > 24 ? 'tower' : own
  if (own === 'mall' || own === 'public' || own === 'school' || own === 'hospital') return heightM > 60 ? 'office' : own
  if (own) return own
  if (heightM > 62) return pick < 0.45 ? 'tower' : 'office'
  if (heightM > 31) return 'tower'
  if (planM2 > 1800) return pick < 0.5 ? 'public' : 'mall'
  return heightM < 12 ? (planM2 < 130 ? 'house' : 'lane') : 'slab'
}

const hex = (value: number): Rgb => [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255]
/** 墙的颜色，几种常见的：涂料、面砖、清水砖 */
const WALLS: Readonly<Record<Style, readonly number[]>> = {
  lane: [0xb98468, 0xa98d78, 0xd8c6aa, 0xc9b294, 0x9f8f80, 0xc08d72], slab: [0xe3d6bd, 0xd9cfc0, 0xe2c9ae, 0xcfcabd, 0xd3b59a, 0xdcd9cd, 0xe5d3a9], tower: [0xdccfb9, 0xcbbca6, 0xc9a68b, 0xd9d6cd, 0xb9a18d, 0xe4d8c4, 0xb5b3ac],
  office: [0x93a8b0, 0x9fb4b9, 0xa9b3b3, 0xc3b9a7, 0x8aa0a4, 0xb4bcbd], shop: [0xddcdb0, 0xcdb79a, 0xb98a72, 0xd8d3c7, 0xc8c0b2], mall: [0xd9d1c1, 0xc7b7a1, 0xcfcfc9, 0xb7a591], school: [0xe0cdab, 0xc78f73, 0xe8dfcc, 0xd8a98a],
  hospital: [0xe9e6dc, 0xdcdcd4, 0xe3d9c6], works: [0xd9d8cf, 0xc3cdd2, 0xcfc9b8, 0xb9c4bf], house: [0xebe7dc, 0xe6ddc8, 0xded2bd, 0xd2b49c], station: [0xcfd3d2, 0xdad6cb], crown: [0xd2cfc6, 0xc4c0b6], public: [0xd8cdb8, 0xc3b29b, 0xcfd2cf, 0xb99a80],
}
const TRIMS: Readonly<Record<Style, readonly number[]>> = {
  lane: [0x6d4a3c, 0x54626a, 0xe4dcca], slab: [0xf1eee4, 0xc9a184, 0xb4bdb8, 0xe9dfca], tower: [0xf2eee4, 0xa88c78, 0x8f979a, 0xeadfcd], office: [0xe5e8e6, 0x6f7a7e, 0xd2cfc5], shop: [0xefe9db, 0x7b6455], mall: [0xf0ebdf, 0x8d7d6b],
  school: [0xf4efe2, 0xa95f48], hospital: [0x9fc0c0, 0xb8cad2], works: [0x5f86a0, 0x7a9488, 0xa9615a], house: [0x8b7e6e, 0xc9beaa], station: [0x9aa7ab, 0xb7bfbf], crown: [0xe2dfd6, 0xa9aba7], public: [0xefe7d8, 0x8b7a67],
}
const TILES = [0x9c5a49, 0x8a4f43, 0xa66a52, 0x66696b, 0x74706b], DARK_TILES = [0x5a5f62, 0x676a6b, 0x84544a], DECKS = [0xb9b6ad, 0xa9a7a0, 0xc2bbaf, 0x9ea39f, 0xb7aea0], METALS = [0x8fa6b3, 0xb9bcb8, 0xa5b4ad, 0xb06d5e]

interface Base { readonly bayM: number; readonly storeyM: number; readonly groundM: number; readonly wide: number; readonly sill: number; readonly tall: number; readonly recessM: number; readonly cooled: number; readonly lit: number; readonly parapetM: number }
const BASES: Readonly<Record<Style, Base>> = {
  lane: { bayM: 3.6, storeyM: 3.2, groundM: 0, wide: 0.34, sill: 0.27, tall: 0.5, recessM: 0.16, cooled: 0.4, lit: 0.42, parapetM: 0.5 },
  slab: { bayM: 3.3, storeyM: 2.85, groundM: 0, wide: 0.5, sill: 0.31, tall: 0.5, recessM: 0.14, cooled: 0.6, lit: 0.46, parapetM: 0.9 },
  tower: { bayM: 3.5, storeyM: 2.95, groundM: 4.2, wide: 0.52, sill: 0.25, tall: 0.56, recessM: 0.2, cooled: 0.42, lit: 0.44, parapetM: 1.2 },
  office: { bayM: 1.6, storeyM: 3.9, groundM: 6, wide: 0.95, sill: 0.24, tall: 0.74, recessM: 0.12, cooled: 0, lit: 0.4, parapetM: 1.5 },
  shop: { bayM: 3.6, storeyM: 3.3, groundM: 4.1, wide: 0.54, sill: 0.28, tall: 0.5, recessM: 0.14, cooled: 0.5, lit: 0.4, parapetM: 0.8 },
  mall: { bayM: 8.4, storeyM: 5, groundM: 5.2, wide: 0.7, sill: 0.2, tall: 0.42, recessM: 0.3, cooled: 0, lit: 0.55, parapetM: 1.3 },
  school: { bayM: 3, storeyM: 3.6, groundM: 0, wide: 0.74, sill: 0.26, tall: 0.56, recessM: 0.28, cooled: 0.3, lit: 0.12, parapetM: 1.1 },
  hospital: { bayM: 3.6, storeyM: 3.8, groundM: 4.6, wide: 0.8, sill: 0.27, tall: 0.46, recessM: 0.18, cooled: 0, lit: 0.66, parapetM: 1.2 },
  works: { bayM: 6, storeyM: 7, groundM: 0, wide: 0.6, sill: 0.62, tall: 0.22, recessM: 0.1, cooled: 0, lit: 0.3, parapetM: 0.4 },
  house: { bayM: 3.4, storeyM: 3, groundM: 0, wide: 0.42, sill: 0.3, tall: 0.48, recessM: 0.16, cooled: 0.4, lit: 0.5, parapetM: 0.4 },
  station: { bayM: 4, storeyM: 5, groundM: 0, wide: 0.86, sill: 0.16, tall: 0.62, recessM: 0.16, cooled: 0, lit: 0.9, parapetM: 0.8 },
  crown: { bayM: 3, storeyM: 3.4, groundM: 0, wide: 0.3, sill: 0.35, tall: 0.3, recessM: 0.1, cooled: 0, lit: 0.08, parapetM: 0.4 },
  public: { bayM: 3.6, storeyM: 4, groundM: 4.6, wide: 0.62, sill: 0.2, tall: 0.6, recessM: 0.32, cooled: 0.08, lit: 0.3, parapetM: 1 },
}

const from = <T>(list: readonly T[], share: number): T => list[Math.min(list.length - 1, Math.floor(share * list.length))] as T // 各表都不空
const mixed = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
/** 旧画面是浅而柔的，颜色往上提一点才接得上 */
const soft = (value: number): Rgb => mixed(hex(value), [0.93, 0.92, 0.9], 0.16)

const isIn = ({ within }: BuildingType, x: number, z: number): boolean => !within || within.some(([atX, atZ, reachM]) => Math.hypot(atX - x, atZ - z) < reachM)
/** 这一片远处示意的楼最高多少：宫殿里不会冒出高楼 */
export const farMostM = (types: readonly BuildingType[], x: number, z: number): number => types.reduce((least, type) => (type.farMostM !== undefined && type.farMostM < least && isIn(type, x, z) ? type.farMostM : least), Infinity)

/** 照这座城自己的资料：先按用途和高度挑一类，同一片多半相同 */
export function lookHere({ types }: { readonly types: readonly BuildingType[] }, use: BuildingUse, heightM: number, isPitchable: boolean, estate: (use: number) => number, own: (use: number) => number, { x, z, planM2, wholeDeepM, deepM, isWhole, isAtStreet }: { readonly wholeDeepM: number; readonly x: number; readonly z: number; readonly planM2: number; /** 做得成坡屋顶的外形有多深，做不成的是无穷大 */ readonly deepM: number; /** 每栋都得有一类；只写了几类的城，剩下的照上海 */ readonly isWhole: boolean; readonly isAtStreet: () => boolean }): Look | null {
  const near = types.filter((type) => { const { uses, heightM: [low, high], planM2: [least, most] = [0, Infinity], deepM: [thin, thick] = [0, Infinity], atStreet } = type; return uses.includes(use) && heightM >= low && heightM < high && planM2 >= least && planM2 < most && wholeDeepM >= thin && wholeDeepM < thick && isIn(type, x, z) && (!atStreet || isAtStreet()) }), only = near.filter(({ alone }) => alone), fits = only.length > 0 ? only : near
  // 矮的楼一片一片像，高楼各是各的
  let left = (heightM < 30 && own(16) < 0.6 ? estate : own)(20) * Math.max(isWhole ? 0 : 1, fits.reduce((sum, { share }) => sum + share, 0))
  const type = fits.find(({ share }) => (left -= share) < 0) ?? (isWhole ? types[0] : null)
  if (!type) return null // 各种用途和高度都有，由 street-style-check.ts 查
  const groundM = heightM < type.groundM * 1.6 ? 0 : type.groundM, upperM = heightM - groundM, shade = 0.94 + 0.12 * own(2), top = isPitchable || deepM < (type.pitchDeepM ?? 0) ? from(type.tops, own(5)) : 'flat', wall = hex(inkOf(from(type.walls, own(1))))
  return {
    ...type, style: type.draw as Style, own: type, hasShops: type.shops, roofKind: top, groundM, storeyM: upperM / Math.max(1, Math.round(upperM / type.storeyM)), wall: [wall[0] * shade, wall[1] * shade, wall[2] * shade], trim: hex(inkOf(from(type.trims, own(9)))), roof: hex(inkOf(from(type.roofs, own(6)))),
    period: 0, span: 1, phase: 0, closed: 0, cooled: 0, parapetM: top === 'flat' ? type.parapetM : 0,
  }
}

/** estate 是同一小区共有的，own 是这一栋自己的，都按用途给 0 至 1 */
export function lookOf(style: Style, heightM: number, isPitchable: boolean, estate: (use: number) => number, own: (use: number) => number): Look {
  const base = BASES[style], isHome = style === 'slab' || style === 'tower', isLow = heightM < 25, hasShops = style === 'shop' || (style === 'tower' && estate(8) < 0.3)
  const groundM = heightM < base.groundM * 1.6 && style !== 'shop' ? 0 : base.groundM, upperM = Math.max(1, heightM - groundM), storeys = Math.max(1, Math.round(upperM / base.storeyM))
  const wall = mixed(soft(from(WALLS[style], estate(1))), soft(from(WALLS[style], own(1))), 0.18), shade = 0.96 + 0.08 * own(2), wear = Math.min(1, (style === 'lane' || (style === 'slab' && isLow) ? 0.45 : 0.12) + 0.4 * estate(2) + 0.15 * own(3))
  const period = isHome ? (style === 'slab' ? 3 + Math.floor(estate(3) * 2) : 4 + Math.floor(estate(3) * 2)) : 0, span = style === 'tower' && estate(4) < 0.5 ? 2 : 1
  const pitched: RoofKind = !isPitchable ? 'flat' : style === 'lane' ? (own(5) < 0.7 ? 'gable' : 'hip') : style === 'house' ? (estate(5) < 0.6 ? 'gable' : 'hip') : style === 'slab' && isLow ? (estate(5) < 0.42 ? 'hip' : 'flat') : style === 'school' && estate(5) < 0.3 ? 'hip'
    : style === 'works' ? (own(5) < 0.3 ? 'saw' : 'metal') : style === 'station' ? 'metal' : 'flat'
  const roof = pitched === 'metal' || pitched === 'saw' ? from(METALS, own(6)) : pitched !== 'flat' ? from(style === 'house' ? DARK_TILES : TILES, estate(6)) : from(DECKS, own(6))
  return {
    style, hasShops, wear, roofKind: pitched, storeyM: upperM / storeys, groundM, bayM: base.bayM * (0.93 + 0.14 * estate(7)), wall: [wall[0] * shade, wall[1] * shade, wall[2] * shade], trim: soft(from(TRIMS[style], estate(9))), roof: soft(roof),
    wide: base.wide * (0.92 + 0.14 * estate(10)), sill: base.sill, tall: base.tall * (0.94 + 0.1 * estate(11)), recessM: base.recessM,
    period, span, phase: Math.floor(own(12) * 3), closed: style === 'slab' ? (isLow ? 0.35 + 0.6 * estate(12) : 0.3) : style === 'tower' ? (estate(12) < 0.55 ? 0.94 : 0.12) : 0,
    cooled: base.cooled * (0.7 + 0.6 * own(13)), lit: base.lit * (0.8 + 0.4 * own(14)), parapetM: pitched === 'flat' ? base.parapetM * (0.85 + 0.4 * own(15)) : 0,
  }
}
