import type { AutoAsk } from '../core/metro-auto.ts'
import { cabLookOf, frontLookOf, levelName, lineCabOf, wayOf, wayTitle, type Train } from '../line/metro-cabs.ts'
import type { Fleet } from '../line/metro-fleet.ts'
import { button, el } from './start.ts'
import { autoText } from './text.metro-auto.zh.ts'

// 选线页上「平时怎么开」那一块，和开车时的自动运行小台。只管画，什么时候做什么由 metro-auto-desk.ts 定。

const write = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value }

export interface WayCard { readonly node: HTMLElement; show(line: string, trains: readonly Train[], chosen: string, isUsual: boolean): void }
export interface WayCardActions { readonly onUsual: (isUsual: boolean) => void; readonly onTrain: (id: string) => void; readonly onBasis: () => void }
export function createWayCard({ onUsual, onTrain, onBasis }: WayCardActions): WayCard {
  const group = (className: string, label: string, ...children: HTMLElement[]): HTMLElement => {
    const node = el('div', className, ...children)
    node.setAttribute('role', 'group')
    node.setAttribute('aria-label', label)
    return node
  }
  const pick = (label: string, isUsual: boolean) => button(label, 'atlas-route', () => onUsual(isUsual))
  const manual = pick(autoText.manual, false), usual = pick(autoText.usual, true), name = el('strong', ''), later = el('span', 'metro-way-later'), cab = el('span', ''), note = el('span', 'metro-way-note')
  const trains = group('metro-way-picks metro-way-trains', autoText.trains)
  return {
    node: el('section', 'metro-way', trains, el('span', 'metro-way-label', autoText.title), name, later, cab, group('metro-way-picks', autoText.mode, manual, usual), note, button(autoText.basis, 'menu-link', onBasis)),
    show(line, all, chosen, isUsual) {
      const own = lineCabOf(line), way = wayOf(own.way.value), { tagged } = autoText
      trains.hidden = all.length < 2
      trains.replaceChildren(...all.map(({ fleet }) => {
        const node = button(fleet.name, 'atlas-route', () => onTrain(fleet.id))
        node.setAttribute('aria-pressed', String(fleet.id === chosen))
        return node
      }))
      write(name, own.way.value === 'unknown' ? way.name : tagged(wayTitle(own.way.value), levelName(own.way.level)))
      write(later, own.later?.value ?? '')
      write(cab, autoText.cab(tagged(cabLookOf(own.cab.value).name, levelName(own.cab.level)), tagged(frontLookOf(own.front.value).name, levelName(own.front.level))))
      write(usual, own.way.value === 'GoA1' ? autoText.standIn : autoText.usual)
      manual.setAttribute('aria-pressed', String(!isUsual))
      usual.setAttribute('aria-pressed', String(isUsual))
      write(note, isUsual ? way.who : way.manual?.value ?? autoText.manualNote)
    },
  }
}

/** 开车时顶上那一行：最高速度和平时怎么开，各带资料等级。车型、节数在它前面 */
export function wayLine(line: string, { topKmh, facts }: Fleet): string {
  const { way } = lineCabOf(line)
  // 设计能跑得更快的车，写现在运营的最高速，免得以为这趟开得到
  const { nowKmh } = facts
  return `${autoText.tagged(nowKmh ? autoText.topNow(nowKmh.value) : autoText.top(topKmh), autoText.fleetLevels[(nowKmh ?? facts.topKmh).level])} · ${way.value === 'unknown' ? wayOf(way.value).name : autoText.tagged(autoText.way(wayOf(way.value).name, way.value), levelName(way.level))}`
}

export interface PilotMoment { readonly isOn: boolean; readonly ask: AutoAsk | null; readonly kmh: number; readonly manualNote: string | null }
export interface PilotDesk { readonly node: HTMLElement; /** null 收起来 */ update(moment: PilotMoment | null): void; /** 空的就不写 */ setKeys(confirm: string, toggle: string): void }
export function createPilotDesk(onConfirm: () => void, onToggle: () => void): PilotDesk {
  const key = (): HTMLElement => { const node = el('kbd', ''); node.setAttribute('aria-hidden', 'true'); return node }
  const main = button('', 'metro-pilot-main', onConfirm), toggle = button('', 'metro-pilot-toggle', onToggle), mainName = el('span', ''), toggleName = el('span', ''), who = el('strong', ''), speed = el('span', 'metro-pilot-kmh'), note = el('p', 'metro-pilot-note'), mainKey = key(), toggleKey = key()
  main.append(mainName, mainKey)
  toggle.append(toggleName, toggleKey)
  const node = el('section', 'metro-pilot', el('p', 'metro-pilot-who', who, speed), main, toggle, note)
  node.setAttribute('aria-label', autoText.desk)
  node.hidden = true
  // 画面可以拖着转头，点在小台上的不算
  for (const type of ['pointerdown', 'wheel'] as const) node.addEventListener(type, (event) => event.stopPropagation())
  return {
    node,
    setKeys(confirm, next) { write(mainKey, confirm); write(toggleKey, next) },
    update(moment) {
      if (node.hidden !== (moment === null)) node.hidden = moment === null
      if (!moment) return
      const { isOn, ask, kmh, manualNote } = moment
      write(who, isOn ? autoText.isAuto : autoText.isManual)
      write(speed, autoText.kmh(kmh))
      if (main.hidden !== (ask === null)) main.hidden = ask === null
      if (ask) write(mainName, autoText.press[ask])
      write(toggleName, isOn ? autoText.takeOver : autoText.handBack)
      write(note, isOn ? '' : manualNote ?? '')
      node.classList.toggle('is-on', isOn)
    },
  }
}
