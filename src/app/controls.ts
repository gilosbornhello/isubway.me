import type { Handle } from '../core/index.ts'
import type { Action, Bindings } from '../input/actions.ts'
import { createPad } from '../input/gamepad.ts'
import type { HandleMotion } from '../input/mapper.ts'
import { attachLever, positionOf, watchTouchView } from '../input/touch.ts'
import { keyWords, type InputSource, type KeyWords } from '../ui/key-words.ts'
import { text } from '../ui/text.zh.ts'
import { touchText } from '../ui/text.settings.zh.ts'
import type { TouchAction, TouchDeck, TouchDeckOptions, TouchLamps } from '../ui/touch.ts'
import { moveIn, readPads, type MenuPage } from './pad-menu.ts'
import { touchPart } from './parts.ts'

// 键盘以外的操作：触屏和手柄控制器，三站和全网共用。只转告，不认识内核。触屏的按钮用到才载入。

export interface ControlsOptions {
  /** 弹窗放这里 */
  readonly root: HTMLElement
  /** 驾驶界面，触屏的两栏放进去 */
  readonly hud: HTMLElement
  /** 驾驶窗，手指在上面转头和缩放 */
  readonly window: HTMLElement
  readonly names: TouchDeckOptions['names']
  readonly whenReady: readonly TouchAction[]
  readonly bindings: () => Bindings
  readonly handle: () => Handle
  readonly press: (action: Action, source: string, timeMs: number) => boolean
  readonly release: (action: Action, source: string, timeMs: number) => void
  readonly move: (motion: HandleMotion, timeMs: number) => boolean
  readonly canLook: () => boolean
  readonly onDrag: (rightPx: number, downPx: number) => void
  readonly onDragEnd: () => void
  /** 正数是拉远 */
  readonly onZoom: (step: number) => void
  /** 提示里的键该怎么写变了 */
  readonly onWords: (words: KeyWords) => void
  /** 手柄控制器断开：暂停并清零 */
  readonly onPadLost: () => void
  /** 竖过来了：停下。没在开车时什么也不用做 */
  readonly onPortrait: () => void
  readonly isDriving: () => boolean
  /** 没有弹窗时，十字键在这里面走。现在用不着就给 null */
  readonly page?: () => MenuPage | null
  /** 自动运行时手柄上的主按钮和接手。confirm 返回 false 表示不是系统在开，A 照常回零 */
  readonly pilot?: { confirm(): boolean; toggle(): void }
  /** 关掉以后调用 onClose */
  readonly onSettings?: () => void
  readonly onExit: () => void
}
export interface Controls {
  /** 每帧一次，在走仿真之前 */
  poll(nowMs: number): void
  update(ready: readonly string[], handle: Handle, lamps: TouchLamps): void
  rename(names: TouchDeckOptions['names']): void
  /** 键位改了 */
  rekey(): void
  /** 暂停：手指还按着也不算了 */
  stop(): void
  /** 竖着，盖着提示 */
  readonly isBlocked: boolean
  /** 屏上有一套手指按的键时，台面上画的要盖住多少，见 CabReading.cover */
  readonly cover: 'keys' | 'all' | null
  /** 竖屏提示重新放到最上面，别的弹窗后来才打开时用 */
  raise(): void
  /** 手柄控制器断开后的说明，继续以后收走 */
  readonly notice: string | null
  settle(): void
  close(): void
}

export function createControls(options: ControlsOptions): Controls {
  const { root, hud, bindings, press, release, move } = options
  const coarse = window.matchMedia('(pointer: coarse)'), portrait = window.matchMedia('(orientation: portrait)'), short = window.matchMedia('(max-height: 500px)')
  let source: InputSource = 'keys', names = options.names, deck: TouchDeck | null = null, lever: { stop(): void } | null = null
  let isClosed = false, isLoading = false, notice: string | null = null, closeRotate: (() => void) | null = null, touchUi: typeof import('../ui/touch.ts') | null = null

  function use(next: InputSource): void {
    if (next === 'touch') showDeck()
    if (source === next) return
    source = next
    options.onWords(keyWords(source, bindings()))
  }

  // ---- 触屏 ----

  function showDeck(): void {
    if (deck || isLoading) return
    isLoading = true
    touchPart.load().then((module) => {
      if (isClosed) return
      touchUi = module
      deck = module.createTouchDeck({
        names, whenReady: options.whenReady,
        onPress(action, timeMs) { press(action, `touch:${action}`, timeMs) }, onRelease: (action, timeMs) => release(action, `touch:${action}`, timeMs),
      })
      const { track, lever: node } = deck
      lever = attachLever(node, { handle: options.handle, travelPx: () => Math.max(40, track.clientHeight / 2), onMove: (handle, timeMs) => move({ type: 'lever', handle }, timeMs) })
      hud.append(...deck.nodes)
      hud.classList.add('is-touch')
      turn()
    }).catch((error: unknown) => {
      isLoading = false // 下次碰屏幕再试
      console.error(error)
    })
  }
  /** 只管用手指开的。电脑上把窗口拉得很窄不算 */
  function turn(): void {
    const isUp = portrait.matches && deck !== null
    if (!isUp) {
      closeRotate?.()
      closeRotate = null
    } else if (!closeRotate && touchUi) {
      options.onPortrait()
      closeRotate = touchUi.openRotate(root, options.isDriving(), () => options.onSettings?.(), { label: text.restart.exit, onExit: options.onExit })
    }
  }
  const onPointer = ({ pointerType }: PointerEvent): void => { if (pointerType !== 'mouse') use('touch') }
  const onKey = (): void => use('keys')
  watchTouchView(options.window, { canStart: options.canLook, onDrag: options.onDrag, onDragEnd: options.onDragEnd, onPinch: options.onZoom })
  root.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('keydown', onKey, true)
  portrait.addEventListener('change', turn)
  if (coarse.matches) use('touch')

  // ---- 手柄控制器 ----

  const pad = createPad(readPads, {
    press(action, from, timeMs) {
      const confirm = action === 'releaseEmergency' ? hud.querySelector<HTMLElement>('.hud-confirm:not([hidden])') : null // 规章档要先确认门关好
      confirm?.click()
      return confirm ? false : press(action, from, timeMs)
    },
    release, move,
    menu: (to) => moveIn(root, options.page?.() ?? null, to) || (to === 'ok' && (options.pilot?.confirm() ?? false)),
    onBack: () => options.pilot?.toggle(),
    onUp() {
      // 车外是开关地标名，驾驶室里是看资料条，看得见哪个就点哪个
      const node = [...hud.querySelectorAll<HTMLElement>('.sight-names, .strip-key')].find((own) => own.getClientRects().length > 0)
      if (options.isDriving()) node?.click()
    },
    onUse: () => use('pad'),
    onLost() {
      if (options.isDriving()) notice = touchText.padLost
      options.onPadLost()
      use(coarse.matches ? 'touch' : 'keys')
    },
  })

  return {
    poll: pad.poll,
    update(ready, handle, lamps) {
      deck?.update(positionOf(handle), text.hud.percent(handle / 10), ready, (Object.keys(touchText.buttons) as TouchAction[]).filter((action) => deck?.isHeld(action)), lamps)
    },
    rename(next) {
      names = next
      deck?.rename(next)
    },
    rekey: () => options.onWords(keyWords(source, bindings())),
    stop() { lever?.stop() },
    get isBlocked() { return closeRotate !== null },
    get cover() { return deck && (short.matches ? 'all' : 'keys') },
    raise() {
      if (!closeRotate) return
      closeRotate()
      closeRotate = null
      turn()
    },
    get notice() { return notice },
    settle() { notice = null },
    close() {
      isClosed = true
      closeRotate?.()
      root.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey, true)
      portrait.removeEventListener('change', turn)
      deck?.releaseAll()
      deck?.close()
    },
  }
}
