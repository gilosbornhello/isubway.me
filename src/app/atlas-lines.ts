import type { ShanghaiRoutes, Transfer } from '../line/shanghai-route.ts'
import type { MetroLine, MetroNetwork, MetroRoute } from '../line/shanghai-schema.ts'

// 哪些线坐得上漫游列车。线网包把磁浮单列在 separateLines，载入时由 added-lines.ts 并进来，这里不用另认。

export interface Roaming {
  readonly lines: readonly MetroLine[]
  readonly routes: MetroRoute[]
  has(line: string): boolean
  transfersAt(routes: ShanghaiRoutes, station: string): Transfer[]
}

export function roamingOf({ lines, routes }: Pick<MetroNetwork, 'lines' | 'routes'>): Roaming {
  const ids = new Set(lines.map(({ id }) => id)), has = (line: string) => ids.has(line)
  return {
    lines, routes: routes.filter(({ line }) => has(line)), has,
    transfersAt: (all, station) => all.transfersAt(station).filter(({ line }) => has(line)),
  }
}
