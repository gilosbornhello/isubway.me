import { el, button, openDialog } from './start.ts'
import { settingsText, touchText } from './text.settings.zh.ts'
import { text } from './text.zh.ts'

// 触屏操作：左边一列按钮，右边拉杆和紧急制动。各占自己的一栏，不压驾驶窗。只显示和转告，不判断能不能做。

const words = touchText
export type TouchAction = keyof typeof words.buttons
export interface TouchDeckOptions {
  /** 要哪些按钮，写什么字。没写的不放 */
  readonly names: Readonly<Partial<Record<TouchAction, string>>>
  /** 平时收着，用得上才出来 */
  readonly whenReady: readonly TouchAction[]
  readonly onPress: (action: TouchAction, timeMs: number) => void
  readonly onRelease: (action: TouchAction, timeMs: number) => void
}
/** 手机上按键把台面的灯盖住了，这两盏另外放一份：停准了没有，门关好了没有 */
export type TouchLamps = Readonly<Record<(typeof LAMPS)[number], boolean>>
const LAMPS = ['aligned', 'locked'] as const

export interface TouchDeck {
  /** 放进 .hud 里 */
  readonly nodes: readonly HTMLElement[]
  /** 拉杆的感应区 */
  readonly lever: HTMLElement
  readonly track: HTMLElement
  /** position 是 -1 至 1 */
  update(position: number, percent: string, ready: readonly string[], pressed: readonly string[], lamps: TouchLamps): void
  rename(names: TouchDeckOptions['names']): void
  isHeld(action: TouchAction): boolean
  releaseAll(): void
  close(): void
}

const ORDER: readonly TouchAction[] = ['openLeft', 'openRight', 'close', 'creep', 'horn', 'requestOverride', 'releaseEmergency']

export function createTouchDeck({ names, whenReady, onPress, onRelease }: TouchDeckOptions): TouchDeck {
  const held = new Set<TouchAction>(), nodes = new Map<TouchAction, HTMLButtonElement>()
  function create(action: TouchAction): HTMLButtonElement {
    const node = el('button', `touch-key touch-${action}`, el('span', '', names[action] ?? words.buttons[action])), release = (timeMs: number): void => { if (held.delete(action)) onRelease(action, timeMs) }
    node.type = 'button'
    node.hidden = names[action] === undefined
    node.addEventListener('mousedown', (event) => event.preventDefault()) // 不抢焦点
    node.addEventListener('pointerdown', ({ button: which, pointerId, timeStamp }) => {
      if (which !== 0 || held.has(action)) return
      node.setPointerCapture(pointerId)
      held.add(action)
      onPress(action, timeStamp)
    })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) node.addEventListener(type, ({ timeStamp }) => release(timeStamp))
    node.addEventListener('click', ({ detail, timeStamp }) => {
      if (detail !== 0) return // 手指已由上面处理，这里只管读屏软件和键盘
      held.add(action)
      onPress(action, timeStamp)
      release(timeStamp)
    })
    nodes.set(action, node)
    return node
  }
  const left = el('div', 'touch-left', ...ORDER.map(create)), emergency = create('emergency')
  emergency.append(el('small', '', words.emergencyNote))
  const knob = el('span', 'touch-knob'), percentNow = el('span', 'touch-percent'), track = el('span', 'touch-track', knob)
  const lever = el('div', 'touch-lever', percentNow, el('span', 'touch-end', words.lever.up), track, el('span', 'touch-end', words.lever.down))
  lever.setAttribute('aria-hidden', 'true') // 读数在仪表里已经有
  const right = el('div', 'touch-right', lever, emergency)
  for (const node of [left, right]) {
    node.setAttribute('role', 'group')
    node.setAttribute('aria-label', words.deck)
    node.addEventListener('contextmenu', (event) => event.preventDefault()) // 长按会弹菜单，还会打断按住
  }
  const signs = LAMPS.map((name) => ({ name, node: el('span', '', text.hud.lamps[name]) })), lights = el('div', 'touch-lamps', ...signs.map(({ node }) => node))
  lights.setAttribute('aria-hidden', 'true') // 读屏软件在仪表里读
  let shown = ''
  return {
    nodes: [left, right, lights], lever, track,
    update(position, percent, ready, pressed, lamps) {
      const next = `${position} ${percent} ${ready.join()} ${pressed.join()} ${LAMPS.map((name) => lamps[name]).join()}`
      if (next === shown) return
      shown = next
      knob.style.top = `${(1 - position) * 50}%`
      percentNow.textContent = percent
      for (const { name, node } of signs) node.classList.toggle('is-on', lamps[name])
      for (const [action, node] of nodes) {
        node.classList.toggle('is-ready', ready.includes(action))
        node.classList.toggle('is-down', pressed.includes(action))
        if (whenReady.includes(action)) node.hidden = !ready.includes(action)
      }
    },
    rename(next) {
      for (const [action, node] of nodes) {
        const label = node.querySelector('span')
        if (label) label.textContent = next[action] ?? words.buttons[action]
        node.hidden = next[action] === undefined || whenReady.includes(action)
      }
      shown = ''
    },
    isHeld: (action) => held.has(action),
    releaseAll() { for (const action of [...held]) { held.delete(action); onRelease(action, performance.now()) } },
    close() { for (const node of [left, right, lights]) node.remove() },
  }
}

/** 竖着拿时盖住，横过来由调用方关掉。设置仍然进得去 */
export function openRotate(root: HTMLElement, isDriving: boolean, onSettings: () => void, exit: { readonly label: string; readonly onExit: () => void }): () => void {
  return openDialog(root, 'pause touch-turn', words.rotate.title, [
    el('p', '', isDriving ? words.rotate.body : words.rotate.choosing),
    el('div', 'pause-actions', button(settingsText.open, 'menu-secondary', onSettings), button(exit.label, 'menu-secondary', exit.onExit)),
  ], () => undefined)
}
