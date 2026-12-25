import type { Line } from '../line/schema.ts'
import { button, el, openDialog } from './start.ts'
import { stationText } from './text.stations.zh.ts'

// 来源页，见 docs/01 第 10 节。只列文字和网址，不外连，断网也看得到。

/** 由 tools/station-sources.ts 汇总，存在 data/stations/sources.json */
export interface SourceItem { readonly title: string; readonly publisher?: string; readonly url: string; readonly note?: string; /** 我们查阅的日子 */ readonly checked?: string; /** 资料自己的日期 */ readonly published?: string; readonly used: readonly string[] }
export interface SourceList { readonly schema: 'itrain.sources/1'; readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly copyrightUrl: string; readonly sources: readonly SourceItem[] }

/** list 为 null 是还没下载到：先列线路包里的几份，并说清楚不全 */
export function openSourceList(root: HTMLElement, line: Pick<Line, 'sources' | 'alignment'>, list: SourceList | null): () => void {
  const own = stationText.list, url = (address: string) => el('span', 'sources-url', address)
  const items: readonly SourceItem[] = list?.sources ?? Object.values(line.sources).map(({ title, url: address, caveat, accessed }) => ({ title, url: address, note: caveat, checked: accessed, used: [] }))
  const isOutside = ({ url: address }: SourceItem): boolean => /^https?:/.test(address), outside = items.filter(isOutside), inside = items.filter((item) => !isOutside(item))
  const row = ({ title, publisher, url: address, note, checked, published, used }: SourceItem) => el('li', '', el('strong', '', title), url(address),
    el('span', '', [publisher, note, published && stationText.published(published), checked && stationText.checked(checked)].filter(Boolean).join(' · ')), ...(used.length > 0 ? [el('span', '', own.used(used))] : []))
  const close = openDialog(root, 'sources source-list', own.title, [
    button(stationText.close, 'menu-secondary sources-close', () => close()), // 放最前面，打开时焦点在它上面，不会一开就滚到底
    el('p', '', stationText.levelsNote), el('p', '', own.train), el('p', '', own.offline),
    el('h2', '', own.osm), el('p', 'sources-osm', list?.attribution ?? `© ${line.alignment.attribution}`), el('p', '', own.osmNote),
    ...(list ? [el('p', '', own.osmLicense(list.license)), el('p', '', url(list.licenseUrl)), el('p', '', url(list.copyrightUrl))] : [el('p', '', url(line.alignment.sourceUrl)), el('p', 'sources-partial', own.partial)]),
    el('h2', '', own.outside(outside.length)), el('ul', '', ...outside.map(row)),
    ...(inside.length > 0 ? [el('h2', '', own.own), el('ul', '', ...inside.map(row))] : []),
  ], () => close())
  return close
}
