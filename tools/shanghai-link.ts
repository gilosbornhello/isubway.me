// 三站样板与全网的里程对照表。同一批地图折点在两边各有里程，配成对即可，不另行拟合。
import { createTrackGeometry } from '../src/line/alignment.ts'
import type { Line } from '../src/line/schema.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import { createSampleLink } from '../src/line/shanghai-sample.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { DRIVABLE } from './shanghai-facts.ts'
import type { NetworkDraft } from './shanghai-network.ts'

/** 种子坐标保留两位小数，同一折点最多差半厘米多一点 */
const SAME_POINT_M = 0.02

export function buildSampleLink(network: NetworkDraft, polyline: readonly { m: number; x: number; y: number }[], line: Line): ShanghaiNetwork['sampleLink'] {
  const [section] = DRIVABLE
  if (!section) throw new Error('没有登记样板段')
  const routes = createShanghaiRoutes({ ...network, hash: undefined }) /* 对照表照地图原线量 */, route = routes.route(section.route)
  const pairs = polyline.map(({ m, x, y }): [number, number] => {
    const hit = route.project(x, -y)
    if (hit.offsetM > SAME_POINT_M) throw new Error(`样板折点 ${m} 离全网线形 ${hit.offsetM.toFixed(3)} m，两份资料已不是同一条线`)
    return [m, Number(hit.m.toFixed(2))]
  })
  pairs.slice(1).forEach(([m, routeM], i) => {
    const previous = pairs[i]
    if (previous && (m <= previous[0] || routeM <= previous[1])) throw new Error(`对照表在 ${m} 处不递增`)
  })
  const draft = { route: section.route, pack: section.pack, pairs, maxLateralM: 0, maxAlongM: 0 }
  const link = createSampleLink(line, { sampleLink: draft }, routes), cab = createTrackGeometry(line)
  let lateral = 0, along = 0
  for (let m = cab.fromM; m <= cab.toM; m++) {
    const { x, z } = cab.poseAt(m), hit = route.project(x, z)
    lateral = Math.max(lateral, hit.offsetM)
    along = Math.max(along, Math.abs(hit.m - link.toRouteM(m)))
  }
  return { ...draft, maxLateralM: Number(lateral.toFixed(2)), maxAlongM: Number(along.toFixed(2)) }
}
