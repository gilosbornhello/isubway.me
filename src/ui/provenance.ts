import type { StripItem, StripReading } from '../line/station-facts-strip.ts'
import { button, el } from './start.ts'
import { stationText } from './text.stations.zh.ts'

// 资料条，见 docs/01 第 10 节。眼前的数字可不可信，从这里看。来源页在 source-list.ts。

const words = stationText.strip
type ItemName = keyof typeof words.items
const NAMES: readonly ItemName[] = ['mileage', 'limit', 'gradient', 'bend']
const write = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value }

/** 名字和一句话 */
export type StripNotes = readonly (readonly [name: string, says: string])[]
/** 供电的画法里哪一部分是示意 */
export interface PowerParts { readonly name: string; readonly says: string }
export interface ProvenanceStrip {
  /** 放进驾驶窗 */
  readonly node: HTMLElement
  /** null 收起来。power 是供电方式未知的说明，partial 是这条线只收了一段的说明，给了就各在下面多一行；parts 接在对向轨道那一句后面，不另占一行；notes 是再往下的几行 */
  show(reading: StripReading | null, power?: string | null, notes?: StripNotes, partial?: string | null, parts?: PowerParts | null): void
}

/** 四项写成字。三站和全网共用 */
export function stripWords({ from, mileageM, limitKmh, gradient, bend }: StripReading): Readonly<Record<ItemName, string>> {
  const say = <T>({ value }: StripItem<T>, format: (value: T) => string): string => (value === null ? stationText.unknown : format(value))
  return {
    mileage: say(mileageM, (m) => words.mileage(from, m)), limit: say(limitKmh, words.limit), gradient: say(gradient, words.gradient),
    bend: say(bend, ({ radiusM, hand, isEasing }) => (radiusM === null ? words.straight : words.bend(radiusM, hand, isEasing))),
  }
}

/** onToggle 给触屏用：点一下打开，再点一下收起 */
export function createProvenanceStrip(onToggle: () => void): ProvenanceStrip {
  const cells = NAMES.map((name) => {
    const value = el('dd', 'strip-value'), level = el('dd', 'strip-level')
    return { name, value, level, node: el('div', '', el('dt', '', words.items[name]), value, level) }
  })
  // 全网才画对向轨道；三站挑战在洞里，看不见。国铁股道在旁边才说
  const rail = [el('dt', '', words.mainRail), el('dd', '')] as const
  const drawn = el('dd', ''), note = el('div', 'strip-note', el('dt', '', words.mate), drawn, ...rail)
  const powerSays = el('dd', 'strip-value'), powerLevel = el('dd', 'strip-level', stationText.levels.unknown), powerRow = el('div', 'strip-power', el('dt', '', words.power), powerSays, powerLevel)
  powerLevel.dataset.level = 'unknown'
  powerRow.hidden = true
  // 说明出自开通公告，按公开写
  const partialSays = el('dd', 'strip-value'), partialLevel = el('dd', 'strip-level', stationText.levels.public), partialRow = el('div', 'strip-power strip-partial', el('dt', '', words.partial), partialSays, partialLevel)
  partialLevel.dataset.level = 'public'
  partialRow.hidden = true
  const list = el('dl', 'strip-list', ...cells.map(({ node }) => node), powerRow, partialRow, note), toggle = button(words.key, 'strip-key', onToggle)
  let noted = ''
  toggle.append(el('kbd', '', 'Tab'))
  toggle.title = words.keyHint
  toggle.setAttribute('aria-pressed', 'false')
  toggle.addEventListener('mousedown', (event) => event.preventDefault()) // 焦点不留在按钮上，接着按空格才是紧急制动
  // 底下的画面收拖动，按钮上的不算；手机上说明长了要滑着看，也不算
  for (const node of [toggle, list]) for (const type of ['pointerdown', 'wheel'] as const) node.addEventListener(type, (event) => event.stopPropagation(), { passive: true })
  list.setAttribute('aria-label', words.label)
  list.hidden = true
  return {
    node: el('div', 'strip', toggle, list),
    show(reading, power = null, notes = [], partial = null, parts = null) {
      if (list.hidden !== (reading === null)) {
        list.hidden = reading === null
        toggle.setAttribute('aria-pressed', String(reading !== null))
      }
      if (!reading) return
      note.hidden = reading.from !== 'route'
      write(drawn, `${words.mateNote}${parts ? `；${parts.name}的${parts.says}` : ''}`)
      const said = notes.flat().join()
      if (said !== noted) {
        noted = said
        for (const old of note.querySelectorAll('.is-more')) old.remove()
        note.append(...notes.flatMap(([name, says]) => [el('dt', 'is-more', name), el('dd', 'is-more', says)]))
      }
      for (const node of rail) node.hidden = !reading.mainRail
      if (reading.mainRail) write(rail[1], words.mainRailNote[reading.mainRail])
      if (powerRow.hidden !== (power === null)) powerRow.hidden = power === null
      write(powerSays, power ?? '')
      if (partialRow.hidden !== (partial === null)) partialRow.hidden = partial === null
      write(partialSays, partial ?? '')
      const says = stripWords(reading), levels: Readonly<Record<ItemName, StripItem<unknown>['level']>> = { mileage: reading.mileageM.level, limit: reading.limitKmh.level, gradient: reading.gradient.level, bend: reading.bend.level }
      for (const { name, value, level } of cells) {
        write(value, says[name])
        write(level, stationText.levels[levels[name]])
        if (level.dataset.level !== levels[name]) level.dataset.level = levels[name]
      }
    },
  }
}
