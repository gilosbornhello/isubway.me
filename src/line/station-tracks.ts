import { laidBeside } from './round-tracks.ts'
import type { MetroNetwork, StationTrack } from './shanghai-schema.ts'

// 站里本线和对向以外的股道。车只走一股，旁边几股照样在，少画了四股道的站就像单线。

export interface BesideTrack extends Pick<StationTrack, 'station' | 'way' | 'structure' | 'level' | 'source' | 'nodes'> {
  /** 和 RouteGeometry.poseAt 同一套坐标，m，照地图的方向 */
  readonly line: readonly { readonly x: number; readonly z: number }[]
}
/** 开这条交路、这种开法时，本线和对向都不走的几股 */
export function besideTracks(network: Pick<MetroNetwork, 'routes' | 'tracks' | 'stationTracks'> & { readonly hash?: string | undefined }, id: string, service?: string): BesideTrack[] {
  const route = network.routes.find((own) => own.id === id)
  if (!route) throw new Error(`没有交路 ${id}`)
  const taken = [route.id, route.opposite].map((own) => {
    const through = network.routes.find((other) => other.id === own)?.through
    return { route: own, path: through?.services.some((name) => name === service) ? 'through' : 'main' }
  })
  const stops = new Set(route.stops.map(({ station }) => station))
  return (network.stationTracks ?? []).filter(({ station, usedBy }) => stops.has(station) && !usedBy.some((use) => taken.some((own) => own.route === use.route && own.path === use.path)))
    .map(({ station, way, structure, level, source, nodes, points }) => ({ station, way, structure, level, source, nodes, line: laidBeside(network, points) }))
}
