import { cityRaw, isFormat, isShanghai } from './city-facts.ts'
import type { ReadJson } from './shanghai-load.ts'

// 全网驾驶里每座站的造型：登记的照 metro-stations.json，其余按站名固定挑一种。全部是示意。
// 这份资料单独下载，不进脚本。逐项核对在 station-styles-check.ts，只在测试里用。

/** 前六种给地下，其余给露天；fan 是西岑的折扇，由 exterior-station.ts 画 */
export const ROOFS = ['coffer', 'louver', 'pipes', 'vault', 'folded', 'wave', 'tent', 'skylight', 'beam', 'gull', 'arch', 'saw', 'wing', 'membrane', 'openwork', 'glass', 'fan'] as const
export const WALLS = ['panel', 'portal', 'lightband', 'tile', 'mast', 'eaves', 'ripple', 'strata', 'brick', 'lattice', 'screen', 'rail', 'shell'] as const
export const POSTS = ['square', 'round', 'vee', 'twin', 'none'] as const
/** 银杏、樱花、栾树、拱廊、绿化屋顶在站外；候车室、端部小棚在站台上；tall 多一层站厅；bypass 旁边有越行线；mate 对面还有一条线 */
export const SIGHTS = ['ginkgo', 'cherry', 'goldenrain', 'arcade', 'greenroof', 'glasshouse', 'waiting', 'shelter', 'tall', 'bypass', 'mate'] as const
export type Roof = (typeof ROOFS)[number]
export type Wall = (typeof WALLS)[number]
export type Post = (typeof POSTS)[number]
export type Sight = (typeof SIGHTS)[number]
/** 墙、点缀、顶、柱 */
export type Ink = readonly [wall: string, accent: string, roof: string, post: string]
export type StationLevel = 'under' | 'open'

export interface StationStyle {
  readonly roof: Roof
  readonly wall: Wall
  readonly post: Post
  readonly sights: readonly Sight[]
  readonly ink: Ink
  /** 登记过，有自己的造型 */
  readonly isKnown: boolean
  /** 0 至 1，每个站名固定一个，挪动楼梯、长椅用 */
  readonly seed: number
}
export interface StyleSource { readonly title: string; readonly publisher: string; readonly url: string; readonly date: string; readonly scope: string }
/** 登记的一条，给「依据」页看 */
export interface StyleFact { readonly at: readonly string[]; readonly basis: string; readonly limit: string; readonly source: StyleSource; readonly isOwnDesign: boolean }
export interface StationStyles {
  /** level 只影响没有登记的站 */
  styleOf(station: string, level?: StationLevel): StationStyle
  factOf(station: string): StyleFact | null
}

type Shape = Pick<StationStyle, 'roof' | 'wall' | 'post' | 'sights' | 'ink'>
interface Entry extends Shape { readonly at: readonly string[]; readonly source: string; readonly basis: string; readonly limit: string }
interface Plain { readonly roof: readonly Roof[]; readonly wall: readonly Wall[]; readonly post: readonly Post[]; readonly ink: readonly Ink[] }
interface Pack { readonly sources: Readonly<Record<string, StyleSource>>; readonly plain: Readonly<Record<StationLevel, Plain>>; readonly stations: readonly Entry[] }

/** 同名的站不管在哪条线都得同一串数 */
function numbersOf(station: string): (salt: number) => number {
  const name = station.slice(station.indexOf('/') + 1)
  return (salt) => {
    let hash = 0x811c9dc5 ^ salt
    for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 0x01000193)
    hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d)
    return ((hash ^ (hash >>> 13)) >>> 0) / 0x1_0000_0000
  }
}

export function createStationStyles(raw: unknown): StationStyles {
  const data = raw as (Pack & { readonly schema?: string }) | null // 内容由 styleProblems 在测试里逐项核对
  if (!data || !isFormat(data.schema, 'stations')) throw new Error('车站造型的格式不对（metro-stations.json）')
  const { sources, plain, stations } = data, known = new Map(stations.flatMap((entry) => entry.at.map((id) => [id, entry] as const)))
  return {
    styleOf(station, level = 'under') {
      const random = numbersOf(station), own = known.get(station), seed = random(9)
      if (own) return { roof: own.roof, wall: own.wall, post: own.post, sights: own.sights, ink: own.ink, isKnown: true, seed }
      const from = plain[level], pick = <T>(list: readonly T[], salt: number): T => {
        const item = list[Math.floor(random(salt) * list.length)]
        if (item === undefined) throw new Error('车站造型没有可选的样子')
        return item
      }
      return { roof: pick(from.roof, 1), wall: pick(from.wall, 2), post: pick(from.post, 3), sights: [], ink: pick(from.ink, 4), isKnown: false, seed }
    },
    factOf(station) {
      const own = known.get(station), source = own && sources[own.source]
      return own && source ? { at: own.at, basis: own.basis, limit: own.limit, source, isOwnDesign: own.source === 'design' } : null
    },
  }
}

// 地址要写成字面量，Vite 才会把它当独立文件输出
const URL_OF_PACK = new URL('../../data/shanghai/metro-stations.json', import.meta.url).href
async function readPack(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}
export async function loadStationStyles(read: ReadJson = readPack): Promise<StationStyles> {
  // 站号里没有城市，上海登记的造型不能用到别的城
  if (!isShanghai()) return createStationStyles(cityRaw('metro-stations'))
  let raw: unknown
  try {
    raw = await read(URL_OF_PACK)
  } catch (cause) {
    throw new Error(`车站造型没有读到（metro-stations.json）：${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
  return createStationStyles(raw)
}
