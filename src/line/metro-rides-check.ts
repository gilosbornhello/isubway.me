import { isFormat, viewOnlyOf } from './city-facts.ts'
import { routesFor } from './joined-lines.ts'
import { planTrip, type TripPlan } from './metro-drive.ts'
import { serviceOf, servicesOf } from './metro-fleet.ts'
import type { Ride } from './metro-rides.ts'
import type { ShanghaiRoutes } from './shanghai-route.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'

// 示范短程和线网对账，并变成一趟车。要用到车辆资料，所以和 metro-rides.ts 分开，不进首页。

/** 起讫、停站不合法就抛错，不悄悄换成别的站 */
export function tripOf(routes: ShanghaiRoutes, { route, service, from, to }: Pick<Ride, 'route' | 'service' | 'from' | 'to'>): TripPlan {
  return planTrip(routes.route(route), from, to, service ? serviceOf(route, service)?.stops : undefined)
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
/** 里程只写一位小数 */
const KM_ROUNDING = 0.051

/** 逐项检查，返回问题。没有问题是空表 */
export function rideProblems(data: unknown, { lines, separateLines = [], routes: infos, stations }: Pick<ShanghaiNetwork, 'lines' | 'routes' | 'stations'> & Partial<Pick<ShanghaiNetwork, 'separateLines'>>, routes: ShanghaiRoutes): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'rides') || !isRecord(data.sources) || !Array.isArray(data.rides) || !Array.isArray(data.options ?? [])) return ['格式不对']
  const { sources } = data, problems: string[] = [], rides: unknown[] = data.rides, options: unknown[] = Array.isArray(data.options) ? data.options : [], names = new Map(stations.map(({ id, name }) => [id, name.zh]))
  /** 可选段里还能有单列的磁浮 */
  const all = [...lines, ...separateLines]
  const ids = rides.map((ride) => (isRecord(ride) ? ride.id : null))
  // 先只能看的线没有短程
  const drivable = lines.filter(({ id }) => viewOnlyOf(id) === null)
  if (ids.join() !== drivable.map(({ id }) => id).join()) problems.push(`要 ${drivable.length} 条线各一趟，次序与线网相同`)
  for (const option of options) if (!isRecord(option) || ids.includes(option.id) || typeof option.minutes !== 'number') problems.push('可选的一段要有自己的编号，还要写开几分钟')
  for (const ride of [...rides, ...options]) {
    if (!isRecord(ride)) { problems.push('有一趟没写全'); continue }
    const { id, name, colour, route, service, from, to, title, basis, source, km } = ride, say = (words: string) => problems.push(`${String(id)}：${words}`)
    const lineId = ride.line ?? id, line = all.find((own) => own.id === lineId), info = infos.find((own) => own.id === route)
    if (name !== line?.name.zh) say('线名不对')
    if (!isText(colour) || !/^#[0-9a-f]{6}$/.test(colour)) say('颜色不对')
    if (!isText(title) || !isText(basis) || !isText(source) || !Object.hasOwn(sources, source)) say('没有标题、依据或来源')
    if (!info || !routesFor({ lines: all, routes: infos }, String(lineId)).includes(info) || !isText(from) || !isText(to)) { say('交路或起讫不对'); continue }
    const called = servicesOf(info.id).find((own) => own.id === service)
    if (service !== undefined && !called) { say('没有这种开法'); continue }
    try {
      const { stations: stops, passes, stopsM } = tripOf(routes, { route: info.id, service: called?.id ?? null, from, to }), zh = (list: readonly string[]) => list.map((station) => names.get(station)).join()
      const realKm = ((stopsM.at(-1) ?? 0) - (stopsM[0] ?? 0)) / 1000
      if (String(ride.stations) !== zh(stops)) say(`停站应为 ${zh(stops)}`)
      if (String(ride.passes) !== zh(passes.map(({ station }) => station))) say(`通过的站应为 ${zh(passes.map(({ station }) => station))}`)
      if (typeof km !== 'number' || Math.abs(km - realKm) > KM_ROUNDING) say(`里程应为 ${realKm.toFixed(1)} km`)
    } catch (error) {
      say(error instanceof Error ? error.message : String(error))
    }
  }
  return problems
}
