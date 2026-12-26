// 上海数据包的校验。先查结构和来源，都对了再查拓扑和里程；哈希由 shanghai-load.ts 查。
import { LEVELS } from './schema.ts'
import { unpackLine } from './shanghai-geo.ts'
import { UNKNOWN_FIELDS, type MetroNetwork, type MetroRoute, type ShanghaiCity, type ShanghaiCorridor } from './shanghai-schema.ts'

export const SHANGHAI_RULES = ['shape', 'attribution', 'provenance', 'reference', 'connectivity', 'mileage', 'bounds', 'count'] as const
export interface ShanghaiProblem { rule: (typeof SHANGHAI_RULES)[number]; path: string; message: string }

/** 除上海以外的城市，线网该是什么样 */
export interface NetworkWant { /** 清单里写的条数。生成清单以前还没有，写 null */ readonly counts: { readonly lines: number; readonly routes: number } | null; /** 轨道不是从 OpenStreetMap 来的才写 */ readonly attribution?: string }
const SHANGHAI_COUNTS = { lines: 19, routes: 44 } as const
/** 崇明以东到花桥以西都在此范围内 */
const MAX_COORDINATE_M = 100_000
const LENGTH_TOLERANCE_M = 0.02

type Fields = Record<string, unknown>
type Check = (value: unknown) => boolean
const isObject = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNumber: Check = (v) => typeof v === 'number' && Number.isFinite(v)
const isText: Check = (v) => typeof v === 'string' && v !== ''
const orNull = (check: Check): Check => (v) => v === null || check(v)
const listOf = (check: Check, min = 0): Check => (v) => Array.isArray(v) && v.length >= min && Array.from(v).every(check)
const record = (checks: Record<string, Check>): Check => (v) => isObject(v) && Object.entries(checks).every(([key, check]) => check(v[key]))
const isName = record({ zh: isText, en: isText })
const isPath: Check = (v) => Array.isArray(v) && v.length >= 4 && v.length % 2 === 0 && v.every(Number.isInteger)

const HEAD: Record<string, Check> = { version: isText, hash: isText, license: isText, licenseUrl: isText, dataUrl: isText, origin: record({ lat: isNumber, lon: isNumber }), sources: isObject }
/** 有节点就不许有推定说明，没有节点就必须有 */
const isStop: Check = (v) => record({ station: isText, node: orNull(isNumber), m: isNumber })(v) && isObject(v)
  && (v['node'] === null ? record({ level: isText, centre: isText, offsetM: isNumber, note: isText })(v['placed']) : !('placed' in v))
const isPass = record({ name: isName, level: isText, node: isNumber, m: isNumber, note: isText })
const isAmendment = record({
  id: isText, kind: isText, line: isText, name: isName, level: isText, note: isText, undoWhen: isText, evidence: listOf(isText, 1),
  routes: listOf(record({ route: isText, m: isNumber, neighbours: listOf(isText, 2), stopsBefore: isNumber, stopsAfter: isNumber, spacingBeforeM: listOf(isNumber, 1), spacingAfterM: listOf(isNumber, 1) }), 1),
})
const isThrough = record({ services: listOf(isText, 1), lengthM: isNumber, tracks: listOf(Number.isInteger, 1), stops: listOf(isStop, 2) })
const LINE = record({ id: isText, name: isName, mode: isText, colour: isObject, stations: listOf(isText, 2), routes: listOf(isText, 1) })
const NETWORK: Record<string, Check> = {
  lines: listOf(LINE, 1), separateLines: listOf(LINE),
  stations: listOf(record({ id: isText, line: isText, name: isName, aliases: listOf(isText) }), 2),
  routes: listOf(record({ through: (v) => v === undefined || isThrough(v), id: isText, line: isText, opposite: isText, relation: isNumber, name: isName, loop: orNull(isText), lengthM: isNumber, tracks: listOf(Number.isInteger, 1), stops: listOf(isStop, 2), passes: listOf(isPass) }), 1),
  amendments: listOf(isAmendment),
  tracks: listOf(record({ way: isNumber, structure: isText, points: isPath }), 1),
  nameGroups: listOf(record({ name: isText, stations: listOf(isText, 2), spreadM: isNumber })),
  unknowns: record(Object.fromEntries(UNKNOWN_FIELDS.map((key) => [key, isObject]))),
  drivable: listOf(record({ route: isText, pack: isText, fromStation: isText, toStation: isText })),
}
const isSampleLink = record({ route: isText, pack: isText, pairs: listOf(listOf(isNumber, 2), 2) })
const PATHS = listOf(record({ points: isPath }))
const CITY: Record<string, Check> = {
  rivers: listOf(record({ id: isText, name: isName, points: isPath, widthM: isObject }), 1), coast: PATHS, expressways: PATHS, parks: PATHS,
  landmarks: listOf(record({ id: isText, name: isName, at: orNull(listOf(Number.isInteger, 2)), heightM: isObject, levels: isObject })), coverage: listOf(isObject, 1),
}
const isBuilding: Check = (v) => Array.isArray(v) && v.length === 8 && v.slice(0, 6).every(Number.isInteger) && v[3] > 0 && v[4] > 0 && v.slice(6).every(orNull(isNumber))
const CORRIDOR: Record<string, Check> = {
  roads: PATHS, parks: PATHS, water: PATHS, coverage: listOf(isObject, 1),
  buildings: record({ kinds: listOf(isText, 1), typicalLevels: listOf(isNumber, 1), storeyM: isNumber, names: isObject, rows: listOf(isBuilding, 1), note: isText }),
}

function inspect(raw: unknown, schema: string, checks: Record<string, Check>, attribution?: string): ShanghaiProblem[] {
  if (!isObject(raw)) return [{ rule: 'shape', path: '', message: '不是对象' }]
  const problems: ShanghaiProblem[] = []
  if (raw['schema'] !== schema) problems.push({ rule: 'shape', path: 'schema', message: `应为 ${schema}` })
  for (const [key, check] of Object.entries({ ...HEAD, ...checks })) if (!check(raw[key])) problems.push({ rule: 'shape', path: key, message: '缺失或格式不对' })
  if (attribution === undefined ? !/OpenStreetMap contributors/.test(String(raw['attribution'])) : raw['attribution'] !== attribution) problems.push({ rule: 'attribution', path: 'attribution', message: `必须署名 ${attribution ?? 'OpenStreetMap contributors'}` })
  checkProvenance(raw, isObject(raw['sources']) ? raw['sources'] : {}, '', problems)
  return problems
}

/** 凡带 level 的都要有登记过的来源；unknown 就不能有值或位置，其余不能空着 */
function checkProvenance(node: unknown, sources: Fields, path: string, problems: ShanghaiProblem[]): void {
  if (Array.isArray(node)) { node.forEach((item, i) => { checkProvenance(item, sources, `${path}[${i}]`, problems) }); return }
  if (!isObject(node)) return
  if ('level' in node) {
    const add = (message: string) => problems.push({ rule: 'provenance', path, message })
    if (!LEVELS.some((level) => level === node['level'])) add(`等级 ${String(node['level'])} 无效`)
    if (typeof node['source'] !== 'string' || !Object.hasOwn(sources, node['source'])) add('来源没有登记')
    for (const key of ['value', 'at']) if (key in node && (node['level'] === 'unknown') !== (node[key] === null)) add('等级与是否有值不符')
  }
  for (const [key, child] of Object.entries(node)) if (key !== 'sources') checkProvenance(child, sources, path ? `${path}.${key}` : key, problems)
}

function checkPaths(paths: readonly { points: number[] }[], path: string, problems: ShanghaiProblem[]): void {
  paths.forEach(({ points }, i) => {
    const far = unpackLine(points).some((p) => p.some((v) => Math.abs(v) > MAX_COORDINATE_M * 100))
    if (far) problems.push({ rule: 'bounds', path: `${path}[${i}]`, message: '坐标超出范围' })
  })
}

function checkRoute(net: MetroNetwork, route: MetroRoute, stations: ReadonlySet<string>, problems: ShanghaiProblem[]): void {
  const add = (rule: ShanghaiProblem['rule'], message: string) => problems.push({ rule, path: route.id, message })
  if (!net.routes.some((r) => r.id === route.opposite && r.opposite === route.id)) add('reference', `对向交路 ${route.opposite} 不存在或不互指`)
  for (const { station } of route.stops) if (!stations.has(station)) add('reference', `没有车站 ${station}`)
  let last: readonly [number, number] | null = null, first: readonly [number, number] | null = null, along = 0
  const vertices = [0]
  for (const index of route.tracks) {
    const track = net.tracks[index]
    if (!track) { add('reference', `没有轨道 ${index}`); return }
    unpackLine(track.points).forEach((point, i) => {
      if (last && i === 0 && (point[0] !== last[0] || point[1] !== last[1])) add('connectivity', `way/${track.way} 与前一段不相接`)
      if (last) { along += Math.hypot(point[0] - last[0], point[1] - last[1]) / 100; vertices.push(along) }
      last = point
      first ??= point
    })
  }
  if (route.loop && String(first) !== String(last)) add('connectivity', '环线没有闭合')
  if (Math.abs(along - route.lengthM) > LENGTH_TOLERANCE_M) add('mileage', `总长应为 ${along.toFixed(2)}，写的是 ${route.lengthM}`)
  const onVertex = (m: number) => vertices.some((v) => Math.abs(v - m) <= LENGTH_TOLERANCE_M)
  route.stops.forEach(({ station, m, placed }, i) => {
    if (i > 0 && m <= (route.stops[i - 1]?.m ?? 0)) add('mileage', `${station} 的里程没有递增`)
    // 推定位置是垂足，不必落在折点上，但不能标成公开资料
    if (!placed && !onVertex(m)) add('mileage', `${station} 不在线形折点上`)
    if (placed && placed.level !== 'inferred') add('provenance', `${station} 的位置是推定的，不能标 ${placed.level}`)
  })
  for (const { name, m } of route.passes) {
    if (!onVertex(m)) add('mileage', `过站点${name.zh}不在线形折点上`)
    if (net.stations.some((s) => s.line === route.line && s.name.zh === name.zh)) add('reference', `${name.zh}不停车，不能列为车站`)
  }
}

function checkAmendments(net: MetroNetwork, problems: ShanghaiProblem[]): void {
  for (const { id, evidence, routes } of net.amendments) {
    for (const key of evidence) if (!Object.hasOwn(net.sources, key)) problems.push({ rule: 'reference', path: id, message: `依据 ${key} 没有登记` })
    for (const { route: name, stopsAfter } of routes) {
      const route = net.routes.find((r) => r.id === name)
      if (!route) problems.push({ rule: 'reference', path: id, message: `没有交路 ${name}` })
      else if (route.stops.length !== stopsAfter) problems.push({ rule: 'count', path: id, message: `${name} 应为 ${stopsAfter} 站，得到 ${route.stops.length}` })
    }
  }
}

/** 不给 want 就是上海：格式名、条数、三站对照表都不许少 */
export function validateNetwork(raw: unknown, want: NetworkWant | null = null): ShanghaiProblem[] {
  const problems = want === null
    ? inspect(raw, 'itrain.shanghai-network/1', { ...NETWORK, sampleLink: isSampleLink })
    : inspect(raw, 'itrain.city-network/1', { ...NETWORK, sampleLink: (link) => link === undefined || isSampleLink(link) }, want.attribution)
  if (problems.length > 0) return problems
  const net = raw as MetroNetwork // 上面已逐项核对结构
  const stations = new Set(net.stations.map((s) => s.id)), routeIds = new Set(net.routes.map((r) => r.id))
  checkPaths(net.tracks, 'tracks', problems)
  for (const route of net.routes) {
    checkRoute(net, route, stations, problems)
    const { through } = route
    if (!through) continue
    checkRoute(net, { ...route, ...through }, stations, problems)
    if (through.stops.map(({ station }) => station).join() !== route.stops.map(({ station }) => station).join()) problems.push({ rule: 'reference', path: route.id, message: '两条中线的车站次序不同' })
  }
  for (const line of [...net.lines, ...net.separateLines]) {
    for (const id of [...line.stations, ...line.routes]) if (!stations.has(id) && !routeIds.has(id)) problems.push({ rule: 'reference', path: line.id, message: `没有 ${id}` })
  }
  checkAmendments(net, problems)
  const main = new Set(net.lines.flatMap((l) => l.routes)).size, counts = want === null ? SHANGHAI_COUNTS : want.counts
  if (counts && (net.lines.length !== counts.lines || main !== counts.routes)) problems.push({ rule: 'count', path: 'lines', message: `应为 ${counts.lines} 条线 ${counts.routes} 条交路，得到 ${net.lines.length}、${main}` })
  return problems
}

export function validateCity(raw: unknown): ShanghaiProblem[] {
  const problems = inspect(raw, 'itrain.shanghai-city/1', CITY)
  if (problems.length > 0) return problems
  const city = raw as ShanghaiCity // 同上
  for (const key of ['rivers', 'coast', 'expressways', 'parks'] as const) checkPaths(city[key], key, problems)
  return problems
}

export function validateCorridor(raw: unknown): ShanghaiProblem[] {
  const problems = inspect(raw, 'itrain.shanghai-corridor/1', CORRIDOR)
  if (problems.length > 0) return problems
  const corridor = raw as ShanghaiCorridor // 同上
  for (const key of ['roads', 'parks', 'water'] as const) checkPaths(corridor[key], key, problems)
  const { kinds, typicalLevels, rows } = corridor.buildings
  if (typicalLevels.length !== kinds.length) problems.push({ rule: 'reference', path: 'buildings.typicalLevels', message: '与 kinds 数量不同' })
  rows.forEach((row, i) => { if (!kinds[row[5]]) problems.push({ rule: 'reference', path: `buildings.rows[${i}]`, message: `没有类别 ${row[5]}` }) })
  return problems
}
