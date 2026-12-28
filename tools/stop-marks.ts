// 算每个停车处往前挪多少米。只读仓库内数据，不联网、不写盘；stop-marks-build 写，--check 比对。办法见 data/shanghai/stop-marks.md。
import { readFileSync } from 'node:fs'
import { fleetOf } from '../src/line/metro-fleet.ts'
import { createProjection, packLine, unpackLine, type Pair } from '../src/line/shanghai-geo.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { pathKey, type MarkPack, type StopMark, type StopTail } from '../src/line/stop-marks.ts'
import { isPlatform } from './city-platforms.ts'
import { decodeGeo, type SourceFile } from './shanghai-source.ts'

const url = (name: string): URL => new URL(`../data/shanghai/${name}.json`, import.meta.url)
export const MARKS_URL = url('stop-marks'), PLATFORMS_URL = url('source/platforms')

/** 终点站前方的尾轨，逐段接着中线的末一个节点走。地图上没有的不写，那一站就不挪 */
export const TAIL_WAYS: Readonly<Record<string, readonly number[]>> = {
  '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute': [1447718001, 1447718003],
  '6-gangcheng-road-to-oriental-sports-center': [1359266597, 1359266596],
  '8-shendu-highway-to-shiguang-road': [68572394],
  '12-qixin-road-to-jinhai-road': [1447739952],
  '12-jinhai-road-to-qixin-road': [1447739949],
  '13-zhangjiang-road-to-jinyun-road': [1355136288],
  '14-guiqiao-road-to-fengbang': [1447740183],
  '14-fengbang-to-guiqiao-road': [1017517767],
  '18-hangtou-to-kangwen-road': [1461893423],
}
export const RULE = {
  /** 停靠点前后找外形的范围，和外形最近、最远离轨道多少米 */
  reachM: 260, stepM: 2, nearM: 6, farM: 30, sharedM: 25,
  /** 短于这个的不是一座站台 */
  leastPlatformM: 60,
  /** 外形比车短这么多以内照样用，再短就不信它 */
  shortM: 12,
  /** 外形比车长这么多以上，停在哪一段没有资料，写推定 */
  roomyM: 20,
  /** 两个方向的停靠点沿线差这么多以内，算画在站台正中。差 20 到 35 米的只有四座站，不挪的话同一段路两个方向的站距会差出 100 多米；差 42 米以上的说不清，不挪 */
  sameM: 40, togetherM: 15,
  /** 少于这么多就不动 */
  leastM: 5,
  /** 尾轨取多长。车头挪出去的加站台前头的一小截 */
  tailM: 160,
} as const

interface Spot { readonly x: number; readonly z: number }
interface Shape { readonly way: number; readonly spots: readonly Spot[] }
interface Found { readonly way: number; readonly backM: number; readonly frontM: number; readonly nearM: number; readonly farM: number }
/** 一个停车处量出来的东西。gapM 是对向停靠点在它后面多远，沿本线方向 */
export interface Seen { readonly lengthM: number; readonly gapM: number | null; readonly platform: Pick<Found, 'way' | 'backM' | 'frontM'> | null }
type Reason = Omit<StopMark, 'platformM' | 'way'>

const SHAPE = 'osm-platforms', RULED = 'centre-rule', NONE: Reason = { aheadM: 0, level: 'unknown', source: RULED }
const longOf = ({ platform }: Seen): number => (platform ? platform.frontM - platform.backM : 0)
const isUsable = (seen: Seen): boolean => seen.platform !== null && longOf(seen) >= seen.lengthM - RULE.shortM
/** 整列车摆在外形正中，车头要往前多少。负的是已经过了 */
const centredM = (seen: Seen): number => (seen.platform ? seen.platform.frontM - (longOf(seen) - seen.lengthM) / 2 : 0)

/** 这一处往前挪多少 */
export function markOf(seen: Seen): Reason {
  const { lengthM, gapM, platform } = seen, missM = gapM === null ? null : lengthM - gapM, isSame = gapM !== null && Math.abs(gapM) <= RULE.sameM
  const atLeast = (m: number): number => (m < RULE.leastM ? 0 : Math.round(m))
  if (platform && isUsable(seen)) {
    const spareM = longOf(seen) - lengthM, isInside = platform.frontM >= -RULE.leastM && platform.frontM <= Math.max(0, spareM) + RULE.leastM
    const level = spareM > RULE.roomyM ? 'inferred' as const : 'public' as const, why = level === 'inferred' ? { note: `外形比车长 ${Math.round(spareM)} 米，停在哪一段没有资料` } : {}
    if (isInside && !isSame) return { aheadM: 0, level, source: SHAPE, note: '原停靠点已经在站台前端' }
    // 两边的车头已经隔了一列车还多的不再往前；对向停在它那一头的，这边照它对齐，不摆正中
    return { aheadM: atLeast(Math.min(centredM(seen), missM ?? Infinity)), level, source: SHAPE, ...why }
  }
  if (isSame && missM !== null) return { aheadM: Math.round(missM / 2), level: 'inferred', source: RULED, note: platform ? `站台外形只画了 ${Math.round(longOf(seen))} 米，比车短，不照它算` : Math.abs(gapM ?? 0) <= RULE.togetherM ? '两个方向的停靠点画在同一处，是站台正中' : `两个方向的停靠点只差 ${Math.round(Math.abs(gapM ?? 0))} 米，都在站台正中附近` }
  if (platform && missM !== null && platform.frontM > RULE.roomyM) return { aheadM: atLeast(Math.min(platform.frontM, missM)), level: 'inferred', source: SHAPE, note: `站台外形只有 ${Math.round(longOf(seen))} 米，比车短，车头停到它的前端` }
  if (platform) return { ...NONE, note: `站台外形只有 ${Math.round(longOf(seen))} 米，比车短，停在哪里没有资料` }
  return { ...NONE, note: '没有站台外形，两个方向的停靠点错开，停在哪里没有资料' }
}

/** 中线外照两头的方向直着延伸 */
const spotAt = (route: RouteGeometry, m: number): Spot & { readonly sin: number; readonly cos: number } => {
  const inside = route.loop ? m : Math.max(0, Math.min(route.lengthM, m)), { x, z, headingRad } = route.poseAt(inside), sin = Math.sin(headingRad), cos = Math.cos(headingRad)
  return { x: x + sin * (m - inside), z: z - cos * (m - inside), sin, cos }
}
function measure(route: RouteGeometry, stopM: number, shapes: readonly Shape[]): Found[] {
  const count = 2 * RULE.reachM / RULE.stepM, line = Array.from({ length: count + 1 }, (_, i) => { const by = i * RULE.stepM - RULE.reachM; return { by, ...spotAt(route, stopM + by) } }), here = spotAt(route, stopM)
  return shapes.filter(({ spots }) => spots.some(({ x, z }) => Math.hypot(x - here.x, z - here.z) < RULE.reachM)).map(({ way, spots }): Found => {
    let backM = Infinity, frontM = -Infinity, nearM = Infinity, farM = 0
    for (const { x, z } of spots) {
      const at = line.reduce((best, p) => (Math.hypot(x - p.x, z - p.z) < Math.hypot(x - best.x, z - best.z) ? p : best)), alongM = at.by + (x - at.x) * at.sin - (z - at.z) * at.cos, asideM = Math.abs((x - at.x) * at.cos + (z - at.z) * at.sin)
      backM = Math.min(backM, alongM); frontM = Math.max(frontM, alongM); nearM = Math.min(nearM, asideM); farM = Math.max(farM, asideM)
    }
    return { way, backM, frontM, nearM, farM }
  }).filter(({ backM, frontM, farM }) => frontM - backM > RULE.leastPlatformM && farM < RULE.farM && frontM > -100 && backM < 100).sort((a, b) => a.nearM - b.nearM)
}
/** 外形的边上每米一点 */
function edgeOf(line: readonly Spot[]): Spot[] {
  return line.flatMap((b, i) => { const a = line[i - 1]; if (!a) return [b]; const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z))); return Array.from({ length: count }, (_, k) => ({ x: a.x + (b.x - a.x) * (k + 1) / count, z: a.z + (b.z - a.z) * (k + 1) / count })) })
}

const HEAD = {
  schema: 'itrain.shanghai-stop-marks/1', version: '1.0.0',
  note: '每个停车处比地图上的停靠点往前挪多少米，由 tools/stop-marks-build.ts 算出。停车点 = network.json 的停靠点里程 + aheadM，里程表的原点和线形不动。way 是站台外形的地图编号，platformM 是它的后端、前端离原停靠点多远。tails 是终点站前方照地图接的尾轨。办法见 stop-marks.md。',
  sources: {
    [SHAPE]: { title: 'OpenStreetMap：站台外形和尾轨（Geofabrik 上海提取包）', url: 'https://download.geofabrik.de/asia/china/shanghai.html', caveat: '数据截至 2026-12-24，不代表实时。外形是大家画的，可能含设备区；车停在站台哪一段是照整列车摆在正中算的，不是量的停车标', accessed: '2026-12-26' },
    [RULED]: { title: '本项目推定：两个方向的停靠点画在同一处或只差几十米，就是画在站台正中，车头往前半列车', url: 'data/shanghai/stop-marks.md', caveat: '全网有外形的站里，两个方向同处的都画在正中，没有例外，所以没有外形的照样推。不是实测', accessed: '2026-12-26' },
  },
}

export interface MarkRow { readonly key: string; readonly station: string; readonly m: number; readonly seen: Seen; readonly mark: StopMark }
export interface Built { readonly pack: MarkPack; readonly rows: readonly MarkRow[] }
/** 算哪张网、用哪份外形。另外加开的线自己带一份来，算法同一套 */
export interface MarkInput { readonly network: ShanghaiNetwork; readonly shapes: Pick<SourceFile, 'elements'>; readonly tailWays: Readonly<Record<string, readonly number[]>>; readonly trainM: (route: string) => number }
const shanghaiInput = (): MarkInput => ({ network: JSON.parse(readFileSync(url('network'), 'utf8')) as ShanghaiNetwork, shapes: JSON.parse(readFileSync(PLATFORMS_URL, 'utf8')) as SourceFile, tailWays: TAIL_WAYS, trainM: (route) => fleetOf(route).lengthM })
export function buildMarks({ network, shapes: { elements }, tailWays, trainM }: MarkInput = shanghaiInput()): Built {
  const { drawn } = createShanghaiRoutes({ ...network, hash: undefined }), { toLocal } = createProjection(network.origin)
  const placed = elements.map(({ id, tags, line = [] }) => ({ id, tags, line: unpackLine(line).map((at): Spot => { const { x, y } = toLocal(decodeGeo(at)); return { x, z: -y } }) }))
  const shapes = placed.filter(({ tags }) => isPlatform(tags)).map(({ id, line }): Shape => ({ way: id, spots: edgeOf(line) })), own = new Set(network.lines.map(({ id }) => id))
  const paths = network.routes.flatMap((info) => [undefined, info.through?.services[0]].flatMap((service, i) => (i === 1 && service === undefined ? [] : [{ info, service, route: drawn.route(info.id, service) }])))
  const found = new Map(paths.map(({ info, route }) => [pathKey(info.id, route.isThrough), new Map(route.info.stops.map(({ station, m }) => [station, measure(route, m, shapes)]))]))
  const seenAt = (route: RouteGeometry, back: RouteGeometry, station: string): Seen | null => {
    const stop = route.info.stops.find((one) => one.station === station), there = back.info.stops.find((one) => one.station === station), candidates = found.get(pathKey(route.id, route.isThrough))?.get(station) ?? []
    if (!stop) return null
    // 自己这边太远的，借对向认到的同一座站台
    const facing = found.get(pathKey(back.id, back.isThrough))?.get(station)?.find(({ nearM }) => nearM < RULE.nearM)?.way
    const platform = candidates.find(({ nearM }) => nearM < RULE.nearM) ?? candidates.find(({ way, nearM }) => way === facing && nearM < RULE.sharedM) ?? null
    const a = spotAt(route, stop.m), b = there && spotAt(back, there.m)
    return { lengthM: trainM(route.id), gapM: b ? (a.x - b.x) * a.sin - (a.z - b.z) * a.cos : null, platform }
  }
  const tails: Record<string, StopTail> = {}
  for (const [id, ways] of Object.entries(tailWays)) {
    const route = drawn.route(id), end = route.poseAt(route.lengthM), points: Spot[] = [{ x: end.x, z: end.z }]
    let runM = 0
    for (const way of ways) {
      const line = placed.find((one) => one.id === way)?.line ?? [], last = points.at(-1) ?? end, awayM = (p: Spot | undefined): number => (p ? Math.hypot(p.x - last.x, p.z - last.z) : Infinity)
      const onward = awayM(line[0]) <= awayM(line.at(-1)) ? line : [...line].reverse()
      if (awayM(onward[0]) > 0.6) throw new Error(`${id} 的尾轨 way/${way} 接不上，差 ${awayM(onward[0]).toFixed(1)} 米`)
      for (const p of onward.slice(1)) {
        const from = points.at(-1) ?? end, longM = Math.hypot(p.x - from.x, p.z - from.z), keptM = Math.min(longM, RULE.tailM - runM)
        if (keptM <= 0) break
        points.push({ x: from.x + (p.x - from.x) * keptM / longM, z: from.z + (p.z - from.z) * keptM / longM })
        runM += keptM
      }
    }
    const flat = points.map(({ x, z }): Pair => [Math.round(x * 100), Math.round(-z * 100)])
    tails[id] = { ways, lengthM: Math.floor(runM * 10) / 10, structure: 'underground', level: 'public', source: SHAPE, points: packLine(flat) }
  }
  /** 挪出去还在轨道上。末位舍入不算 */
  const isOnTrack = (route: RouteGeometry, m: number, aheadM: number): boolean => aheadM === 0 || route.loop || m + aheadM <= route.lengthM + (tails[route.id]?.lengthM ?? 0)
  const rows = paths.filter(({ info }) => own.has(info.line)).flatMap(({ info, service, route }): MarkRow[] => {
    const back = drawn.route(info.opposite, service), key = pathKey(info.id, route.isThrough)
    return route.info.stops.flatMap(({ station, m }): MarkRow[] => {
      const seen = seenAt(route, back, station)
      if (!seen) return []
      const reason = markOf(seen), other = seenAt(back, route, station), otherM = back.info.stops.find((one) => one.station === station)?.m
      // 前方地图上没有轨道的终点站，两个方向都不挪，不然两边的站台错开
      const isStuck = !isOnTrack(route, m, reason.aheadM) || (other !== null && otherM !== undefined && !isOnTrack(back, otherM, markOf(other).aheadM))
      const mark: Reason = isStuck ? { ...NONE, note: `要往前挪 ${reason.aheadM} 米，终点站前方地图上没有轨道` } : reason, { platform } = seen
      return [{ key, station, m, seen, mark: { ...mark, ...(platform && { way: platform.way, platformM: [Math.round(platform.backM), Math.round(platform.frontM)] as const }) } }]
    })
  })
  const routes: Record<string, Record<string, StopMark>> = {}
  for (const { key, station, mark } of rows) (routes[key] ??= {})[station] = mark
  for (const { id, line } of network.routes) if (!own.has(line)) routes[id] = Object.fromEntries(drawn.route(id).info.stops.map(({ station }) => [station, { ...NONE, note: '磁浮的停车点还没有核，照车站位置停' }]))
  return { pack: { ...HEAD, network: network.hash, routes, tails }, rows }
}

/** 每条交路一行，便于看差异 */
export function marksText({ routes, tails, ...head }: MarkPack): string {
  const block = (own: object): string => Object.entries(own).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "routes": {\n${block(routes)}\n  },\n  "tails": {\n${block(tails)}\n  }\n}\n`
}
