// 把 data/ 下各份资料里登记的来源汇总成一份，给来源页看，断网也列得出。
// 用法：node --import tsx tools/station-sources.ts         重写 data/stations/sources.json
// 改了任何一份资料的来源后都要重跑；data:check 会核对它是不是最新的。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { SourceItem, SourceList } from '../src/ui/source-list.ts'

export const SOURCES_FILE = new URL('../data/stations/sources.json', import.meta.url)
const DATA = new URL('../data/', import.meta.url)

/** 每份资料给玩家看的名字，先列的先写。没列到的用文件名 */
const PACK_NAMES: Readonly<Record<string, string>> = {
  'lines/cn-shanghai-1/line.json': '三站线路', 'vehicles/sh-01a06.json': '三站列车', 'stations/cn-shanghai-1.json': '三站车站卡',
  'shanghai/network.json': '全网线路', 'shanghai/corrections.json': '停靠站更正', 'shanghai/city.json': '城市', 'shanghai/corridor.json': '三站沿线',
  'shanghai/metro-doors.json': '开门侧', 'shanghai/metro-forms.json': '站台形式', 'shanghai/metro-power.json': '供电方式', 'shanghai/metro-fleets.json': '全网车辆', 'shanghai/metro-drive.json': '全网开法', 'shanghai/metro-limits.json': '全网限速', 'shanghai/metro-cabs.json': '各线驾驶室和开法', 'shanghai/metro-stations.json': '车站造型',
  'shanghai/metro-sound.json': '声音', 'shanghai/metro-rides.json': '首页短程', 'shanghai/street-scenes.json': '沿线街景', 'shanghai/minpu-bridge.json': '闵浦二桥',
  'shanghai/research/lines-01-09.json': '1–9 号线逐站资料', 'shanghai/research/lines-10-18-pujiang.json': '10–18 号线和浦江线逐站资料',
}
/** 原始快照的来源已写在线网包里；种子和生成物同源，逐站资料的精简版也是 */
const SKIPPED = /^(sources\/|shanghai\/source\/|shanghai\/manifest\.json|stations\/(sources|research)\.json)|\.seed\.json$/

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

export function sourceListOf(packs: readonly { readonly file: string; readonly data: unknown }[]): SourceList {
  const found = new Map<string, { item: Omit<SourceItem, 'used'>; used: string[] }>()
  for (const { file, data } of packs) {
    const pack = PACK_NAMES[file] ?? file.replace(/^.*\/|\.json$/g, '')
    for (const source of findSources(data)) {
      const title = textOf(source.title) ?? '', url = textOf(source.url) ?? '', key = `${url} ${title}`
      const publisher = textOf(source.publisher), note = (textOf(source.caveat) ?? textOf(source.scope))?.replace(/；查询：.*$/s, ''), visited = /^(\S+) 访问$/.exec(textOf(source.date) ?? '')?.[1]
      const checked = textOf(source.accessed) ?? textOf(source.checked) ?? visited, published = textOf(source.published) ?? (visited === undefined ? textOf(source.date) : undefined)
      const item = { title, ...(publisher !== undefined && { publisher }), url, ...(note !== undefined && { note }), ...(checked !== undefined && { checked }), ...(published !== undefined && { published }) }, known = found.get(key)
      if (!known) { found.set(key, { item, used: [pack] }); continue }
      known.item = { ...item, ...known.item } // 先读到的没写的几项，用后面的补上
      if (!known.used.includes(pack)) known.used.push(pack)
    }
  }
  const manifest = JSON.parse(readFileSync(new URL('shanghai/manifest.json', DATA), 'utf8')) as Record<string, string>
  return {
    schema: 'itrain.sources/1', attribution: manifest.attribution ?? '', license: manifest.license ?? '', licenseUrl: manifest.licenseUrl ?? '', copyrightUrl: manifest.dataUrl ?? '',
    sources: [...found.values()].map(({ item, used }) => ({ ...item, used })),
  }
}

/** 读入 data/ 下全部资料包，登记过名字的在前，其余按文件名 */
export function readPacks(): { file: string; data: unknown }[] {
  const order = Object.keys(PACK_NAMES), rank = (file: string) => { const at = order.indexOf(file); return at < 0 ? order.length : at }
  return readdirSync(DATA, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.json') && !SKIPPED.test(file))
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)).map((file) => ({ file, data: JSON.parse(readFileSync(new URL(file, DATA), 'utf8')) as unknown }))
}
export const formatSources = (list: SourceList): string => `${JSON.stringify(list, null, 1)}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = sourceListOf(readPacks())
  writeFileSync(SOURCES_FILE, formatSources(list))
  console.log(`来源总表：${list.sources.length} 份`)
}
