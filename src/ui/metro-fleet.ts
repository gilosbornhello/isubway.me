import { sourceOf, type Fact, type Fleet, type FleetFacts, type Service } from '../line/metro-fleet.ts'
import { button, el, openDialog } from './start.ts'
import { text } from './text.zh.ts'

// 选车页上的车辆卡、开法按钮，和点开看的依据。哪些是查到的、哪些是推定，都写在明处。

const words = text.metro.fleet
type FactName = keyof typeof words.facts
/** 卡片上写出来的几项 */
const SHOWN: readonly FactName[] = ['type', 'cars', 'lengthM', 'widthM', 'doorsPerCar', 'topKmh']
const ALL: readonly FactName[] = [...SHOWN, 'heightM', 'startAccelMs2', 'fullForceToKmh', 'serviceBrakeMs2', 'emergencyBrakeMs2', 'automation']
const factOf = (facts: FleetFacts, name: FactName): Fact<string | number> | undefined => facts[name]

/** 开车时最上面那条写的车。节数是推定的，在节数后面标出来 */
export const trainName = ({ name, facts }: Fleet): string => (facts.cars.level === 'inferred' ? name.replace(/ 节 ?/, ` 节（${words.levels.inferred}）`) : name)

export interface FleetCard { readonly node: HTMLElement; show(fleet: Fleet): void }
export function createFleetCard(onBasis: () => void): FleetCard {
  const name = el('strong', ''), size = el('span', ''), auto = el('span', 'metro-auto', words.driverless), inferred = el('span', 'metro-inferred')
  return {
    node: el('section', 'metro-fleet', name, size, auto, inferred, button(words.basis, 'menu-link', onBasis)),
    show(fleet) {
      name.textContent = fleet.name
      size.textContent = words.size(fleet, fleet.facts.nowKmh?.value)
      auto.hidden = !fleet.isDriverless
      const guessed = SHOWN.filter((key) => fleet.facts[key]?.level === 'inferred').map((key) => words.facts[key])
      inferred.textContent = guessed.length ? words.inferred(guessed.join('、')) : words.allPublic
    },
  }
}

export interface ServiceOption { readonly name: string; readonly note: string; readonly isOn: boolean; readonly onPick: () => void }
export interface ServicePicker { readonly node: HTMLElement; show(options: readonly ServiceOption[]): void }
export function createServicePicker(): ServicePicker {
  const list = el('div', 'metro-services'), note = el('p', 'metro-service-note'), node = el('div', 'metro-service', list, note)
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', words.service)
  return {
    node,
    show(options) {
      node.hidden = options.length === 0
      list.replaceChildren(...options.map(({ name, isOn, onPick }) => {
        const pick = button(name, 'atlas-route', onPick)
        pick.setAttribute('aria-pressed', String(isOn))
        return pick
      }))
      note.textContent = options.find(({ isOn }) => isOn)?.note ?? ''
    },
  }
}

/** 返回值用来关掉 */
export function openFleetBasis(root: HTMLElement, lineName: string, { name, remark, facts }: Fleet, services: readonly (Omit<Service, 'id'> & { readonly also?: string })[]): () => void {
  const cited: string[] = []
  /** 同一个来源只编一个号 */
  const numberOf = (source: string): number => { if (!cited.includes(source)) cited.push(source); return cited.indexOf(source) + 1 }
  const row = (label: string, value: string, { level, source, also, note }: Pick<Fact<unknown>, 'level' | 'source' | 'note'> & { readonly also?: string }): HTMLElement =>
    el('li', '', el('strong', '', label), el('span', 'metro-fact', value), el('span', `metro-level is-${level}`, words.levels[level]), el('span', 'metro-fact-note', words.cite(note ?? '', [source, ...(also ? [also] : [])].map(numberOf).join('、'))))
  const rows = ALL.flatMap((key) => {
    const fact = factOf(facts, key)
    return fact ? [row(words.facts[key], words.value(key, fact.value), fact)] : []
  })
  const calls = services.map((service) => row(service.name, words.stops(service.stops.length), service)), sources = cited.map((id) => {
    const { title, publisher, url, date, scope } = sourceOf(id), isWeb = url.startsWith('https://'), link = isWeb ? el('a', '', title) : el('strong', '', title)
    if (link instanceof HTMLAnchorElement) {
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
    return el('li', '', link, el('span', '', `${publisher}，${date}`), el('span', '', words.scope(scope)))
  })
  const close = openDialog(root, 'sources metro-basis', words.basisTitle(lineName, name), [
    button(text.sources.close, 'menu-secondary sources-close', () => close()),
    el('p', '', words.caveat), ...(remark ? [el('p', '', remark)] : []),
    el('ul', 'metro-facts', ...rows), ...(calls.length ? [el('h2', '', words.service), el('ul', 'metro-facts', ...calls)] : []),
    el('h2', '', words.sources), el('ol', 'metro-cited', ...sources),
  ], () => close())
  return close
}
