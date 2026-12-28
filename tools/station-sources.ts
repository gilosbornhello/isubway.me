// 把 data/ 下各份资料里登记的来源汇总成一份，给来源页看，断网也列得出。
// 用法：node --import tsx tools/station-sources.ts         重写 data/stations/sources.json 和各城自己的 data/<城市>/sources.json
// 改了任何一份资料的来源后都要重跑；data:check 会核对它是不是最新的。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CITIES } from '../src/line/cities.ts'
import type { StreetIndex } from '../src/line/street-tiles-load.ts'
import type { SourceItem, SourceList } from '../src/ui/source-list.ts'

export const SOURCES_FILE = new URL('../data/stations/sources.json', import.meta.url)
const DATA = new URL('../data/', import.meta.url)

/** 每份资料给玩家看的名字，先列的先写。没列到的用文件名 */
const PACK_NAMES: Readonly<Record<string, string>> = {
  'lines/cn-shanghai-1/line.json': '三站线路', 'vehicles/sh-01a06.json': '三站列车', 'stations/cn-shanghai-1.json': '三站车站卡', 'dwell/dwell.json': '停站秒数',
  'shanghai/network.json': '全网线路', 'shanghai/corrections.json': '停靠站更正', 'shanghai/city.json': '城市', 'shanghai/corridor.json': '三站沿线',
  'shanghai/metro-doors.json': '开门侧', 'shanghai/metro-forms.json': '站台形式', 'shanghai/metro-gates.json': '站台门', 'shanghai/metro-power.json': '供电方式', 'shanghai/metro-fleets.json': '全网车辆', 'shanghai/metro-drive.json': '全网开法', 'shanghai/metro-limits.json': '全网限速', 'shanghai/metro-cabs.json': '各线驾驶室和开法', 'shanghai/metro-stations.json': '车站造型',
  'shanghai/track-rise.json': '轨道高低', 'shanghai/metro-sound.json': '声音', 'shanghai/metro-weather.json': '雨天黏着', 'shanghai/metro-traffic.json': '行车间隔', 'shanghai/metro-rides.json': '首页短程', 'shanghai/metro-transfers.json': '站名不同的换乘', 'shanghai/street-scenes.json': '沿线街景', 'shanghai/minpu-bridge.json': '闵浦二桥', 'shanghai/streets/source.json': '沿线街道',
  'shanghai/research/lines-01-09.json': '1–9 号线逐站资料', 'shanghai/research/lines-10-18-pujiang.json': '10–18 号线和浦江线逐站资料',
  'shanghai/research/maglev.json': '磁浮线逐站资料', 'shanghai/research/airport-line.json': '市域机场线资料',
}
/** 原始快照的来源已写在线网包里；种子和生成物同源，逐站资料的精简版、由资料生成的 maglev.json、airport.json 也是 */
// 上海以外的城各有自己的总表，来源页开哪座城就列哪座城的，不混在这里
const SKIPPED = /^(sources\/|(?!shanghai\/|stations\/|vehicles\/|lines\/)[a-z]+\/|shanghai\/source\/|shanghai\/manifest\.json|shanghai\/(maglev|airport)\.json|stations\/(sources|research)\.json)|\.seed\.json$/

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)

/** 有标题又有网址的就是一条来源，不管登记在 sources 里还是跟在某条事实后面 */
function findSources(node: unknown, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) for (const item of node as unknown[]) findSources(item, found)
  else if (isRecord(node)) {
    if (textOf(node.title) !== undefined && textOf(node.url) !== undefined) found.push(node)
    else for (const item of Object.values(node)) findSources(item, found)
  }
  return found
}

/** 山脚高度从高程资料推出来，它的许可要求把声明照原文写在来源页上，接在那一条的说明后面 */
const noticesOf = (data: unknown): string => (isRecord(data) && Array.isArray(data.notices) ? (data.notices as unknown[]).flatMap((notice) => textOf(notice) ?? []).join(' ') : '')

/** 只有上海以外的城才有的 */
const CITY_NAMES: Readonly<Record<string, string>> = { 'pack.json': '城市资料', 'city-trees.json': '树和作物', 'metro-traffic.json': '班次间隔', 'city-sights.json': '地标和山', 'sight-shapes.json': '地标外形', 'street-style.json': '街道样子' }

export function sourceListOf(packs: readonly { readonly file: string; readonly data: unknown }[], city = 'shanghai'): SourceList {
  const found = new Map<string, { item: Omit<SourceItem, 'used'>; used: string[] }>()
  for (const { file, data } of packs) {
    const pack = PACK_NAMES[file] ?? PACK_NAMES[file.replace(/^[a-z]+\//, 'shanghai/')] ?? CITY_NAMES[file.replace(/^[a-z]+\//, '')] ?? file.replace(/^.*\/|\.json$/g, '')
    for (const source of findSources(data)) {
      const title = textOf(source.title) ?? '', url = textOf(source.url) ?? '', key = `${url} ${title}`
      const publisher = textOf(source.publisher), own = (textOf(source.caveat) ?? textOf(source.scope))?.replace(/；查询：.*$/s, ''), note = isRecord(data) && isRecord(data.sources) && source === data.sources.dem ? [own, noticesOf(data)].filter(Boolean).join('。') : own, visited = /^(\S+) 访问$/.exec(textOf(source.date) ?? '')?.[1]
      const checked = textOf(source.accessed) ?? textOf(source.checked) ?? visited, published = textOf(source.published) ?? (visited === undefined ? textOf(source.date) : undefined)
      const item = { title, ...(publisher !== undefined && { publisher }), url, ...(note !== undefined && { note }), ...(checked !== undefined && { checked }), ...(published !== undefined && { published }) }, known = found.get(key)
      if (!known) { found.set(key, { item, used: [pack] }); continue }
      known.item = { ...item, ...known.item } // 先读到的没写的几项，用后面的补上
      if (!known.used.includes(pack)) known.used.push(pack)
    }
  }
  // 街道目录里列了几家，这里就有几家；几座城用到同一家只列一次
  const credits = new Map((city === 'shanghai' ? streetIndexes() : [streetIndexOf(city)].filter((index) => index !== null)).flatMap((index) => index.credits).map((credit) => [`${credit.url} ${credit.name}`, credit]))
  const until = packs.flatMap(({ data }) => (isRecord(data) ? [textOf(data.cutoff)] : [])).find((said) => said !== undefined), cutoff = [until, dwellFile().gaps[city]].flatMap((said) => said ?? []).join('。') || undefined
  const manifest = JSON.parse(readFileSync(new URL(`${city}/manifest.json`, DATA), 'utf8')) as { readonly attribution?: string; readonly license?: string; readonly licenseUrl?: string; readonly dataUrl?: string; readonly credits?: SourceList['more'] }
  return {
    schema: 'itrain.sources/1', attribution: manifest.attribution ?? '', license: manifest.license ?? '', licenseUrl: manifest.licenseUrl ?? '', copyrightUrl: manifest.dataUrl ?? '', ...(cutoff !== undefined && { cutoff }), ...(manifest.credits && { more: manifest.credits }), credits: [...credits.values()],
    sources: [...found.values()].map(({ item, used }) => ({ ...item, used })),
  }
}

interface DwellSources { readonly sources: Readonly<Record<string, unknown>>; readonly default: { readonly source: string }; readonly cities: Readonly<Record<string, { readonly source: string }>>; readonly gaps: Readonly<Record<string, string>> }
const DWELL = 'dwell/dwell.json', dwellFile = (): DwellSources => JSON.parse(readFileSync(new URL(DWELL, DATA), 'utf8')) as DwellSources
/** 停站秒数各城放在一份里，每座城只列自己用到的那条来源 */
function dwellPackOf(city: string): { file: string; data: unknown } { const { sources, cities, default: usual } = dwellFile(), { source } = cities[city] ?? usual; return { file: DWELL, data: { sources: { [source]: sources[source] } } } }

/** 读入 data/ 下全部资料包，登记过名字的在前，其余按文件名 */
export function readPacks(): { file: string; data: unknown }[] {
  const order = Object.keys(PACK_NAMES), rank = (file: string) => { const at = order.indexOf(file); return at < 0 ? order.length : at }
  return readdirSync(DATA, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.json') && !SKIPPED.test(file))
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)).map((file) => ({ file, data: JSON.parse(readFileSync(new URL(file, DATA), 'utf8')) as unknown })).concat(dwellPackOf('shanghai'))
}
/** 一座城自己的资料：人写的、工具写的都算，原始快照、街道格子和总表自己不算 */
export function readCityPacks(city: string): { file: string; data: unknown }[] {
  const files = readdirSync(new URL(`${city}/`, DATA)).filter((file) => file.endsWith('.json') && !/^(manifest|sources)\.json$/.test(file)), streets = existsSync(new URL(`${city}/streets/source.json`, DATA)) ? ['streets/source.json'] : []
  // 城市资料里登记得最全，放最后：别的几份用到了哪条，先写哪份
  return [...[...files.filter((file) => file !== 'pack.json').sort(), ...streets, 'pack.json'].map((file) => ({ file: `${city}/${file}`, data: JSON.parse(readFileSync(new URL(`${city}/${file}`, DATA), 'utf8')) as unknown })), dwellPackOf(city)]
}
const streetIndexOf = (city: string): StreetIndex | null => { const file = new URL(`${city}/streets/index.json`, DATA); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as StreetIndex : null }
/** 接进程序的各城，上海除外 */
export const sourceCities = (): string[] => CITIES.flatMap(({ id }) => (id === 'shanghai' ? [] : [id]))
export const citySourcesFile = (city: string): URL => new URL(`${city}/sources.json`, DATA)
/** 进了构建的各城的街道目录，上海在前 */
export const streetIndexes = (): StreetIndex[] => readdirSync(DATA).map((city) => `${city}/streets/index.json`).filter((file) => existsSync(new URL(file, DATA)) && !SKIPPED.test(file))
  .sort((a, b) => Number(b.startsWith('shanghai/')) - Number(a.startsWith('shanghai/')) || (a < b ? -1 : 1)).map((file) => JSON.parse(readFileSync(new URL(file, DATA), 'utf8')) as StreetIndex)
export const formatSources = (list: SourceList): string => `${JSON.stringify(list, null, 1)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = sourceListOf(readPacks())
  writeFileSync(SOURCES_FILE, formatSources(list))
  console.log(`来源总表：${list.sources.length} 份`)
  for (const city of sourceCities()) {
    const own = sourceListOf(readCityPacks(city), city)
    writeFileSync(citySourcesFile(city), formatSources(own))
    console.log(`${city}：${own.sources.length} 份`)
  }
}
