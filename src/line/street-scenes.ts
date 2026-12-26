import config from '../../data/shanghai/street-scenes.json'
import { perCity } from './city-facts.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'

// 沿途街景按哪一段画成什么样。登记在 street-scenes.json，按相邻两站查，上下行共用，全部是示意。
// 核对在 street-scenes-check.ts，不进网页。

export const STREETS_CONFIG: unknown = config

/** 沿街摆什么：shop 店面，lane 里弄，slab 板楼，tower 高层，office 写字楼，hall 矮而宽的楼，shed 厂房，yard 集装箱堆场，house 农舍，greenhouse 大棚，crop 田，grove 树丛 */
export const FRONTS = ['shop', 'lane', 'slab', 'tower', 'office', 'hall', 'shed', 'yard', 'house', 'greenhouse', 'crop', 'grove'] as const
export type Front = (typeof FRONTS)[number]
export interface StreetKind {
  readonly id: string
  /** 界面上的叫法 */
  readonly label: string
  readonly front: Readonly<Partial<Record<Front, number>>>
  readonly heightM: readonly [number, number]
  /** 墙面色调取哪一段，0 至 1 */
  readonly tone: readonly [number, number]
  /** 行道树、路灯隔多远 */
  readonly treeM: number; readonly lampM: number
  /** 每条车道每公里几辆，其中公交、货车占多少 */
  readonly carsPerKm: number; readonly busShare: number; readonly truckShare: number
  /** 沿街摆满几成 */
  readonly filled: number
}
export interface StreetSize {
  /** 街道中线离最近一条轨道的中线 */
  readonly clearM: number
  readonly halfM: number; readonly walkM: number
  readonly speedKmh: number
  /** 比这还短的一截不画 */
  readonly leastRunM: number
}
/** from、to 省去线号；贯通到别的线上的站要写全，如 8/xichong */
export interface SceneRow { readonly from: string; readonly to: string; readonly kind: string }
export type SceneNetwork = Pick<ShanghaiNetwork, 'routes'>

// JSON 里的字符串推不出字面量类型。内容由 streetProblems 逐项核对
interface RawConfig { readonly street: StreetSize; readonly kinds: Readonly<Record<string, Omit<StreetKind, 'id'>>>; readonly lines: Readonly<Record<string, readonly SceneRow[]>> }
const scenes = perCity('street-scenes', config, (raw) => raw as RawConfig)
/** 示意街道的宽窄，各城共用 */
export const STREET: StreetSize = (config as unknown as RawConfig).street

export const pairKey = (a: string, b: string): string => (a < b ? `${a} ${b}` : `${b} ${a}`)
/** 登记的一段包含哪些相邻两站，顺着哪条交路。环线总是顺内圈往前。没有交路同时经过两站为 null */
export function spanOf({ routes }: SceneNetwork, line: string, { from, to }: Pick<SceneRow, 'from' | 'to'>): { readonly route: string; readonly stations: readonly string[] } | null {
  const idOf = (name: string) => (name.includes('/') ? name : `${line}/${name}`)
  for (const { id, line: own, stops, loop } of routes) {
    if (own !== line || loop === 'outer') continue
    const list = stops.map(({ station }) => station), i = list.indexOf(idOf(from)), j = list.indexOf(idOf(to))
    if (i < 0 || j < 0 || i === j) continue
    if (loop) return { route: id, stations: j > i ? list.slice(i, j + 1) : [...list.slice(i), ...list.slice(0, j + 1)] }
    if (i < j) return { route: id, stations: list.slice(i, j + 1) }
  }
  return null
}

export interface StreetScenes {
  readonly kinds: readonly StreetKind[]
  /** 相邻两站之间是哪一种，次序不限。没登记就抛错 */
  between(a: string, b: string): StreetKind
}
export function createStreetScenes(network: SceneNetwork): StreetScenes {
  const raw = scenes(), kinds = new Map(Object.entries(raw.kinds).map(([id, kind]) => [id, { id, ...kind }])), pairs = new Map<string, StreetKind>()
  for (const [line, rows] of Object.entries(raw.lines)) for (const row of rows) {
    const kind = kinds.get(row.kind), span = spanOf(network, line, row)
    span?.stations.forEach((station, i) => { const next = span.stations[i + 1]; if (kind && next !== undefined) pairs.set(pairKey(station, next), kind) })
  }
  return {
    kinds: [...kinds.values()],
    between(a, b) {
      const kind = pairs.get(pairKey(a, b))
      if (!kind) throw new Error(`${a} 至 ${b} 没有登记沿途街景`)
      return kind
    },
  }
}
