import { attachKeyboard } from '../input/keyboard.ts'
import type { Game } from './game.ts'
import { watchInterruptions, type PageVisibility } from './interruptions.ts'

export type FrameWindow = EventTarget & Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>

/** 把键盘、失焦和动画帧接到控制层，整个页面只接一次，重开不重接。出错时先全部拆下再报告。返回值用来拆下 */
export function connectPage(game: Game, view: FrameWindow, page: PageVisibility, onError: (error: unknown) => void): () => void {
  let { bindings } = game.settings
  const keyboard = attachKeyboard(view, game, bindings)
  const unwatch = watchInterruptions(view, page, game.interrupt)
  let frameId = view.requestAnimationFrame(onFrame)

  function onFrame(nowMs: number): void {
    try {
      if (game.settings.bindings !== bindings) {
        bindings = game.settings.bindings
        keyboard.setBindings(bindings)
      }
      game.frame(nowMs)
      frameId = view.requestAnimationFrame(onFrame)
    } catch (error) {
      disconnect()
      onError(error)
    }
  }

  function disconnect(): void {
    view.cancelAnimationFrame(frameId)
    unwatch()
    keyboard.detach()
  }
  return disconnect
}
