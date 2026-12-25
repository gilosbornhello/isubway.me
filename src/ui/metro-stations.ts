import type { StyleFact } from '../line/station-styles.ts'
import { button, el, openDialog } from './start.ts'
import { text } from './text.zh.ts'

// 车站造型凭什么画成这样：登记过的逐站写依据、限制和来源，其余只报个数。全部是示意。

const words = text.metro.styles

/** 返回值用来关掉 */
export function openStationBasis(root: HTMLElement, title: string, stations: readonly string[], factOf: (station: string) => StyleFact | null, nameOf: (id: string) => string): () => void {
  const cited: StyleFact['source'][] = [], known = stations.flatMap((station) => { const fact = factOf(station); return fact ? [{ station, fact }] : [] })
  const numberOf = (source: StyleFact['source']): number => { if (!cited.includes(source)) cited.push(source); return cited.indexOf(source) + 1 }
  const rows = known.map(({ station, fact: { basis, limit, source, isOwnDesign } }) => el('li', '',
    el('strong', '', nameOf(station)), el('span', 'metro-fact', basis), el('span', 'metro-level is-inferred', isOwnDesign ? words.own : words.inferred), el('span', 'metro-fact-note', isOwnDesign ? limit : words.cite(limit, numberOf(source)))))
  const sources = cited.map(({ title: name, publisher, url, date, scope }) => {
    const link = el('a', '', name)
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    return el('li', '', link, el('span', '', `${publisher}，${date}`), el('span', '', words.scope(scope)))
  })
  const close = openDialog(root, 'sources metro-basis', words.title(title), [
    button(text.sources.close, 'menu-secondary sources-close', () => close()),
    el('p', '', words.caveat), el('p', '', words.people),
    ...(rows.length ? [el('ul', 'metro-facts', ...rows)] : []), el('p', '', words.rest(stations.length - known.length)),
    ...(sources.length ? [el('h2', '', words.sources), el('ol', 'metro-cited', ...sources)] : []),
  ], () => close())
  return close
}
