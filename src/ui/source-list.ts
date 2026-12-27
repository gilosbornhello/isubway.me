import type { Line } from '../line/schema.ts'
import type { StreetCredit } from '../line/street-tiles-load.ts'
import { button, el, openDialog } from './start.ts'
import { text } from './text.zh.ts'
import { stationText } from './text.stations.zh.ts'

// 来源页，见 docs/01 第 10 节。只列文字和网址，不外连，断网也看得到。

/** 由 tools/station-sources.ts 汇总，存在 data/stations/sources.json */
export interface SourceItem { readonly title: string; readonly publisher?: string; readonly url: string; readonly note?: string; /** 我们查阅的日子 */ readonly checked?: string; /** 资料自己的日期 */ readonly published?: string; readonly used: readonly string[] }
export interface SourceList { readonly schema: 'itrain.sources/1'; readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly copyrightUrl: string; /** 资料查到哪一天 */ readonly cutoff?: string; /** 线网以外另取自别家的，由清单带来 */ readonly more?: readonly { readonly scope: string; readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly dataUrl: string }[]; /** 地图里用到的每一家，由街道目录带来 */ readonly credits: readonly StreetCredit[]; readonly sources: readonly SourceItem[] }

/** list 为 null 是还没下载到：先列线路包里的几份，并说清楚不全。bare 是没有三站资料的城，线路包是上海的，不列 */
export function openSourceList(root: HTMLElement, line: Pick<Line, 'sources' | 'alignment'>, list: SourceList | null, bare: { readonly attribution: string; readonly copyrightUrl: string } | null = null): () => void {
  const own = stationText.list, url = (address: string) => el('span', 'sources-url', address)
  const items: readonly SourceItem[] = list?.sources ?? (bare ? [] : Object.values(line.sources)).map(({ title, url: address, caveat, accessed }) => ({ title, url: address, note: caveat, checked: accessed, used: [] }))
  const isOutside = ({ url: address }: SourceItem): boolean => /^https?:/.test(address), outside = items.filter(isOutside), inside = items.filter((item) => !isOutside(item))
  const row = ({ title, publisher, url: address, note, checked, published, used }: SourceItem) => el('li', '', el('strong', '', title), url(address),
    el('span', '', [publisher, note, published && stationText.published(published), checked && stationText.checked(checked)].filter(Boolean).join(' · ')), ...(used.length > 0 ? [el('span', '', own.used(used))] : []))
  const credited = ({ what, name, author, via, url: address, license, licenseUrl, changes }: StreetCredit) => el('li', '', el('strong', '', what), el('span', '', name), el('span', '', own.credit.author(author, via)), url(address),
    el('span', '', own.credit.license(license)), url(licenseUrl), el('span', '', own.credit.changes(changes)))
  const owner = list?.attribution ?? bare?.attribution ?? `© ${line.alignment.attribution}`
  const also = (list?.more ?? []).map(({ scope, attribution, license, licenseUrl, dataUrl }) => el('li', '', el('strong', '', attribution), url(dataUrl), el('span', '', scope), el('span', '', own.credit.license(license)), url(licenseUrl)))
  const close = openDialog(root, 'sources source-list', own.title, [
    button(stationText.close, 'menu-secondary sources-close', () => close()), // 放最前面，打开时焦点在它上面，不会一开就滚到底
    ...(list?.cutoff ? [el('p', 'sources-cutoff', list.cutoff)] : []), el('p', '', stationText.levelsNote), el('p', '', text.zoom.schematic), el('p', '', text.zoom.mouth), ...(bare ? [] : [el('p', '', own.train)]), el('p', '', own.offline),
    el('h2', '', own.osm), el('p', 'sources-osm', owner), ...(also.length > 0 ? [el('p', '', own.also), el('ul', 'sources-maps', ...also)] : []), el('p', '', bare ? own.osmNoteBare(owner) : own.osmNote),
    ...(list ? [el('ul', 'sources-maps', ...list.credits.map(credited))] : [el('p', '', url(bare?.copyrightUrl ?? line.alignment.sourceUrl)), el('p', 'sources-partial', bare ? own.partialBare : own.partial)]),
    el('h2', '', own.outside(outside.length)), el('ul', '', ...outside.map(row)),
    ...(inside.length > 0 ? [el('h2', '', own.own), el('ul', '', ...inside.map(row))] : []),
  ], () => close())
  return close
}
