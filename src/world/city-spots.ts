import type { Flat } from './city-geometry.ts'
import type { LabelSpot } from './city-labels.ts'
import type { LandmarkPlace } from './city-landmarks.ts'
import type { AsideSpot, StationSpot } from './city-lines.ts'

// 现在值得标的地点和轻重。压不压得下由 city-labels.ts 决定。城市坐标，路面高 0。

/** 比这近就看得见车和站台本身，不必标 */
const SHOWN_FROM_M = { train: 700, station: 260, place: 200 } as const
/** 每条线都标站名，只在这么近以内；再远只标换乘多的 */
const EVERY_STATION_M = 16_000
const PLACE_TO_M = 34_000
/** 贴近高楼时楼顶在画面外，名字标在楼身上：不高过镜头距离的这么多 */
const PLACE_UP = 0.12
/** 矮的地标远了只剩一个点，不标：高度的这么多倍以内才标，最矮的也有 6 km */
const PLACE_REACH = 120, PLACE_LEAST_M = 6000
/** 最轻的站是 100 多，地标永远排在站后面，不挡站名 */
const PLACE_WEIGHT = { from: 45, near: 45 } as const
/** 离画面中心这么多倍镜头距离以外，多半在画面外 */
const REACH = 1.5
const LIFT_M = 8
/** 排在自己的车和站之后、别的站之前。重到一定要标，见 city-labels.ts 的 MUST */
const ASIDE_WEIGHT = 850

/** 远到这里只标主要的：几条线相交的，和各头最远的终点 */
export const MAIN_FROM_M = 45_000
const MAIN_LINES = 3
const FAR_END_M = 21_000
/** 终点之间至少隔这么远，不在同一片标好几个 */
const END_APART_M = 11_000

export interface SpotView {
  readonly distanceM: number
  readonly focus: Flat
  /** 城市坐标。没有列车为 null */
  readonly train: (Flat & { readonly y: number; readonly text: string }) | null
  /** 这一趟的站，按要紧程度排 */
  readonly own: readonly string[]
  /** 只看这条线的站 */
  readonly line: string | null
  /** 标不标地标。不给就是没有只看一条线时才标 */
  readonly places?: boolean
  /** 单列的线怎么写。不给就不标 */
  readonly asideText?: (name: string) => string
}

/** 离市中心最远的几个终点，由远到近挑，彼此隔开 */
function farEnds(stations: readonly StationSpot[]): ReadonlySet<string> {
  const lines = new Map<string, StationSpot[]>(), awayM = ({ x, z }: Flat) => Math.hypot(x, z), chosen: StationSpot[] = []
  for (const station of stations) lines.set(station.line, [...lines.get(station.line) ?? [], station])
  const all = [...lines.values()].flatMap((own) => own.filter((s) => own.every((other) => awayM(other) <= awayM(s) || Math.hypot(other.x - s.x, other.z - s.z) > FAR_END_M)))
  for (const spot of all.filter((s) => awayM(s) > FAR_END_M).sort((a, b) => awayM(b) - awayM(a))) if (chosen.every((c) => Math.hypot(c.x - spot.x, c.z - spot.z) > END_APART_M)) chosen.push(spot)
  return new Set(chosen.map(({ id }) => id))
}

export function createSpots({ stations, places, asides = [] }: { readonly stations: readonly StationSpot[]; readonly places: readonly LandmarkPlace[]; readonly asides?: readonly AsideSpot[] }): { pick(view: SpotView): LabelSpot[] } {
  const linesAt = new Map<string, Set<string>>()
  for (const { name, line } of stations) linesAt.set(name, (linesAt.get(name) ?? new Set<string>()).add(line))
  const ends = farEnds(stations)

  return {
    pick({ distanceM, focus, train, own, line, places: isNamed = line === null, asideText }) {
      const out: LabelSpot[] = [], named = new Set<string>()
      if (train && distanceM > SHOWN_FROM_M.train) out.push({ id: 'train', text: train.text, x: train.x, y: Math.max(0, train.y) + LIFT_M, z: train.z, weight: 1000, kind: 'train' })
      // 看全城时这一趟只标最要紧的一站：几站挤在几十像素里，挪开了反而指错地方
      for (const [i, id] of own.slice(0, distanceM > MAIN_FROM_M ? 1 : undefined).entries()) {
        const spot = stations.find((station) => station.id === id)
        if (!spot || named.has(spot.name)) continue
        named.add(spot.name)
        out.push({ id, text: spot.name, x: spot.x, y: Math.max(0, spot.y) + LIFT_M, z: spot.z, weight: 900 - i, kind: 'own' })
      }
      const near = ({ x, z }: Flat) => 1 - Math.hypot(x - focus.x, z - focus.z) / (distanceM * REACH)
      if (distanceM > SHOWN_FROM_M.place && distanceM < PLACE_TO_M && isNamed) for (const place of places) {
        const closeness = distanceM < Math.max(PLACE_LEAST_M, place.topM * PLACE_REACH) ? near(place) : 0
        if (closeness > 0) out.push({ id: place.id, text: place.name, x: place.x, y: Math.min(place.topM, distanceM * PLACE_UP), z: place.z, weight: PLACE_WEIGHT.from + closeness * PLACE_WEIGHT.near, kind: 'place' })
      }
      // 单列的线画在图上就要标明，免得当成第 20 条地铁
      if (distanceM > EVERY_STATION_M && line === null && asideText) for (const { line: id, name, x, z } of asides) out.push({ id, text: asideText(name), x, y: LIFT_M, z, weight: ASIDE_WEIGHT, kind: 'aside' })
      if (distanceM > SHOWN_FROM_M.station) for (const station of stations) {
        if (named.has(station.name) || (line !== null && station.line !== line)) continue
        const closeness = near(station), count = linesAt.get(station.name)?.size ?? 1, isEnd = ends.has(station.id)
        if (closeness <= 0) continue
        if (line === null && distanceM > EVERY_STATION_M && count < 2 && !isEnd) continue
        if (line === null && distanceM > MAIN_FROM_M && count < MAIN_LINES && !isEnd) continue
        named.add(station.name)
        // 最远处终点先占位，越远越先：它们周围空，又说明线路通到哪里
        const weight = isEnd && distanceM > MAIN_FROM_M ? 500 + Math.hypot(station.x, station.z) / 1000 : 100 + count * 45 + closeness * 60
        out.push({ id: station.id, text: station.name, x: station.x, y: Math.max(0, station.y) + LIFT_M, z: station.z, weight, kind: 'station' })
      }
      // 地标和站同名时只标站，不写两遍
      return out.filter(({ kind, text }) => kind !== 'place' || !named.has(text))
    },
  }
}
