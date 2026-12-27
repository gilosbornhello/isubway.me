import { isBare } from '../line/gate-gaps.ts'
import { callsOf, doorOf, doorSourceOf, platformOf, type DoorFact, type DoorSide } from '../line/metro-doors.ts'
import type { ServiceId } from '../line/metro-fleet.ts'
import { button, el, openDialog } from './start.ts'
import { text } from './text.zh.ts'

// 开门侧怎么写给玩家看：选车页的小结和每站的标记、行程条上的一句、点开看的依据。资料没说清的就写没说清。

const words = text.metro.doors
/** 选车页上现在选的：哪条交路、停哪些站、哪种开法 */
export interface DoorTrip { readonly route: string; readonly stations: readonly string[]; readonly service: ServiceId | undefined }

/** 个人网站的站名留在来源页，这里写不下也没人认得 */
const publisherOf = (id: string): string => { const { publisher, scope } = doorSourceOf(id); return words.cited((publisher.split('，')[0] ?? publisher).replace(/^个人网站（.*）$/, '个人网站'), scope.includes('二手')) }

/** 行程条上：开哪边、按哪个键、凭什么，推定的写明。不知道就说为什么不知道。hasBareGate 是这一侧的站台门先没有画 */
export function doorLine({ side, why, level, source, single }: DoorFact, chooses: boolean, hasBareGate = false): string {
  const bare = hasBareGate ? [text.metro.gates.bare] : []
  if (side === null) return [words.unknown(words.doubts[why ?? 'absent']), words.eitherKey, words.bothDrawn, ...bare].join(' · ')
  const key = side === 'both' || !chooses ? words.eitherKey : words.key[side]
  return [words.opens[side], key, ...(source ? [publisherOf(source)] : []), ...(single ? [words.single] : []), ...(level === 'inferred' ? [words.levels.inferred] : []), ...bare].join(' · ')
}

/** 站名后面的小标记。它在站名按钮外面，不进按钮的名字 */
export function doorMark(route: string, station: string, service: ServiceId | undefined): HTMLElement {
  const { side } = doorOf(route, station, service), mark = el('span', `metro-side is-${side ?? 'unknown'}`, words.marks[side ?? 'unknown'])
  mark.title = side ? words.opens[side] : words.unknownShort
  return mark
}

export interface DoorCard { readonly node: HTMLElement; show(trip: DoorTrip): void }
export function createDoorCard(onBasis: () => void, onStations: () => void): DoorCard {
  const first = el('strong', ''), tally = el('span', ''), doubt = el('span', 'metro-inferred')
  return {
    node: el('section', 'metro-doors', first, tally, doubt, button(words.basis, 'menu-link', onBasis), button(text.metro.styles.open, 'menu-link', onStations)),
    show({ route, stations, service }) {
      const calls = callsOf(stations), facts = stations.map((station, i) => doorOf(route, station, service, calls[i])), count = (side: DoorSide | null) => facts.filter((fact) => fact.side === side).length
      // 起点的门本来就开着，玩家头一回开门是在下一站
      const next = facts[1]
      first.textContent = next ? words.nextStop(next.side ? words.opens[next.side] : words.unknownShort) : ''
      tally.textContent = words.tally(count('left'), count('right'), count('both'))
      const unknown = count(null)
      doubt.textContent = unknown ? words.tallyUnknown(unknown) : ''
      doubt.hidden = unknown === 0
    },
  }
}

/** 这条交路每一站的侧和出处。返回值用来关掉 */
export function openDoorBasis(root: HTMLElement, title: string, { route, stations, service }: DoorTrip, nameOf: (id: string) => string): () => void {
  const cited: string[] = []
  const numberOf = (source: string): number => { if (!cited.includes(source)) cited.push(source); return cited.indexOf(source) + 1 }
  const calls = callsOf(stations), rows = stations.map((station, i) => {
    const { side, why, level, source, note, single, also = [] } = doorOf(route, station, service, calls[i]), platform = platformOf(route, station)
    const says = [note ?? (side ? '' : words.doubts[why ?? 'absent']), source ? words.source([source, ...also].map(numberOf).join('、')) : '', single ? words.single : '', isBare(route, station, side) ? text.metro.gates.bare : '', platform ? words.platform(platform.value, numberOf(platform.source)) : ''].filter(Boolean)
    return el('li', '', el('strong', '', nameOf(station)), el('span', 'metro-fact', side ? words.opens[side] : words.unknownShort), el('span', `metro-level is-${level}`, words.levels[level]), el('span', 'metro-fact-note', says.join('；')))
  })
  const sources = cited.map((id) => {
    const { title: name, publisher, url, date, scope } = doorSourceOf(id), link = el('a', '', name)
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    return el('li', '', link, el('span', '', `${publisher}，${date}`), el('span', '', words.scope(scope)))
  })
  const close = openDialog(root, 'sources metro-basis', words.basisTitle(title), [
    button(text.sources.close, 'menu-secondary sources-close', () => close()),
    el('p', '', words.caveat), el('ul', 'metro-facts', ...rows), el('h2', '', words.sources), el('ol', 'metro-cited', ...sources),
  ], () => close())
  return close
}
