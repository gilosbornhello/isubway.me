import { KIND_COUNT, LEAF_KINDS, type CityTrees, type FieldLook, type Shares, type Tint, type TreeKind, type WinterLook } from '../line/city-trees.ts'
import { chance } from './city-districts.ts'

// 种什么树、什么颜色。哪座城没给资料就照上海的。下面八种都是上海常见的行道树和庭院树；高矮、冠幅和颜色按常见样子推定，每一棵的位置和树种都是示意。

export const SPECIES = LEAF_KINDS
type Species = (typeof SPECIES)[number]
/** 每种三个体形 */
export const SHAPES = 3
export const FORMS = KIND_COUNT * SHAPES

/** 叶簇贴图里的格子 */
export const TILE = { plane: 0, camphor: 1, ginkgo: 2, metasequoia: 3, goldenrain: 4, magnolia: 5, cherry: 6, willow: 7, mass: 8, hedge: 9, ivy: 10, fatsia: 11, reed: 12, flower: 13, bars: 14, bike: 15 } as const

/** 上海每种树的冠形、大小和树皮。照这么大建模，种的时候再整棵放大缩小 */
type Habit = Omit<TreeKind, 'id' | 'leaf' | 'tint'>
const HABITS: Readonly<Record<Species, Habit>> = {
  plane: { crown: 'spread', heightM: 11.5, crownM: 10, forkAt: 0.27, trunkM: 0.52, leafM: 1.9, bark: [0.7, 0.68, 0.58] },
  camphor: { crown: 'round', heightM: 9.5, crownM: 9, forkAt: 0.25, trunkM: 0.46, leafM: 1.6, bark: [0.4, 0.36, 0.3] },
  ginkgo: { crown: 'column', heightM: 12, crownM: 6.6, forkAt: 0.24, trunkM: 0.36, leafM: 1.35, bark: [0.5, 0.46, 0.41] },
  metasequoia: { crown: 'cone', heightM: 17, crownM: 5.6, forkAt: 0.14, trunkM: 0.42, leafM: 1.5, bark: [0.47, 0.34, 0.26] },
  goldenrain: { crown: 'high', heightM: 9, crownM: 7.4, forkAt: 0.3, trunkM: 0.32, leafM: 1.5, bark: [0.45, 0.41, 0.36] },
  magnolia: { crown: 'oval', heightM: 9.5, crownM: 6.4, forkAt: 0.18, trunkM: 0.34, leafM: 1.35, bark: [0.48, 0.46, 0.42] },
  cherry: { crown: 'umbrella', heightM: 5.6, crownM: 6.6, forkAt: 0.26, trunkM: 0.24, leafM: 1.25, bark: [0.35, 0.26, 0.24] },
  willow: { crown: 'weep', heightM: 9, crownM: 8.6, forkAt: 0.3, trunkM: 0.44, leafM: 1.5, bark: [0.39, 0.35, 0.29] },
}

type Rgb = readonly [number, number, number]
export type Season = 'summer' | 'winter'
/** 叶子多密：1 是满树，0 是光枝 */
interface Foliage { readonly tint: Tint; readonly full: number }

/** 树叶的颜色，次序同 SPECIES。别的城只有夏天 */
const LEAVES: Readonly<Record<Species, Readonly<Record<Season, Foliage>>>> = {
  plane: { summer: { tint: [[0.3, 0.42, 0.2], [0.53, 0.63, 0.31]], full: 1 }, winter: { tint: [[0.5, 0.38, 0.2], [0.7, 0.54, 0.29]], full: 0.3 } },
  camphor: { summer: { tint: [[0.23, 0.36, 0.17], [0.47, 0.59, 0.28]], full: 1 }, winter: { tint: [[0.24, 0.34, 0.17], [0.46, 0.52, 0.26]], full: 0.96 } },
  ginkgo: { summer: { tint: [[0.35, 0.47, 0.21], [0.6, 0.69, 0.35]], full: 1 }, winter: { tint: [[0.78, 0.6, 0.16], [0.93, 0.77, 0.27]], full: 0.42 } },
  metasequoia: { summer: { tint: [[0.29, 0.42, 0.21], [0.51, 0.62, 0.33]], full: 1 }, winter: { tint: [[0.5, 0.29, 0.17], [0.71, 0.43, 0.25]], full: 0.78 } },
  goldenrain: { summer: { tint: [[0.31, 0.44, 0.18], [0.59, 0.65, 0.29]], full: 1 }, winter: { tint: [[0.55, 0.42, 0.24], [0.69, 0.52, 0.32]], full: 0.12 } },
  magnolia: { summer: { tint: [[0.17, 0.29, 0.16], [0.4, 0.51, 0.27]], full: 1 }, winter: { tint: [[0.17, 0.28, 0.16], [0.39, 0.48, 0.27]], full: 1 } },
  cherry: { summer: { tint: [[0.3, 0.4, 0.2], [0.53, 0.59, 0.31]], full: 1 }, winter: { tint: [[0.5, 0.36, 0.28], [0.6, 0.42, 0.32]], full: 0 } },
  willow: { summer: { tint: [[0.38, 0.49, 0.22], [0.62, 0.7, 0.36]], full: 1 }, winter: { tint: [[0.55, 0.52, 0.28], [0.68, 0.63, 0.36]], full: 0.55 } },
}
/** 树以外的颜色，接在八种树后面 */
export const DYE = { hedge: 8, photinia: 9, ivy: 10, fatsia: 11, reed: 12, pink: 13, yellow: 14, violet: 15, iron: 16, paint: 17, bike: 18, white: 19 } as const
const OTHERS: readonly Tint[] = [
  [[0.23, 0.35, 0.16], [0.46, 0.58, 0.27]], [[0.5, 0.2, 0.15], [0.72, 0.35, 0.24]], [[0.21, 0.34, 0.16], [0.43, 0.55, 0.26]], [[0.18, 0.32, 0.16], [0.41, 0.56, 0.27]],
  [[0.43, 0.48, 0.25], [0.68, 0.67, 0.41]], [[0.79, 0.36, 0.47], [0.94, 0.66, 0.71]], [[0.86, 0.63, 0.2], [0.96, 0.82, 0.41]], [[0.44, 0.35, 0.63], [0.7, 0.6, 0.83]],
  [[0.23, 0.26, 0.27], [0.3, 0.33, 0.34]], [[0.3, 0.45, 0.38], [0.36, 0.51, 0.44]], [[0.24, 0.3, 0.37], [0.5, 0.36, 0.3]], [[0.8, 0.8, 0.77], [0.91, 0.9, 0.87]],
]
export const DYES = KIND_COUNT + OTHERS.length

/** 现在的季节，随 plantCity 定。winter 是 12 月到 2 月的样子 */
export let SEASON: Season = 'summer'
/** 冬天花草也枯了，绿篱和常春藤压着雪 */
const FADED: Readonly<Record<number, Tint>> = {
  [DYE.hedge]: [[0.24, 0.27, 0.22], [0.7, 0.73, 0.73]], [DYE.photinia]: [[0.3, 0.24, 0.2], [0.68, 0.66, 0.65]], [DYE.ivy]: [[0.26, 0.25, 0.21], [0.62, 0.62, 0.6]], [DYE.fatsia]: [[0.33, 0.28, 0.23], [0.7, 0.69, 0.68]],
  [DYE.reed]: [[0.52, 0.44, 0.31], [0.78, 0.74, 0.66]], [DYE.pink]: [[0.42, 0.35, 0.29], [0.74, 0.71, 0.68]], [DYE.yellow]: [[0.42, 0.35, 0.29], [0.74, 0.71, 0.68]], [DYE.violet]: [[0.42, 0.35, 0.29], [0.74, 0.71, 0.68]],
}
/** 每种颜色两组数：深色和多密，亮色 */
export function tintsOf(season: Season): number[] {
  const all = [...HERE.kinds.map(({ id, tint, winter }): Foliage => (HERE === SHANGHAI ? LEAVES[id as Species][season] : season === 'winter' && winter ? winter : { tint, full: 1 })), ...OTHERS.map((tint, i): Foliage => ({ tint: (HERE.snow && FADED[i + KIND_COUNT]) || tint, full: 1 }))]
  // 和旁边灰粉的楼配：绿色往灰里收一截，花收得少，漆不收
  const soft = ([r, g, b]: Rgb, i: number): Rgb => { if (i > DYE.violet) return [r, g, b]; const isFlower = g < r || g < b, grey = r * 0.3 + g * 0.59 + b * 0.11, k = isFlower ? 0.24 : 0.34; return [r + (grey - r) * k + 0.025, g + (grey - g) * k + 0.01, b + (grey - b) * k + 0.01] }
  return all.flatMap(({ tint: [dark, bright], full }, i) => [...soft(dark, i), full, ...soft(bright, i), 0])
}
/** 一座城的树和田。wood 是林地，yard 是小区、学校和单位院子 */
export interface Plants { readonly kinds: readonly TreeKind[]; readonly mixes: Readonly<Record<'street' | 'park' | 'water' | 'village' | 'wood' | 'yard', Shares>>; readonly ground: FieldLook; /** 下了雪：没盖住的地方占几成。没有这一项就是没有雪 */ readonly snow?: number }
const PARK: Shares = [['camphor', 0.24], ['metasequoia', 0.2], ['cherry', 0.18], ['ginkgo', 0.13], ['goldenrain', 0.1], ['magnolia', 0.09], ['plane', 0.06]]
export const SHANGHAI: Plants = {
  kinds: SPECIES.map((id) => ({ id, leaf: id, tint: LEAVES[id].summer.tint, ...HABITS[id] })),
  mixes: {
    street: [['plane', 0.4], ['camphor', 0.32], ['ginkgo', 0.13], ['goldenrain', 0.15]], park: PARK, wood: PARK,
    // 水边多种柳树和水杉
    water: [['willow', 0.6], ['metasequoia', 0.4]], yard: [['camphor', 0.42], ['magnolia', 0.16], ['cherry', 0.14], ['goldenrain', 0.14], ['ginkgo', 0.14]],
    village: [['camphor', 0.29], ['plane', 0.24], ['goldenrain', 0.13], ['ginkgo', 0.12], ['magnolia', 0.1], ['metasequoia', 0.06], ['cherry', 0.06]],
  },
  ground: { crops: [[0.22, [0.42, 0.56, 0.27]], [0.2, [0.56, 0.66, 0.36]], [0.18, [0.36, 0.5, 0.31]], [0.16, [0.58, 0.63, 0.38]], [0.12, [0.72, 0.675, 0.42]], [0.12, [0.6, 0.53, 0.4]]], wetShare: 0.07, turf: [[0.365, 0.425, 0.27], [0.59, 0.635, 0.425]] },
}
/** 现在画的这座城。一页只开一座城，搭场景以前定下来，之后不变 */
export let HERE: Plants = SHANGHAI
/** 要冬天而资料里没写冬天的，照夏天画 */
export function plantCity(trees: CityTrees | null, season: Season = 'summer'): void {
  SEASON = 'summer'
  if (!trees) { HERE = SHANGHAI; return }
  const { kinds, mixes: { street, park, water, village } } = trees, winter: WinterLook | undefined = season === 'winter' ? trees.winter : undefined
  if (winter) SEASON = 'winter'
  HERE = { kinds, ground: winter ? { ...winter, wetShare: 0 } : trees.ground, ...(winter ? { snow: winter.bare } : {}), mixes: { street: street.shares, park: park.shares, water: water.shares, village: village.shares, wood: village.shares, yard: park.shares } }
}
/** 按份额抽一种 */
export function drawn(list: Shares, share: number): string {
  let left = share
  for (const [name, part] of list) { left -= part; if (left < 0) return name }
  return list[0]?.[0] ?? ''
}

/** 同一片多半种同一种：行道树一条街一种，院子里再杂几棵 */
const PATCH_M = 190, OWN_SHARE = 0.74
/** 没有地块的地方种哪一种。只看坐标，从哪边来都一样 */
export function speciesAt(x: number, z: number): string {
  const i = Math.floor(x / PATCH_M), j = Math.floor(z / PATCH_M), own = Math.floor(x * 4), row = Math.floor(z * 4)
  return drawn(HERE.mixes.village, chance(own, row, 71) < OWN_SHARE ? chance(i, j, 70) : chance(own, row, 72))
}
/** 落光了叶子，只剩细枝 */
export const isBare = ({ winter }: TreeKind): boolean => HERE.snow !== undefined && (winter?.full ?? 1) < 0.5
export const kindOf = (form: number): TreeKind => HERE.kinds[Math.floor(form / SHAPES)] ?? HERE.kinds[0] as TreeKind // 每座城都有八种，不会空
/** 第几个体形：树种 × 3 + 形状 */
export const formOf = (id: string, share: number): number => Math.max(0, HERE.kinds.findIndex((kind) => kind.id === id)) * SHAPES + Math.min(SHAPES - 1, Math.floor(share * SHAPES))
