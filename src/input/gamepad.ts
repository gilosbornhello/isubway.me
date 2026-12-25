import type { Action } from './actions.ts'
import { EMERGENCY_HOLD_MS, type HandleMotion } from './mapper.ts'

// 手柄控制器，映射见 docs/01 第 3.2 节。浏览器不发按键事件，由页面每帧来问一次。
// 按钮编号是网页标准布局的，只认浏览器说是标准布局的手柄，别的按钮对不上号，不猜。

export const DEAD_ZONE = 0.08
const BUTTON = { a: 0, b: 1, x: 2, y: 3, leftShoulder: 4, rightShoulder: 5, leftTrigger: 6, rightTrigger: 7, back: 8, start: 9, leftStick: 10, rightStick: 11, up: 12, down: 13, left: 14, right: 15 } as const

/** b 和 x 是表里没有的两件事。不放在手柄上，停过了或紧急制动以后就得另找键盘 */
const PAD_ACTIONS: readonly (readonly [number, Action])[] = [
  [BUTTON.a, 'neutral'], [BUTTON.b, 'releaseEmergency'], [BUTTON.x, 'requestOverride'], [BUTTON.y, 'creep'], [BUTTON.start, 'pause'],
  [BUTTON.leftStick, 'horn'], [BUTTON.rightStick, 'view'], [BUTTON.down, 'close'], [BUTTON.left, 'openLeft'], [BUTTON.right, 'openRight'],
]
/** 盖着暂停、结算这类页面时，这几个键用来选和按 */
export type MenuMove = 'previous' | 'next' | 'ok'
const MENU_MOVES: Readonly<Partial<Record<number, MenuMove>>> = { [BUTTON.up]: 'previous', [BUTTON.left]: 'previous', [BUTTON.down]: 'next', [BUTTON.right]: 'next', [BUTTON.a]: 'ok' }

/** 只要用到的部分，浏览器的 Gamepad 符合这个形状 */
export interface PadState {
  readonly connected: boolean
  readonly mapping: string
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[]
}
export interface PadSink {
  press(action: Action, source: string, timeMs: number): boolean
  release(action: Action, source: string, timeMs: number): void
  /** 返回 false 表示现在不收 */
  move(motion: HandleMotion, timeMs: number): boolean
  /** 现在盖着菜单就处理掉并返回 true，这个键不再当驾驶键 */
  menu(move: MenuMove): boolean
  /** 开着车按十字键上：看资料条，或开关地标名 */
  onUp?(): void
  /** 按了 Back：自动运行时接手或交还 */
  onBack?(): void
  /** 手柄上有任何动作 */
  onUse(): void
  /** 用着的手柄断开了 */
  onLost(): void
}
export interface Pad { poll(nowMs: number): void }

/** 去掉死区，余下的行程重新铺满 0 至 1，刚出死区时不会跳一下 */
export const depthOf = (value: number): number => (value < DEAD_ZONE ? 0 : Math.min(1, (value - DEAD_ZONE) / (1 - DEAD_ZONE)))

export function createPad(read: () => readonly (PadState | null)[], sink: PadSink): Pad {
  /** 正在用的那只在浏览器列表里的位置 */
  let index: number | null = null
  let down = new Set<number>()
  const sent = new Map<number, Action>()
  let isEmergency = false
  /** 上次送出去的扳机。null 是不收，要先松到底才重新算 */
  let rate: number | null = null

  const triggersOf = ({ buttons }: PadState): number => {
    const brake = depthOf(buttons[BUTTON.leftTrigger]?.value ?? 0)
    return brake > 0 ? -brake : depthOf(buttons[BUTTON.rightTrigger]?.value ?? 0) // 两个都压着，听制动的
  }
  const downIn = ({ buttons }: PadState): Set<number> => new Set(buttons.flatMap(({ pressed }, i) => (pressed && i !== BUTTON.leftTrigger && i !== BUTTON.rightTrigger ? [i] : [])))

  function lose(nowMs: number): void {
    for (const [button, action] of sent) sink.release(action, `pad:${button}`, nowMs)
    sent.clear()
    if (isEmergency) sink.release('emergency', 'pad', nowMs)
    isEmergency = false
    index = null
    sink.onLost()
  }

  function readButtons(now: Set<number>, nowMs: number): void {
    for (const button of now) {
      if (down.has(button)) continue
      const move = MENU_MOVES[button]
      if (move && sink.menu(move)) continue
      if (button === BUTTON.up) sink.onUp?.()
      if (button === BUTTON.back) sink.onBack?.()
      const action = PAD_ACTIONS.find(([own]) => own === button)?.[1]
      if (action && sink.press(action, `pad:${button}`, nowMs)) sent.set(button, action)
    }
    for (const [button, action] of sent) {
      if (now.has(button)) continue
      sent.delete(button)
      sink.release(action, `pad:${button}`, nowMs)
    }
    const isBoth = now.has(BUTTON.leftShoulder) && now.has(BUTTON.rightShoulder)
    if (isBoth === isEmergency) return
    // 两个键一起按已经不会是误碰，不用再等 0.3 秒，所以当作早就按着了
    if (isBoth) isEmergency = sink.press('emergency', 'pad', nowMs - EMERGENCY_HOLD_MS)
    else {
      isEmergency = false
      sink.release('emergency', 'pad', nowMs)
    }
  }

  function readTriggers(next: number, nowMs: number): void {
    if (rate === null) {
      if (next === 0) rate = 0
      return
    }
    if (next === 0 && rate === 0) return
    // 压着不动也每帧问一次：中间暂停过的话，要松开重压才算
    rate = sink.move({ type: 'lean', rate: next }, nowMs) ? next : null
  }

  return {
    poll(nowMs) {
      const pads = read()
      if (index === null) {
        const found = pads.findIndex((pad) => pad?.connected && pad.mapping === 'standard'), pad = pads[found]
        if (!pad) return
        index = found
        down = downIn(pad) // 刚接上时按着的，是为了让浏览器认出它，不算操作
        rate = triggersOf(pad) === 0 ? 0 : null
        return
      }
      const pad = pads[index]
      if (!pad?.connected) {
        lose(nowMs)
        return
      }
      const now = downIn(pad), next = triggersOf(pad)
      if (next !== 0 || [...now].some((button) => !down.has(button))) sink.onUse()
      readButtons(now, nowMs)
      down = now
      readTriggers(next, nowMs)
    },
  }
}
