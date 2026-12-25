import { readFileSync } from 'node:fs'
import { looksFor } from '../../src/app/metro-stations.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { createRoutePath, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { berthAt, heights, routes } from './metro-platforms.shared.ts'

// 有造型的线路：和驾驶时走同一条路，只是没有显卡。
export const styles = createStationStyles(JSON.parse(readFileSync(new URL('../../data/shanghai/metro-stations.json', import.meta.url), 'utf8')))
export function styledPath(id: string): ExteriorPath {
  const route = routes.route(id), looks = looksFor(route.info, undefined, styles)
  return createRoutePath(route, heights.along(id), berthAt(id), designStops(route, routes.route(route.info.opposite), heights.along(id), looks))
}
