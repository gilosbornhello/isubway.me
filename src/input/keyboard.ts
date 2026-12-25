import { actionFor, conflictsIn, DEFAULT_BINDINGS, type Action, type Bindings } from './actions.ts'

export interface KeySink {
  /** 返回 false 表示现在不收，键盘就不拦浏览器的默认行为 */
  press(action: Action, source: string, timeMs: number): boolean
  release(action: Action, source: string, timeMs: number): void
}

export interface Keyboard {
  /** 键位表有冲突时抛 RangeError */
  setBindings(bindings: Bindings): void
  detach(): void
}

const TEXT_FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

export function attachKeyboard(target: EventTarget, sink: KeySink, initial: Bindings = DEFAULT_BINDINGS): Keyboard {
  let bindings = checked(initial)
  /** 记下按下时的动作，中途改键也能正确松开 */
  const held = new Map<string, Action>()

  const onKeyDown = (event: Event): void => {
    const { code, repeat, metaKey, ctrlKey, altKey, timeStamp } = event as KeyboardEvent // 只监听键盘事件
    if (metaKey) {
      // macOS 按着 Command 时，其他键松开不会有通知，不先松开就会一直按着
      for (const [heldCode, action] of held) sink.release(action, heldCode, timeStamp)
      held.clear()
    }
    if (metaKey || ctrlKey || altKey || isTextField(event.target)) return
    if (repeat) {
      if (held.has(code)) event.preventDefault()
      return
    }
    const action = actionFor(bindings, code)
    if (!action || !sink.press(action, code, timeStamp)) return
    held.set(code, action)
    event.preventDefault()
  }

  const onKeyUp = (event: Event): void => {
    const { code, timeStamp } = event as KeyboardEvent // 只监听键盘事件
    const action = held.get(code)
    if (!action) return
    held.delete(code)
    sink.release(action, code, timeStamp)
    event.preventDefault() // 焦点在按钮上时，松开空格会触发点击
  }

  target.addEventListener('keydown', onKeyDown)
  target.addEventListener('keyup', onKeyUp)
  return {
    setBindings(next) { bindings = checked(next) },
    detach() {
      target.removeEventListener('keydown', onKeyDown)
      target.removeEventListener('keyup', onKeyUp)
    },
  }
}

function checked(bindings: Bindings): Bindings {
  const [conflict] = conflictsIn(bindings)
  if (conflict) throw new RangeError(`${conflict.code} 绑了两个动作：${conflict.actions.join('、')}`)
  return bindings
}

function isTextField(target: EventTarget | null): boolean {
  return target !== null && 'tagName' in target && TEXT_FIELDS.has(String(target.tagName))
}
