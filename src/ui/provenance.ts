import type { StripItem, StripReading } from '../line/station-facts-strip.ts'
import { button, el } from './start.ts'
import { stationText } from './text.stations.zh.ts'

// 资料条，见 docs/01 第 10 节。眼前的数字可不可信，从这里看。来源页在 source-list.ts。

const words = stationText.strip
type ItemName = keyof typeof words.items
const NAMES: readonly ItemName[] = ['mileage', 'limit', 'gradient', 'bend']
const write = (node: Element, value: string): void => { if (node.textContent !== value) node.textContent = value }

export interface ProvenanceStrip {
  /** 放进驾驶窗 */
  readonly node: HTMLElement
  /** null 收起来。power 是供电方式未知的说明，给了就在下面多一行 */
  show(reading: StripReading | null, power?: string | null): void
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
  const powerSays = el('dd', 'strip-value'), powerLevel = el('dd', 'strip-level', stationText.levels.unknown), powerRow = el('div', 'strip-power', el('dt', '', words.power), powerSays, powerLevel)
  powerLevel.dataset.level = 'unknown'
  powerRow.hidden = true
  const list = el('dl', 'strip-list', ...cells.map(({ node }) => node), powerRow), toggle = button(words.key, 'strip-key', onToggle)
  toggle.append(el('kbd', '', 'Tab'))
  toggle.title = words.keyHint
  toggle.setAttribute('aria-pressed', 'false')
  toggle.addEventListener('mousedown', (event) => event.preventDefault()) // 焦点不留在按钮上，接着按空格才是紧急制动
  // 底下的画面收拖动，按钮上的不算
  for (const type of ['pointerdown', 'wheel'] as const) toggle.addEventListener(type, (event) => event.stopPropagation(), { passive: true })
  list.setAttribute('aria-label', words.label)
  list.hidden = true
  return {
    node: el('div', 'strip', toggle, list),
    show(reading, power = null) {
      if (list.hidden !== (reading === null)) {
        list.hidden = reading === null
        toggle.setAttribute('aria-pressed', String(reading !== null))
      }
      if (!reading) return
      if (powerRow.hidden !== (power === null)) powerRow.hidden = power === null
      write(powerSays, power ?? '')
      const says = stripWords(reading), levels: Readonly<Record<ItemName, StripItem<unknown>['level']>> = { mileage: reading.mileageM.level, limit: reading.limitKmh.level, gradient: reading.gradient.level, bend: reading.bend.level }
      for (const { name, value, level } of cells) {
        write(value, says[name])
        write(level, stationText.levels[levels[name]])
        if (level.dataset.level !== levels[name]) level.dataset.level = levels[name]
      }
    },
  }
}
