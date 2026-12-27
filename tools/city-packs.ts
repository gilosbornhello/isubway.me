// 由人写的几份和事实子集，算出一座城由工具写的三份：线网、限速、清单。不联网、不写盘；city-build 写，city-check 比对。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { cityFleetOf, cityProblems, partialNoteOf, placesOf, sideCounts, sourceGaps, topKmhOf, viewReasonsOf, type CityCurve, type CityFiles, type CityNetwork, type CityPack } from '../src/line/city-pack.ts'
import { contentHash } from '../src/line/hash.ts'
import { INFERRED_CAP, MAP_CAP, type LimitPack, type LimitRow } from '../src/line/metro-limits.ts'
import { alikeOf, spreadOf, transferProblems, type InterchangeRow, type TransferFile } from '../src/line/metro-transfers.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import { capRows, capSpans, wayRanges } from './city-caps.ts'
import { buildCityNetwork, cityUrl, type CitySourceFile } from './city-network.ts'
import { repeatProblems } from './city-ways.ts'
import { berthDoorProblems, readCityBerths } from './city-berths.ts'
import { readYard, withYard } from './city-yard.ts'
import { readStructures, withStructures } from './track-structures.ts'
import { trafficProblems, type TrafficFile } from './city-traffic.ts'
import { hasRise, riseText } from './city-rise.ts'
import { limitsText, mergeCells, METHOD, radiiOf, turnoutSpans } from './metro-limits.ts'

export const HAND_WRITTEN = ['pack', 'metro-doors', 'metro-forms', 'metro-fleets', 'metro-power'] as const
/** 开放给玩家以后才有的几份：驾驶室、短程、声音、车站造型、街景、树种。有哪份就登记哪份 */
export const PLAY = ['metro-cabs', 'metro-drive', 'metro-rides', 'metro-sound', 'metro-stations', 'street-scenes', 'city-trees', 'city-sights', 'sight-shapes', 'street-style', 'track-rise', 'span-bridges'] as const
/** 有就登记，没有不报错。没开放的城也登记 */
const OPTIONAL = ['metro-traffic'] as const
export const BUILT = ['network', 'metro-limits', 'manifest'] as const
/** 有站名不同的换乘才由工具写 */
export const TRANSFERS = 'metro-transfers'
export const readCity = (city: string, name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8'))

const hasFile = (city: string, name: string): boolean => existsSync(cityUrl(city, `${name}.json`))

/** 开放了的城，把先只能看的线和原因写进清单，选线页照着说 */
function viewOnlyOf(pack: CityPack, network: CityNetwork): { readonly viewOnly?: Readonly<Record<string, string>> } {
  const rows = Object.keys(pack.lines).flatMap((id) => { const notes = viewReasonsOf(pack, network, id).map(({ note }) => note); return notes.length > 0 ? [[id, notes.join('；')] as const] : [] })
  return pack.status !== 'draft' && rows.length > 0 ? { viewOnly: Object.fromEntries(rows) } : {}
}

/** 只收了一段的线，把给玩家看的那句话写进清单。没开放的城也写，开城时不会漏 */
function partialsOf({ lines }: CityPack): { readonly partial?: Readonly<Record<string, string>> } {
  const rows = Object.entries(lines).flatMap(([id, line]) => { const said = partialNoteOf(line); return said === null ? [] : [[id, said] as const] })
  return rows.length > 0 ? { partial: Object.fromEntries(rows) } : {}
}

/** 顶层每个字段分行，数组每个元素一行，和上海的几份同一种排法 */
function toText(pack: object): string {
  const fields = Object.entries(pack).map(([key, value]) => `${JSON.stringify(key)}:${Array.isArray(value) && value.length > 0 ? `[\n${value.map((own) => JSON.stringify(own)).join(',\n')}\n]` : JSON.stringify(value)}`)
  return `{\n${fields.join(',\n')}\n}\n`
}

/** 站名不同的换乘：把同名连通的线带上，量出相距多远。没有登记的城不生成 */
function transfersText({ interchanges = [], sources: known }: CityPack, network: CityNetwork): string | null {
  if (interchanges.length === 0) return null
  const measure = spreadOf(network), used = [...new Set(interchanges.map(({ source }) => source))].sort()
  const sources = Object.fromEntries(used.map((id) => { const { reuse: _reuse, ...source } = known[id] ?? fail(`换乘没有来源 ${id}`); return [id, source] }))
  const rows = interchanges.map(({ stations, walk, source, page, note }): InterchangeRow => {
    const lost = stations.filter((id) => !network.stations.some((own) => own.id === id))
    if (lost.length > 0) fail(`interchanges 写的 ${lost.join('、')} 不在线网里`)
    const all = [...new Set(stations.flatMap((id) => alikeOf(network, id)))]
    return { stations: all, walk, spreadM: measure(all), level: known[source]?.level ?? 'inferred', source, ...(page !== undefined && { page }), note }
  })
  const file: TransferFile = { schema: 'itrain.city-transfers/1', note: '站名不同、公开资料写明能换的站，由 tools/city-build.ts 照 pack.json 的 interchanges 生成。同名的在 network.json 的 nameGroups 里。', sources, interchanges: rows }
  return toText(file)
}

export async function buildCity(city: string): Promise<Record<(typeof BUILT)[number], string> & { readonly [TRANSFERS]?: string }> {
  const pack = readCity(city, 'pack') as CityPack, fleets = readCity(city, 'metro-fleets'), source = readCity(city, 'source/metro') as CitySourceFile, plain = withYard(buildCityNetwork(source, pack, readCityBerths(city)), readYard(city), pack), draft = withStructures(plain, readStructures(city)), repeats = repeatProblems(source.elements, pack, plain)
  if (repeats.length > 0) fail(repeats.join('\n'))
  const network: CityNetwork = { ...draft, hash: await contentHash(draft) }, limits = limitsOfCity(city, network, fleets, pack), transfers = transfersText(pack, network)
  const texts = { network: toText(network), 'metro-limits': limits, ...(transfers !== null && { [TRANSFERS]: transfers }) }, made: Readonly<Record<string, string>> = texts
  const textOf = (name: string) => made[name] ?? readFileSync(cityUrl(city, `${name}.json`), 'utf8')
  const files = await Promise.all([...HAND_WRITTEN, 'network', 'metro-limits', ...OPTIONAL.filter((name) => hasFile(city, name)), ...(transfers === null ? [] : [TRANSFERS]), ...PLAY.filter((name) => pack.status !== 'draft' && hasFile(city, name))].map(async (name) => { const text = textOf(name); return { name, bytes: Buffer.byteLength(text), hash: await contentHash(JSON.parse(text) as object) } }))
  const { version, attribution, license, licenseUrl, dataUrl } = network, { title, url, sha256, dataUntil, accessed, licence, level } = pack.extract
  return { ...texts, manifest: toText({ schema: 'itrain.city-manifest/1', id: pack.id, status: pack.status, version, attribution, license, licenseUrl, dataUrl, ...(pack.credits ? { credits: pack.credits } : {}), extract: { title, url, sha256, dataUntil, accessed, licence, level }, counts: { lines: network.lines.length, routes: network.routes.length, stations: network.lines.reduce((sum, { id }) => sum + placesOf(network, id).length, 0) }, ...(pack.roadSide.value === 'left' && { roadSide: 'left' }), ...viewOnlyOf(pack, network), ...partialsOf(pack), files }) }
}

const amountOf = (curve: CityCurve, key: 'cantMm' | 'deficiencyMm' | 'factor'): number => curve[key].value ?? fail(`curve 没有 ${key}`)
function fail(message: string): never { throw new Error(message) }
/** 做法同上海的 inferLimits，超高、欠超高和系数用这座城自己的 */
function limitRows(route: RouteGeometry, topKmh: number, curve: CityCurve): LimitRow[] {
  const { roundKmh, stepM } = METHOD, share = (amountOf(curve, 'cantMm') + amountOf(curve, 'deficiencyMm')) / amountOf(curve, 'factor')
  const radii = radiiOf(route), raw = radii.map((radiusM) => Math.min(topKmh, Math.floor(Math.sqrt(share * radiusM) / roundKmh + 1e-9) * roundKmh))
  // 环线首尾相接，前后各垫一圈再合并，接头处才不会断开
  const cells = route.loop ? mergeCells([...raw, ...raw, ...raw]).slice(raw.length, raw.length * 2) : mergeCells(raw)
  const ends = cells.flatMap((kmh, i) => (cells[i + 1] === kmh ? [] : [i + 1]))
  return ends.map((to, i): LimitRow => {
    const kmh = cells[to - 1] ?? topKmh, sharpestM = Math.round(radii.slice(ends[i - 1] ?? 0, to).reduce((least, radiusM) => Math.min(least, radiusM), Infinity))
    return [to === cells.length ? Math.round(route.lengthM * 100) / 100 : to * stepM, kmh, kmh < topKmh ? sharpestM : null]
  })
}

const CAP_NOTE = '每段的第 4 项是公开资料的来源编号：这一段有公开写明的限速（pack.json 的 caps），而且不高过弯道推定。限速的数是公开的，从哪里到哪里是照线网推的；来源是 inferred-cap 的，数也是推的。'
const MAP_NOTE = '来源是 map-cap 的照抄地图轨道上的标签，逐段轨道套，不是公开条目写明的，也算推定。'
const OWN_CAP = (city: string, isSwapped: boolean) => ({ title: '本城基本事实：推定的上限', publisher: '本项目', url: `data/${city}/pack.json`, date: '2026-12-25', accessed: '2026-12-25', scope: `由公开的说法推出的上限，理由写在 caps 里${isSwapped ? `；折返进出中间股道的侧向过岔，理由写在 data/${city}/berths.json` : ''}`, licence: '本项目整理的事实', level: 'inferred' })

function limitsOfCity(city: string, network: CityNetwork, fleets: unknown, { curve, lines, sources: known }: CityPack): string {
  const names = new Map(network.stations.map(({ id, name }) => [id, name.local ?? name.zh])), routes = createShanghaiRoutes(network as never) // 只用轨道和停靠点，和上海同一种写法
  const built = Object.fromEntries(network.routes.map(({ id }) => { const route = routes.route(id), topKmh = topKmhOf(fleets, id); const rows = capRows(limitRows(route, topKmh, curve), [...capSpans(route, lines, Number(cityFleetOf(fleets, id).lengthM?.value), (station) => names.get(station) ?? '', wayRanges(network.routes.find((own) => own.id === id)?.tracks.flatMap((index) => network.tracks[index] ?? []) ?? [], route.lengthM)), ...turnoutSpans(network.berths, route) ?? []]); return [id, { topKmh, lengthM: Math.round(route.lengthM * 100) / 100, rows }] }))
  const mapSource = Object.values(lines).flatMap(({ caps = [] }) => caps).find(({ kind, atM }) => kind === 'track' || atM !== undefined)?.source ?? ''
  // 只带上真用到的来源，没有公开限速的城市这份文件一个字节都不变
  const used = new Set(Object.values(built).flatMap(({ rows }) => rows.flatMap(([, , , source]) => source ?? []))), cited = Object.fromEntries([...used].sort().map((id) => { if (id === INFERRED_CAP) return [id, OWN_CAP(city, network.berths !== undefined)]; const from = id === MAP_CAP ? mapSource : id, { reuse: _reuse, ...source } = known[from] ?? fail(`没有来源 ${from}`); return [id, id === MAP_CAP ? { ...source, level: 'inferred' } : source] }))
  const standards = Object.fromEntries(Object.entries(curve.sources).map(([id, { reuse: _reuse, ...source }]) => [id, source]))
  const [from = '', tracks] = Object.entries(network.sources)[0] ?? [], accessed = tracks?.accessed ?? '', [publisher, licence] = from === 'osm-metro' ? ['OpenStreetMap contributors, ODbL 1.0', 'ODbL 1.0'] : [network.attribution, tracks?.licence ?? '']
  const head = {
    schema: 'itrain.city-limits/1', version: network.version,
    note: `分段限速，由 tools/city-build.ts 从 network.json 的轨道走向按弯道半径推出，${used.size > 0 ? '除了第 4 项写了来源的，' : ''}全部是推定，不是这条线的真实限速。算法和上海同一套，见 data/shanghai/metro-limits.md。每段写 [到哪里 m, 限速 km/h, 这一段最小半径 m 或 null]，null 是没有弯道限制，取代表列车的车速上限。没有查到这条线的设计最小半径，所以没有兜底，地图折线粗的地方可能偏低。${used.size > 0 ? CAP_NOTE : ''}${used.has(MAP_CAP) ? MAP_NOTE : ''}${curve.note ?? ''}`,
    sources: {
      ...standards, ...cited,
      network: { title: '本城线网包：轨道走向', publisher, url: `data/${city}/network.json`, date: accessed, accessed, scope: '地图折线，半径只能估计', licence, level: 'public' },
      fleets: { title: '本城车辆配置：代表列车的车速上限', publisher: 'isubway.me', url: `data/${city}/metro-fleets.json`, date: accessed, accessed, scope: '全线最高速度，不是区间限速', licence: '本项目整理的事实', level: 'inferred' },
    },
    method: { ...METHOD, cantMm: amountOf(curve, 'cantMm'), cantDeficiencyMm: amountOf(curve, 'deficiencyMm'), cantFactor: amountOf(curve, 'factor'), level: 'inferred' as const, source: curve.factor.source }, network: network.hash,
  }
  return limitsText({ ...head, routes: built } as never) // 排法与上海相同，只有格式名不同
}

export const readFiles = (city: string): CityFiles => ({
  pack: readCity(city, 'pack'), network: readCity(city, 'network'), doors: readCity(city, 'metro-doors'), forms: readCity(city, 'metro-forms'),
  fleets: readCity(city, 'metro-fleets'), power: readCity(city, 'metro-power'), limits: readCity(city, 'metro-limits'),
})

/** 这座城的全部 JSON，连原始子集和清单在内。streets/ 里只看它登记来源的那一份，格子由街道那套检查管。sources.json 是从这些汇总出来的，不再查 */
const jsonOf = (city: string): string[] => readdirSync(cityUrl(city, ''), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.json') && name !== 'sources.json' && (!name.startsWith('streets/') || name === 'streets/source.json')).sort()
/** 每份文件的来源写没写全 */
export const cityGaps = (city: string): string[] => jsonOf(city).flatMap((name) => sourceGaps(name, readCity(city, name.slice(0, -'.json'.length))))
export const isCityPack = (city: string): boolean => /^[a-z]+$/.test(city) && existsSync(cityUrl(city, 'pack.json'))

const saidOf = (line: CityPack['lines'][string] | undefined, name: string): string => {
  if (name.includes('小交路')) return '里程在全程的那条上核对'
  const through = line?.services?.find(({ kind }) => kind === 'through')
  if (through) return `${through.ref} 贯通，公开里程各线加起来比`
  const said = line?.lengthKm.value ?? line?.lengthKm.claims?.map(({ value }) => value).join(' 或 ') ?? '未知', between = line?.stationsKm.value
  return `公开 ${said} km${line?.lengthBetween ? '（只比首末站之间）' : line?.partial ? '（全线的，这里只收了一段，不比）' : ''}${between == null ? '' : `，首末站间 ${between} km`}`
}

/** 重建后逐字节比对，再逐份核对。不合格就抛错，合格返回要打印的几行 */
export async function checkCity(city: string): Promise<string> {
  const gaps = cityGaps(city)
  if (gaps.length > 0) throw new Error(`${city} 的来源没写全：\n${gaps.join('\n')}`)
  const texts = await buildCity(city)
  for (const name of BUILT) if (readFileSync(cityUrl(city, `${name}.json`), 'utf8') !== texts[name]) throw new Error(`${city}/${name}.json 与重建结果不同，请运行 node --import tsx tools/city-build.ts ${city}`)
  const linked = texts[TRANSFERS]
  if (linked === undefined ? hasFile(city, TRANSFERS) : !hasFile(city, TRANSFERS) || readFileSync(cityUrl(city, `${TRANSFERS}.json`), 'utf8') !== linked) throw new Error(`${city}/${TRANSFERS}.json ${linked === undefined ? '没有登记换乘却还在，请删掉' : `与重建结果不同，请运行 node --import tsx tools/city-build.ts ${city}`}`)
  if (hasRise(city) && readFileSync(cityUrl(city, 'track-rise.json'), 'utf8') !== riseText(city)) throw new Error(`${city}/track-rise.json 与重算结果不同，请运行 node --import tsx tools/city-rise.ts ${city}`)
  const files = readFiles(city), problems = [...cityProblems(files), ...berthDoorProblems(city, files.doors, files.network as CityNetwork), ...(hasFile(city, 'metro-traffic') ? trafficProblems(readCity(city, 'metro-traffic') as TrafficFile, files.network as CityNetwork) : []), ...(linked === undefined ? [] : transferProblems(readCity(city, TRANSFERS) as TransferFile, files.network as CityNetwork))]
  if (problems.length > 0) throw new Error(`${city} 不合格：\n${problems.join('\n')}`)
  const { name, status, lines } = files.pack as CityPack, { lines: own, routes, findings } = files.network as CityNetwork, limits = files.limits as LimitPack
  return [
    `城市包 ${name.zh}（${status}）：来源写全，重建逐字节一致，核对通过`,
    ...routes.map(({ id, line, name: routeName, stops, lengthM }) => {
      const rows = limits.routes[id]?.rows ?? []
      return `  ${id}：${stops.length} 站，量得 ${(lengthM / 1000).toFixed(2)} km，${saidOf(lines[line], routeName.zh)}；推定限速 ${rows.length} 段，最低 ${Math.min(...rows.map(([, kmh]) => kmh))}`
    }),
    ...own.map(({ id }) => { const { verified, inferred, unknown } = sideCounts(files.doors, files.network as CityNetwork, id); return `  ${id} 的开门侧：核定 ${verified} 站，推定 ${inferred} 站，未知 ${unknown} 站${viewReasonsOf(files.pack as CityPack, files.network as CityNetwork, id).map(({ note }) => `，先只能看：${note}`).join('')}` }),
    ...findings.map(({ route, kind, note }) => `  待看 [${kind}] ${route ?? ''} ${note}`),
  ].join('\n')
}
