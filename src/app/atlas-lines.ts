import type { ShanghaiRoutes, Transfer } from '../line/shanghai-route.ts'
import type { MetroLine, MetroRoute, ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { SeparateInfo } from '../ui/atlas.ts'

// 哪些线坐得上漫游列车。资料包把磁浮单独放在 separateLines：它不是钢轨，也不是八节地铁，只列资料，不给开行。

type Network = Pick<ShanghaiNetwork, 'lines' | 'separateLines' | 'routes' | 'stations' | 'findings'>

export interface Roaming {
  readonly lines: readonly MetroLine[]
  readonly routes: MetroRoute[]
  has(line: string): boolean
  transfersAt(routes: ShanghaiRoutes, station: string): Transfer[]
}

export function roamingOf({ lines, routes }: Pick<Network, 'lines' | 'routes'>): Roaming {
  const ids = new Set(lines.map(({ id }) => id)), has = (line: string) => ids.has(line)
  return {
    lines, routes: routes.filter(({ line }) => has(line)), has,
    transfersAt: (all, station) => all.transfersAt(station).filter(({ line }) => has(line)),
  }
}

/** 单列线路的资料，全部由数据包算出 */
export function separateInfoOf(network: Network, routes: ShanghaiRoutes): SeparateInfo[] {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  return network.separateLines.flatMap(({ id, name, routes: own }) => {
    const [first] = own
    if (!first) return []
    const { info, structures } = routes.route(first), from = info.stops[0], to = info.stops.at(-1)
    if (!from || !to) return []
    const linesAt = (station: string) => {
      const near = new Set(routes.transfersAt(station).map(({ line }) => line))
      return network.lines.filter((line) => near.has(line.id)).map((line) => line.name.zh)
    }
    const lengths = new Map<SeparateInfo['structures'][number]['structure'], number>()
    for (const { structure, fromM, toM } of structures) lengths.set(structure, (lengths.get(structure) ?? 0) + toM - fromM)
    return [{
      id, name: name.zh, betweenM: to.m - from.m,
      ends: [from, to].map(({ station }) => ({ name: names.get(station) ?? station, lines: linesAt(station) })),
      structures: [...lengths].map(([structure, lengthM]) => ({ structure, lengthM })),
      // 两个方向说的是同一件事，只写一遍
      notes: [...new Set(network.findings.filter(({ line }) => line === id).map(({ note }) => note))],
    }]
  })
}
