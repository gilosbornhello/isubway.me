import { isFormat } from './city-facts.ts'
import { pathPoints } from './shanghai-city.ts'
import type { ShanghaiRoutes } from './shanghai-route.ts'
import type { MetroNetwork, ShanghaiCity, Structure } from './shanghai-schema.ts'
import { FRONTS, pairKey, spanOf } from './street-scenes.ts'

// 核对沿途街景的登记表：每个区间恰好一次，参数在合理范围内，写进 facts 的说法和资料对得上。只在测试里用。

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isWithin = (value: unknown, least: number, most: number): value is number => typeof value === 'number' && value >= least && value <= most

/** 人民广场附近，与 city-blocks.ts 相同 */
const CENTRE = { x: 2500, z: -2900 } as const
const LIMITS = { innerM: 9500, outskirtsM: 13_000, riversideM: 900, parkM: 250, stepM: 25 } as const
/** 每个参数的合理范围 */
const RANGES: Readonly<Record<string, readonly [number, number]>> = { treeM: [6, 60], lampM: [20, 90], carsPerKm: [0, 45], busShare: [0, 1], truckShare: [0, 1], filled: [0, 1] }
const STREET_RANGES: Readonly<Record<string, readonly [number, number]>> = { clearM: [18, 40], halfM: [3, 9], walkM: [1, 6], speedKmh: [10, 70], leastRunM: [40, 400] }

interface Flat { readonly x: number; readonly z: number }
interface Pack { readonly network: MetroNetwork; readonly city: ShanghaiCity; readonly routes: ShanghaiRoutes }
interface Sample extends Flat { readonly structure: Structure }

/** 点到折线的最短距离，比 mostM 还远就不细算 */
function awayFrom(lines: readonly (readonly Flat[])[], { x, z }: Flat): number {
  let best = Infinity
  for (const line of lines) line.forEach((b, i) => {
    const a = line[i - 1]
    if (!a) return
    const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0
    best = Math.min(best, Math.hypot(x - a.x - dx * t, z - a.z - dz * t))
  })
  return best
}

/** 每一种说法怎么从资料核对 */
function createFacts({ city }: Pack): ReadonlyMap<unknown, (path: readonly Sample[]) => boolean> {
  const riverOf = (id: string) => city.rivers.filter((river) => river.id === id), linesOf = (id: string) => riverOf(id).map(({ points }) => pathPoints(points))
  const huangpu = linesOf('huangpu'), creek = linesOf('suzhou-creek'), parks = city.parks.map(({ points }) => pathPoints(points)), halfOf = (id: string) => (riverOf(id)[0]?.widthM.value ?? 0) / 2
  const has = (path: readonly Sample[], structure: Structure) => path.some((p) => p.structure === structure), away = (p: Flat) => Math.hypot(p.x - CENTRE.x, p.z - CENTRE.z)
  const crosses = (path: readonly Sample[], structure?: Structure) => path.some((p) => (structure === undefined || p.structure === structure) && awayFrom(huangpu, p) < halfOf('huangpu'))
  return new Map<unknown, (path: readonly Sample[]) => boolean>([
    ['elevated', (path) => has(path, 'elevated')], ['underground', (path) => has(path, 'underground')], ['surface', (path) => has(path, 'surface')],
    ['portal', (path) => has(path, 'underground') && (has(path, 'elevated') || has(path, 'surface'))],
    ['underRiver', (path) => crosses(path, 'underground')], ['overRiver', (path) => crosses(path, 'elevated')], ['crossesHuangpu', (path) => crosses(path)],
    ['creek', (path) => path.some((p) => awayFrom(creek, p) < halfOf('suzhou-creek'))],
    ['riverside', (path) => path.some((p) => awayFrom(huangpu, p) < LIMITS.riversideM)], ['park', (path) => path.some((p) => awayFrom(parks, p) < LIMITS.parkM)],
    ['inner', (path) => path.every((p) => away(p) < LIMITS.innerM)], ['outskirts', (path) => path.every((p) => away(p) > LIMITS.outskirtsM)],
  ])
}

function kindProblems(id: string, kind: unknown, sources: Readonly<Record<string, unknown>>): string[] {
  const out: string[] = [], say = (words: string) => out.push(`${id}：${words}`)
  if (!isRecord(kind) || !isRecord(kind.front)) return [`${id}：没有写全`]
  const shares = Object.entries(kind.front)
  for (const [front, share] of shares) if (!FRONTS.some((own) => own === front) || !isWithin(share, 0, 1)) say(`front 里的 ${front} 不对`)
  if (Math.abs(shares.reduce((sum, [, share]) => sum + (typeof share === 'number' ? share : 0), 0) - 1) > 1e-6) say('front 各项之和不是 1')
  for (const [name, [least, most]] of Object.entries(RANGES)) if (!isWithin(kind[name], least, most)) say(`${name} 应在 ${least} 至 ${most}`)
  for (const [name, least, most] of [['heightM', 3, 200], ['tone', 0, 1]] as const) {
    const range: unknown = kind[name], [low, high]: unknown[] = Array.isArray(range) ? range : []
    if (!isWithin(low, least, most) || !isWithin(high, low, most)) say(`${name} 的范围不对`)
  }
  if (!isText(kind.label)) say('没有名称')
  return [...out, ...proofProblems(id, kind, sources)]
}
/** 等级、来源、依据。街景全是摆出来的，不许写成公开资料 */
function proofProblems(where: string, { level, source, basis }: Readonly<Record<string, unknown>>, sources: Readonly<Record<string, unknown>>, needsLevel = true): string[] {
  return [
    ...(needsLevel && level !== 'inferred' ? [`${where}：等级只能是推定`] : []),
    ...(isText(source) && Object.hasOwn(sources, source) ? [] : [`${where}：没有这个来源`]),
    ...(isText(basis) ? [] : [`${where}：没有依据`]),
  ]
}

/** 逐项检查，返回问题。没有问题是空表 */
export function streetProblems(data: unknown, pack: Pack): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'streets') || !isRecord(data.sources) || !isRecord(data.street) || !isRecord(data.kinds) || !isRecord(data.lines)) return ['格式不对']
  const { sources, street, kinds, lines } = data, { network, routes } = pack, facts = createFacts(pack), short = (id: string) => id.split('/')[1] ?? id
  const problems = [...proofProblems('street', street, sources), ...Object.entries(kinds).flatMap(([id, kind]) => kindProblems(id, kind, sources))]
  for (const [name, [least, most]] of Object.entries(STREET_RANGES)) if (!isWithin(street[name], least, most)) problems.push(`street：${name} 应在 ${least} 至 ${most}`)

  for (const { id: line } of network.lines) {
    const rows: unknown = lines[line], seen = new Set<string>(), say = (words: string) => problems.push(`${line}：${words}`)
    if (!Array.isArray(rows)) { say('没有登记'); continue }
    for (const row of rows as readonly unknown[]) {
      if (!isRecord(row) || !isText(row.from) || !isText(row.to)) { say('有一段没写全'); continue }
      const { from, to, kind } = row, where = `${line}：${from} 至 ${to}`, span = spanOf(network, line, { from, to })
      if (!isText(kind) || !Object.hasOwn(kinds, kind)) say(`没有 ${String(kind)} 这种街景`)
      problems.push(...proofProblems(where, row, sources, false))
      if (!span) { say(`没有一条交路同时经过 ${from} 和 ${to}`); continue }
      span.stations.forEach((station, i) => {
        const next = span.stations[i + 1]
        if (next === undefined) return
        const key = pairKey(station, next)
        if (seen.has(key)) say(`${short(station)} 至 ${short(next)} 登记了不止一次`)
        seen.add(key)
      })
      const path = samplesOf(routes, span)
      for (const fact of Array.isArray(row.facts) ? row.facts as readonly unknown[] : [null]) {
        const holds = facts.get(fact)
        if (!holds) problems.push(`${where} 不认得 ${String(fact)}`)
        else if (!holds(path)) problems.push(`${where} 不符合 ${String(fact)}`)
      }
    }
    for (const { stops, loop, line: own } of network.routes) if (own === line) stops.forEach(({ station }, i) => {
      const next = (stops[i + 1] ?? (loop ? stops[0] : undefined))?.station
      if (next === undefined || seen.has(pairKey(station, next))) return
      seen.add(pairKey(station, next))
      say(`${short(station)} 至 ${short(next)} 没有登记`)
    })
  }
  return problems
}

function samplesOf(routes: ShanghaiRoutes, { route: id, stations }: { readonly route: string; readonly stations: readonly string[] }): Sample[] {
  const route = routes.route(id), fromM = route.stop(stations[0] ?? '').m, lastM = route.stop(stations.at(-1) ?? '').m, toM = lastM > fromM ? lastM : lastM + route.lengthM
  return Array.from({ length: Math.ceil((toM - fromM) / LIMITS.stepM) + 1 }, (_, i) => route.poseAt(Math.min(toM, fromM + i * LIMITS.stepM)))
}
