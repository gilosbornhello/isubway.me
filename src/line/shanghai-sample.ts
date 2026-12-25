// 三站样板与全网的对照：驾驶里程（公开里程）和交路里程（地图量得）互换，并让两种线形平顺相接。
import { createTrackGeometry } from './alignment.ts'
import type { Line } from './schema.ts'
import type { RouteGeometry, RoutePose, ShanghaiRoutes } from './shanghai-route.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'

export interface SampleLink {
  route: RouteGeometry
  /** 样板段在交路上的起止里程 */
  fromM: number; toM: number
  toRouteM(lineM: number): number
  /** 不在样板段内返回 null */
  toLineM(routeM: number): number | null
  /** 样板段内是驾驶线形，段外逐渐并回地图线 */
  poseAt(routeM: number): RoutePose
}

/** 样板两端并回地图线的距离。沿线错位约 30 m，分摊到这么长，车速看上去最多变 7% */
const BLEND_M = 600

/** 两列都递增，按段线性换算 */
function interpolate(pairs: readonly (readonly [number, number])[], value: number, from: 0 | 1): number {
  const next = pairs.findIndex((pair) => pair[from] >= value)
  const b = pairs[Math.max(1, next)], a = pairs[Math.max(1, next) - 1]
  if (next < 0 || !a || !b || value < a[from]) throw new RangeError(`里程 ${value} 超出对照表`)
  const to = from === 0 ? 1 : 0
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to])
}

export function createSampleLink(line: Line, network: Pick<ShanghaiNetwork, 'sampleLink'>, routes: ShanghaiRoutes): SampleLink {
  const { sampleLink } = network
  if (sampleLink.pack !== line.id) throw new Error(`对照表属于 ${sampleLink.pack}，不是 ${line.id}`)
  const cab = createTrackGeometry(line), route = routes.route(sampleLink.route)
  const toRouteM = (lineM: number) => {
    if (!(lineM >= cab.fromM && lineM <= cab.toM)) throw new RangeError(`驾驶里程 ${lineM} 不在 ${cab.fromM} 至 ${cab.toM} 内`)
    return interpolate(sampleLink.pairs, lineM, 0)
  }
  const fromM = toRouteM(cab.fromM), toM = toRouteM(cab.toM)

  /** 驾驶线形与地图线在里程 routeM 处的差 */
  const offsetAt = (routeM: number, lineM: number) => {
    const inCab = cab.poseAt(lineM), onMap = route.poseAt(routeM)
    const turn = inCab.heading - onMap.headingRad
    return { x: inCab.x - onMap.x, z: inCab.z - onMap.z, heading: turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI)) }
  }
  const start = offsetAt(fromM, cab.fromM), end = offsetAt(toM, cab.toM)

  return {
    route, fromM, toM, toRouteM,
    toLineM: (routeM) => (routeM >= fromM && routeM <= toM ? interpolate(sampleLink.pairs, routeM, 1) : null),
    poseAt(routeM) {
      const onMap = route.poseAt(routeM)
      const outsideM = Math.max(fromM - routeM, routeM - toM, 0)
      if (outsideM >= BLEND_M) return onMap
      const inside = outsideM === 0
      const offset = inside ? offsetAt(routeM, Math.min(cab.toM, Math.max(cab.fromM, interpolate(sampleLink.pairs, routeM, 1)))) : routeM < fromM ? start : end
      const t = 1 - outsideM / BLEND_M, weight = inside ? 1 : t * t * (3 - 2 * t)
      return { ...onMap, x: onMap.x + offset.x * weight, z: onMap.z + offset.z * weight, headingRad: onMap.headingRad + offset.heading * weight }
    },
  }
}
