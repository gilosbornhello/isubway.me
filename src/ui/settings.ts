import { chooseDisplay, chooseSound, type DisplayChoice, type Quality, type SoundActions, type SoundChoice } from './pause.ts'
import { button, el, openDialog } from './start.ts'
import { openCities } from '../line/cities.ts'
import { settingsText as words, type KeyAction } from './text.settings.zh.ts'
import { text } from './text.zh.ts'

// 设置页，见 docs/01 第 6.5 节。改了就生效、就存下，没有「保存」按钮。声音和画质两块与暂停页是同一份。

const DIFFICULTIES = ['easy', 'driver', 'rules'] as const
const KEY_ORDER: readonly KeyAction[] = ['traction', 'brake', 'neutral', 'emergency', 'openLeft', 'openRight', 'close', 'creep', 'horn', 'view', 'pause', 'report', 'requestOverride', 'releaseEmergency']
const MOST_KEYS = 2
const TRIP_CHOICES: readonly number[] = [1, 2, 3, 4, 5, 6, 8, 10]

/** 与本机存储的设置同形，少了声音和画质那几项 */
export interface OwnSettings {
  readonly difficulty: (typeof DIFFICULTIES)[number]
  readonly showTopBar: boolean
  readonly showNextCode: boolean
  readonly maxTrips: number | null
  readonly cameraShake: number
  readonly cameraRecenter: boolean
  readonly largeText: boolean
}
export type KeyList = Readonly<Record<KeyAction, readonly string[]>>
/** 换键的结果。不成功时说明被哪个动作占着；usedBy 为 null 是这个键不能用 */
export type KeyChange = { readonly ok: true; readonly keys: KeyList } | { readonly ok: false; readonly usedBy: KeyAction | null }
export interface SettingsData {
  readonly own: OwnSettings
  readonly keys: KeyList
  readonly display: DisplayChoice
  readonly sound: SoundChoice
  readonly reportCount: number
}
export interface SettingsActions extends SoundActions {
  /** 返回 false 表示生效了但没存下 */
  readonly onChange: (change: Partial<OwnSettings>) => boolean
  readonly onQuality: (quality: Quality) => void
  readonly onReduceFlashing: (isOn: boolean) => void
  readonly onKeys: (action: KeyAction, codes: readonly string[]) => KeyChange
  readonly onResetKeys: () => KeyList
  readonly onResetHints: () => void
  /** 打开已记的挑错。关掉以后用 showCount 报现在有几条 */
  readonly onReports: (showCount: (count: number) => void) => void
  /** 返回 false 表示没删掉。成功后由调用方重新打开网页 */
  readonly onClear: () => boolean
  readonly onClose: () => void
}

/** 返回值用来关掉 */
export function openSettings(root: HTMLElement, { own, keys, display, sound, reportCount }: SettingsData, actions: SettingsActions): () => void {
  const status = el('p', 'settings-status')
  status.setAttribute('role', 'status')
  const say = (line: string): void => { status.textContent = line }
  const change = (next: Partial<OwnSettings>): void => say(actions.onChange(next) ? '' : words.notSaved)
  const section = (name: keyof typeof words.sections, ...content: HTMLElement[]): HTMLElement => {
    const node = el('section', `settings-${name}`, el('h2', '', words.sections[name]), ...content)
    node.setAttribute('aria-label', words.sections[name])
    return node
  }
  const note = (line: string): HTMLElement => el('p', 'settings-note', line)
  const check = (label: string, name: 'showTopBar' | 'showNextCode' | 'cameraRecenter' | 'largeText'): HTMLElement => {
    const input = el('input', '')
    input.type = 'checkbox'
    input.checked = own[name]
    input.addEventListener('change', () => change({ [name]: input.checked }))
    return el('label', 'settings-check', input, label)
  }

  const difficulty = el('fieldset', 'settings-choices', el('legend', '', words.difficulty), ...DIFFICULTIES.map((value) => {
    const input = el('input', '')
    input.type = 'radio'
    input.name = 'settings-difficulty' // 开始页上另有一组，不能同名
    input.checked = value === own.difficulty
    input.addEventListener('change', () => change({ difficulty: value }))
    return el('label', 'settings-check', input, words.difficulties[value])
  }))

  const trips = el('select', ''), counts = [...new Set([...TRIP_CHOICES, ...(own.maxTrips === null ? [] : [own.maxTrips])])].sort((a, b) => a - b)
  for (const count of [null, ...counts]) {
    const option = el('option', '', count === null ? words.unlimited : words.trips(count))
    option.value = String(count ?? '')
    option.selected = count === own.maxTrips
    trips.append(option)
  }
  trips.addEventListener('change', () => change({ maxTrips: trips.value === '' ? null : Number(trips.value) }))

  const shake = el('input', ''), shakeNow = el('span', '', `${own.cameraShake}%`)
  for (const [name, value] of [['type', 'range'], ['min', '0'], ['max', '100'], ['step', '5']] as const) shake.setAttribute(name, value)
  shake.value = String(own.cameraShake)
  shakeNow.setAttribute('aria-hidden', 'true') // 滑块自己会报数
  shake.addEventListener('input', () => {
    shakeNow.textContent = `${shake.value}%`
    change({ cameraShake: shake.valueAsNumber })
  })

  const keyTable = createKeyTable(keys, actions, say)
  const clearing = createClear(actions.onClear, say)
  const reports = button(text.review.reports(reportCount), 'menu-secondary', () => actions.onReports((count) => { reports.textContent = text.review.reports(count) }))
  const page = el('div', 'settings-body',
    section('drive', difficulty, note(words.difficultyNote), check(words.showTopBar, 'showTopBar'), check(words.showNextCode, 'showNextCode'), note(words.nextCodeNote), el('label', 'settings-line', words.maxTrips, trips), note(words.maxTripsNote)),
    section('picture', chooseDisplay(display, actions), el('label', 'settings-line settings-shake', words.shake, shake, shakeNow), check(words.recenter, 'cameraRecenter'), check(words.largeText, 'largeText')),
    section('sound', chooseSound(sound, actions)),
    section('keys', note(words.keysNote), ...keyTable),
    section('others', note(words.touchNote), note(words.padNote)),
    section('data', reports, button(words.resetHints, 'menu-secondary', () => { actions.onResetHints(); say(words.hintsReset) }), clearing),
  )
  return openDialog(root, 'settings', words.title, [button(words.done, 'menu-primary settings-done', actions.onClose), status, page], actions.onClose)
}

function createKeyTable(first: KeyList, { onKeys, onResetKeys }: SettingsActions, say: (line: string) => void): HTMLElement[] {
  let keys = first, stopWaiting = (): void => undefined
  const { keyName } = text.hud, table = el('ul', 'settings-table')
  /** 等下一个键。监听挂在按钮上，焦点走开就不等了 */
  function wait(node: HTMLButtonElement, action: KeyAction, index: number): void {
    stopWaiting()
    const before = node.textContent, onBlur = (): void => stopWaiting()
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      const { code } = event
      if (code === 'Escape') { stopWaiting(); return }
      const codes = [...keys[action]]
      codes[index] = code
      const result = onKeys(action, codes)
      if (!result.ok) {
        say(result.usedBy ? words.taken(keyName(code), words.names[result.usedBy]) : code === 'Tab' ? words.tabTaken : words.unusable(keyName(code)))
        return // 接着等，直接再按一个就行
      }
      stopWaiting()
      keys = result.keys
      say(words.changed(words.names[action], keyName(code)))
      draw(action, index)
    }
    stopWaiting = () => {
      node.removeEventListener('keydown', onKey)
      node.removeEventListener('blur', onBlur)
      node.classList.remove('is-waiting')
      node.textContent = before
      stopWaiting = () => undefined
    }
    node.classList.add('is-waiting')
    node.textContent = words.waiting
    node.addEventListener('keydown', onKey)
    node.addEventListener('blur', onBlur)
    node.focus()
  }
  /** 重画以后焦点放回刚才那个键 */
  function draw(focused?: KeyAction, at = 0): void {
    table.replaceChildren(...KEY_ORDER.map((action) => {
      const name = words.names[action]
      const chips = keys[action].map((code, i) => {
        const chip = button(keyName(code), 'settings-key', () => wait(chip, action, i))
        chip.setAttribute('aria-label', words.change(name, keyName(code)))
        return chip
      })
      const more = button(words.addKey, 'settings-key is-more', () => wait(more, action, keys[action].length))
      more.setAttribute('aria-label', words.add(name))
      const all = chips.length < MOST_KEYS ? [...chips, more] : chips
      if (action === focused) queueMicrotask(() => all[at]?.focus())
      return el('li', '', el('span', '', name), el('span', 'settings-chips', ...all))
    }))
  }
  draw()
  return [table, button(words.resetKeys, 'menu-secondary', () => { stopWaiting(); keys = onResetKeys(); draw(); say(words.keysReset) })]
}

/** 问一遍再删 */
function createClear(onClear: () => boolean, say: (line: string) => void): HTMLElement {
  const ask = button(words.clear, 'menu-secondary settings-danger', () => swap(true)), cancel = button(words.clearCancel, 'menu-secondary', () => swap(false))
  const sure = button(words.clearSure, 'menu-secondary settings-danger', () => { if (!onClear()) say(words.clearFailed) })
  const question = el('div', 'settings-sure', el('p', '', words.clearNote, openCities().length > 1 ? words.clearCities : ''), cancel, sure)
  question.hidden = true
  function swap(isAsking: boolean): void {
    ask.hidden = isAsking
    question.hidden = !isAsking
    ;(isAsking ? cancel : ask).focus()
  }
  return el('div', 'settings-clear', ask, question)
}
