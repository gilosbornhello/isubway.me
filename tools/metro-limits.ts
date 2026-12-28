// 由线网包离线推出全网推定限速。只读仓库内数据，不联网、不写盘；metro-limits-build 写，--check 比对。
import { existsSync, readFileSync } from 'node:fs'
import { fleetOf } from '../src/line/metro-fleet.ts'
import { applyCited, INFERRED_CAP, type CitedFile, type CitedLimit, type LimitPack, type LimitRow, type PathLimits, type RouteLimits } from '../src/line/metro-limits.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import type { Berth, ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { floorsOn, FLOOR_SOURCES, type FloorSpan } from './metro-radii.ts'

export const METHOD = {
  /** 沿线每隔这么远算一次 */
  stepM: 10,
  /** 平滑窗口：前后各取一条这么长的弦，比较两条弦的朝向。一处的半径因此由前后各 120 m 的走向决定 */
  windowM: 120,
  /** 最大超高与允许欠超高，mm */
  cantMm: 120, cantDeficiencyMm: 61, cantFactor: 11.8,
  roundKmh: 5,
  /** 低限速区至少这么长，短的往两边放宽 */
  minLowM: 200,
  /** 两个低限速区之间不到这么长，就不放开 */
  minHighM: 300,
} as const

/** 16 号线大站车、直达车不停站通过的限速，推定。来自 2014 年的论文，现在是否照旧未知。别的城市不用，不放进 METHOD */
const PASS_KMH = 80

export interface Drivable { readonly network: ShanghaiNetwork; readonly routes: readonly DrivablePath[] }
interface DrivablePath { readonly route: RouteGeometry; readonly topKmh: number; readonly floors: readonly FloorSpan[]; /** 大站车、直达车自己的中线。stopsM 是往前挪过的停车点 */ readonly through?: Pick<DrivablePath, 'route' | 'floors'> & { readonly stopsM: readonly number[] } }
/** 能开的全部交路，照线网包现有的清单，加了交路重跑就有。车速上限从车辆配置读 */
export function readDrivable(): Drivable {
  // 半径和侧向过岔都按位置算，用原来的停靠点；只有过站限速跟着新停车点走。限速照地图原线推，不看画面里圆顺后的弯
  const network = JSON.parse(readFileSync(url('network.json'), 'utf8')) as ShanghaiNetwork, marked = createShanghaiRoutes({ ...network, hash: undefined }), geometry = marked.drawn, own = new Set(network.lines.map(({ id }) => id)), orders = new Map<string, string[]>()
  for (const { line, stops } of network.routes) if (stops.length > (orders.get(line)?.length ?? 0)) orders.set(line, stops.map(({ station }) => station))
  return { network, routes: network.routes.filter(({ line }) => own.has(line)).map(({ id, line, through }) => {
    const pathOf = (service?: string) => { const route = geometry.route(id, service); return { route, floors: floorsOn(route, orders.get(line) ?? []) } }
    return { ...pathOf(), topKmh: fleetOf(id).topKmh, ...(through && { through: { ...pathOf(through.services[0]), stopsM: marked.route(id, through.services[0]).info.stops.map(({ m }) => m) } }) }
  }) }
}

const url = (name: string): URL => new URL(`../data/shanghai/${name}`, import.meta.url)
export const LIMITS_URL = url('metro-limits.json')
/** 以后查到公开限速写在这里，格式见 data/shanghai/metro-limits.md。没有这个文件就全是推定 */
const CITED_URL = url('research/speed-limits.json')

/** 曲线限速，取整到 5 km/h，只往下取 */
export function curveKmh(radiusM: number): number {
  const { cantMm, cantDeficiencyMm, cantFactor, roundKmh } = METHOD
  return Math.floor(Math.sqrt((cantMm + cantDeficiencyMm) * radiusM / cantFactor) / roundKmh + 1e-9) * roundKmh
}

/** 末位浮点差别不进文件 */
const toCm = (m: number): number => Math.round(m * 100) / 100

type Path = Pick<RouteGeometry, 'poseAt' | 'lengthM' | 'loop'>
/** 每个取样点的半径，直线上很大。开放线路两头不足一窗的，用最近一个能算的 */
export function radiiOf({ poseAt, lengthM, loop }: Path): number[] {
  const { stepM, windowM } = METHOD, count = Math.ceil(lengthM / stepM)
  const headingOf = (fromM: number): number => { const a = poseAt(fromM), b = poseAt(fromM + windowM); return Math.atan2(b.x - a.x, a.z - b.z) }
  return Array.from({ length: count }, (_, i) => {
    const middle = (i + 0.5) * stepM, m = loop ? middle : Math.max(windowM, Math.min(lengthM - windowM, middle)), turn = headingOf(m) - headingOf(m - windowM)
    return windowM / Math.max(1e-6, Math.abs(turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI))))
  })
}

interface Run { from: number; to: number; kmh: number }
function runsOf(cells: readonly number[]): Run[] {
  const runs: Run[] = []
  cells.forEach((kmh, i) => { const last = runs.at(-1); if (last?.kmh === kmh) last.to = i + 1; else runs.push({ from: i, to: i + 1, kmh }) })
  return runs
}

/** 合并过短的区段。只降不升：短的低区放宽，短的台阶并进低的一边，两个低区之间的短空当不放开 */
export function mergeCells(raw: readonly number[]): number[] {
  const cells = [...raw], low = METHOD.minLowM / METHOD.stepM, high = METHOD.minHighM / METHOD.stepM
  const lower = (from: number, to: number, kmh: number): boolean => {
    let isChanged = false
    for (let i = Math.max(0, from); i < Math.min(cells.length, to); i++) if ((cells[i] ?? 0) > kmh) { cells[i] = kmh; isChanged = true }
    return isChanged
  }
  // 每次只动一处，改完重新分段。总在往下降，一定会停
  const fixOne = (): boolean => {
    const runs = runsOf(cells)
    return runs.some(({ from, to, kmh }, i) => {
      const before = runs[i - 1]?.kmh ?? Infinity, after = runs[i + 1]?.kmh ?? Infinity, size = to - from
      if (kmh > before && kmh > after) return size < high && lower(from, to, Math.max(before, after))
      if (kmh < before && kmh < after) { const more = Math.ceil((low - size) / 2); return size < low && lower(from - more, to + more, kmh) }
      return size < low && lower(from, to, Math.min(before, after))
    })
  }
  while (fixOne());
  return cells
}

/** 算出来比设计最小半径还小的，多半是地图折线的噪声，按设计最小半径算 */
const floored = (radii: readonly number[], floors: readonly Pick<FloorSpan, 'fromM' | 'toM' | 'radiusM'>[]): number[] => radii.map((radiusM, i) => {
  const m = (i + 0.5) * METHOD.stepM
  return floors.reduce((most, floor) => (m >= floor.fromM && m <= floor.toM ? Math.max(most, floor.radiusM) : most), radiusM)
})

/** 一条交路的推定限速，首尾相接，盖满全程 */
export function inferLimits(path: Path, topKmh: number, floors: readonly Pick<FloorSpan, 'fromM' | 'toM' | 'radiusM'>[] = []): LimitRow[] {
  const { stepM } = METHOD, radii = floored(radiiOf(path), floors), { lengthM, loop } = path, raw = radii.map((radiusM) => Math.min(topKmh, curveKmh(radiusM)))
  // 环线铺三圈取中间一圈，接头处就和别处一样
  const cells = loop ? mergeCells([...raw, ...raw, ...raw]).slice(raw.length, raw.length * 2) : mergeCells(raw)
  return runsOf(cells).map(({ from, to, kmh }): LimitRow => {
    const sharpestM = Math.round(radii.slice(from, to).reduce((least, radiusM) => Math.min(least, radiusM), Infinity))
    return [to === cells.length ? toCm(lengthM) : to * stepM, kmh, kmh < topKmh ? sharpestM : null]
  })
}

/** 再套一层推定的上限，只往低里压：弯道本来就更慢的，照弯道 */
export function capRows(rows: readonly LimitRow[], caps: readonly CitedLimit[]): LimitRow[] {
  const ends = [...new Set([...rows.map(([toM]) => toM), ...caps.flatMap(({ fromM, toM }) => [fromM, toM])])].filter((m) => m > 0).sort((a, b) => a - b), out: LimitRow[] = []
  let fromM = 0
  for (const toM of ends) {
    const own = rows.find(([end]) => end >= toM), cap = caps.filter((limit) => limit.fromM <= fromM && limit.toM >= toM).reduce((least, { kmh }) => Math.min(least, kmh), Infinity)
    if (!own) throw new RangeError(`限速没有盖到 ${toM}`)
    const [, kmh, radiusM, source] = own, row: LimitRow = cap < kmh ? [toM, cap, null, INFERRED_CAP] : source === undefined ? [toM, kmh, radiusM] : [toM, kmh, radiusM, source], last = out.at(-1)
    if (last && last[1] === row[1] && last[2] === row[2] && last[3] === row[3]) out.pop()
    out.push(row)
    fromM = toM
  }
  return out
}

const HEAD = {
  schema: 'itrain.shanghai-limits/1' as const, version: '1.4.0',
  note: '全网驾驶「按限速开」用的分段限速，由 tools/metro-limits-build.ts 从 network.json 的轨道走向推出，有公开设计最小半径的区段用它兜底。除第四项写明公开资料的几段，全部是推定，不是各线真实限速。做法和依据见 metro-limits.md。每段写 [到哪里 m, 限速 km/h, 这一段最小半径 m 或 null]，从 0 开始首尾相接；null 是没有弯道限制，取代表列车的车速上限。有第四项的写来源编号：inferred-cap 是侧向过岔，推定；其余是公开资料。16 号线大站车、直达车另走一条中线，写在 through。former 是套上公开资料以前的，只给那时的录像用。',
  sources: {
    'bj-995': { title: '北京市地方标准 DB11/T 995-2025《城市轨道交通工程设计标准》第 4.3 节条文说明：曲线限速 V = ((h + h0)·R / 11.8)^½ = 3.9·R^½，h = 120 mm，h0 = 61 mm', publisher: '北京市规划和自然资源委员会', url: 'https://ghzrzyw.beijing.gov.cn/biaozhunguanli/bz/szjgdjt/202002/P020250807363674527804.pdf', date: '2025-06-25', accessed: '2026-12-24', scope: '北京的标准，写的是设计时怎样由半径算限速，不是上海任何一段的限速。车速超过 100 km/h 的线它允许超高 150 mm，这里没有采用' },
    'gb-50157': { title: 'GB 50157-2013《地铁设计规范》第 7.2.3 条：最大超高 120 mm，未被平衡超高不宜大于 61 mm', publisher: '条文转载页，非正式出版物', url: 'https://m.tpy119.com/30-0-1974-1.html', date: '网页未注明', accessed: '2026-12-24', scope: '全国通用的设计上限，只见转载，待核正式文本。实际每条弯道设了多少超高未知' },
    network: { title: '本项目线网包：轨道走向', publisher: 'OpenStreetMap contributors, ODbL 1.0', url: 'data/shanghai/network.json', date: '2026-12-23', accessed: '2026-12-24', scope: '地图折线，平均约 100 m 一个折点，半径只能估计' },
    'inferred-cap': { title: '侧向过岔限速：9 号道岔 35 km/h，12 号道岔 40 km/h；16 号线快车不停站通过 80 km/h', publisher: 'isubway.me 推定，依据 GB 50157-2013 条文说明和 16 号线行车组织论文', url: 'data/shanghai/berths.md', date: '2026-12-25', accessed: '2026-12-25', scope: '江杨北路、美兰湖的渡线，16 号线三座越行站的站线和龙阳路的渡线。江杨北路、美兰湖的道岔号数未知，按 9 号道岔推；实际岔区约 50 m，照最短区段写成 200 m。各处实际限速没有资料。过站 80 km/h 是 2014 年论文的数，现在是否照旧未知' },
    fleets: { title: '本项目车辆配置：代表列车的车速上限', publisher: 'isubway.me', url: 'data/shanghai/metro-fleets.json', date: '2026-12-23', accessed: '2026-12-24', scope: '车型或工程指标，不是区间限速' },
  },
  method: { ...METHOD, level: 'inferred' as const, source: 'bj-995' },
}

/** 侧向过岔的几段。渡线只有几十米，和别处一样放宽到最短区段。往前放：车尾本来就还没出岔，司机感觉不到差别 */
export const turnoutSpans = (berths: readonly Berth[] | undefined, route: Pick<RouteGeometry, 'id' | 'isThrough' | 'lengthM'>): CitedLimit[] | undefined =>
  berths?.filter((berth) => berth.route === route.id && (berth.path === 'through') === route.isThrough).flatMap(({ turnouts: { kmh, spans } }) => spans.map(([fromM, toM]): CitedLimit => ({ route: route.id, fromM, toM: Math.min(toCm(route.lengthM), Math.max(toM, toCm(fromM + METHOD.minLowM))), kmh, source: INFERRED_CAP })))

/** 停车点往前挪以前的那一份只有和现在不同才另写，旧录带照它放 */
const withDrawn = (now: PathLimits, before: PathLimits): PathLimits => (JSON.stringify(now.rows) === JSON.stringify(before.rows) ? now : { ...now, drawnRows: before.rows })
export function buildLimits({ network, routes }: Drivable = readDrivable()): LimitPack {
  const cited = existsSync(CITED_URL) ? JSON.parse(readFileSync(CITED_URL, 'utf8')) as CitedFile : null
  const citedOn = (id: string): readonly CitedLimit[] => cited?.limits.filter((limit) => limit.route === id) ?? []
  const pathOf = ({ route, floors }: Pick<DrivablePath, 'route' | 'floors'>, topKmh: number, own = citedOn(route.id), stopsM: readonly number[] = route.info.stops.map(({ m }) => m)): PathLimits => {
    const rows = applyCited(inferLimits(route, topKmh, floors), own, topKmh)
    const turnouts = turnoutSpans(network.berths, route)
    // 从车头进站台到车尾出站台。站站停的车没有不停的站；停站的快车进出站本来就到不了这么快
    const { lengthM } = fleetOf(route.id), padM = Math.max(0, METHOD.minLowM - lengthM) / 2
    const passed = route.isThrough ? stopsM.slice(1, -1).map((m): CitedLimit => ({ route: route.id, fromM: toCm(m - lengthM - padM), toM: toCm(m + padM), kmh: PASS_KMH, source: INFERRED_CAP })) : []
    return { lengthM: toCm(route.lengthM), rows: capRows(rows, [...(turnouts ?? []), ...passed]) }
  }
  const built = Object.fromEntries(routes.map(({ topKmh, through, ...main }): [string, RouteLimits] => [main.route.id, { topKmh, ...pathOf(main, topKmh), ...(through && { through: withDrawn(pathOf(through, topKmh, undefined, through.stopsM), pathOf(through, topKmh)) }), ...(citedOn(main.route.id).length > 0 && { former: pathOf(main, topKmh, []) }) }]))
  return { ...HEAD, sources: { ...HEAD.sources, ...FLOOR_SOURCES, ...cited?.sources }, network: network.hash, routes: built }
}

/** 每条交路一行，其余缩进，便于看差异 */
export function limitsText({ routes, ...head }: LimitPack): string {
  const rows = Object.entries(routes).map(([id, limits]) => `  ${JSON.stringify(id)}: ${JSON.stringify(limits)}`)
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "routes": {\n${rows.join(',\n')}\n  }\n}\n`
}
