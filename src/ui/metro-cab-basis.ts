import { cabLookOf, cabSourceOf, frontLookOf, levelName, lineCabOf, wayOf, wayTitle, type CabFact, type Train } from '../line/metro-cabs.ts'
import { dwellOfCity, dwellSourceOf } from '../line/metro-dwell.ts'
import { button, el, openDialog } from './start.ts'
import { autoText } from './text.metro-auto.zh.ts'

// 平时怎么开、信号、驾驶室和车头凭什么这样写：逐项写等级、说明和来源。点开才载入。

/** 停站秒数的来源不在驾驶室那份资料里，用这个编号另取 */
const DWELL = 'dwell'
type RowName = keyof typeof autoText.rows

/** 返回值用来关掉 */
export function openCabBasis(root: HTMLElement, lineName: string, line: string, trains: readonly Train[]): () => void {
  const cited: string[] = [], own = lineCabOf(line), way = wayOf(own.way.value), cab = cabLookOf(own.cab.value), front = frontLookOf(own.front.value)
  const numberOf = (id: string): number => { if (!cited.includes(id)) cited.push(id); return cited.indexOf(id) + 1 }
  const row = (name: RowName, { level, sources, note }: CabFact<unknown>, value: string, more = ''): HTMLElement =>
    el('li', '', el('strong', '', autoText.rows[name]), el('span', 'metro-fact', value), el('span', `metro-level is-${level === 'official' || level === 'secondary' ? 'public' : level}`, levelName(level)), el('span', 'metro-fact-note', autoText.cite([more, note ?? ''].filter(Boolean).join('。'), sources.map(numberOf))))
  const plain = (name: RowName, fact: CabFact<string | number>): HTMLElement => row(name, fact, autoText.value(name, fact.value))
  const dwell = dwellOfCity(), dwellNote = [dwell.note, dwell.stationsNote ?? ''].filter(Boolean).join('。')
  const rows = [
    row('way', own.way, wayTitle(own.way.value)), ...(own.later ? [plain('later', own.later)] : []), plain('signal', own.signal), plain('topKmh', own.topKmh),
    row('cab', own.cab, cab.name, cab.note), row('cab', cab.look, cab.look.value), row('front', own.front, front.name), row('front', front.look, front.look.value),
    row('steps', way.steps, autoText.steps(way.steps.value)), ...(way.manual ? [plain('manual', way.manual)] : []), ...(own.byHand ? [plain('byHand', own.byHand)] : []), ...(own.stand ? [plain('stand', own.stand)] : []),
    own.dwell ? plain('dwell', own.dwell) : row('dwell', { value: null, level: dwell.level === 'public' ? 'secondary' : 'inferred', sources: [DWELL], note: dwellNote }, autoText.dwell(dwell.ordinaryS, dwell.transferS, dwell.hubS)),
  ]
  const others = trains.flatMap(({ fleet, facts }) => (facts ? [el('h2', '', autoText.others(fleet.name)), el('ul', 'metro-facts', ...(['model', 'cars', 'lengthM', 'doorsPerCar'] as const).flatMap((name) => { const fact = facts[name]; return fact ? [plain(name, fact)] : [] }))] : []))
  const sources = cited.map((id) => {
    const { title, publisher, url, date, scope } = id === DWELL ? dwellSourceOf(dwell) : cabSourceOf(id), link = url.startsWith('https://') ? el('a', '', title) : el('strong', '', title)
    if (link instanceof HTMLAnchorElement) {
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
    return el('li', '', link, el('span', '', `${publisher}，${date}`), el('span', '', autoText.scope(scope)))
  })
  const close = openDialog(root, 'sources metro-basis', autoText.basisTitle(lineName), [
    button(autoText.close, 'menu-secondary sources-close', () => close()), el('p', '', autoText.caveat), el('ul', 'metro-facts', ...rows), ...others, el('h2', '', autoText.sources), el('ol', 'metro-cited', ...sources),
  ], () => close())
  return close
}
