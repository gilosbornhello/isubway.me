import type { PictureTrouble } from '../ui/pause.ts'
import { watchPicture } from './interruptions.ts'

// 全网驾驶的画面看护：显卡收走画布时说一声，还回来就换块新的接着盯。停车、弹窗由 metro.ts 管。

/** 等这么久还没还回来，就当作还不回来了 */
const WAIT_MS = 10_000

export interface PictureGuard {
  /** 要对玩家说的话。没事是 null */
  readonly trouble: PictureTrouble | null
  /** 现在没有画面 */
  readonly isDark: boolean
  /** 「恢复了」说过一次就收走。还没有画面时不收 */
  settle(): void
  /** 自己要换一块画布，不算丢失 */
  refresh(): void
  close(): void
}
export interface PictureGuardOptions {
  /** 现在用的那块画布，renew 以后是新的 */
  readonly canvas: () => EventTarget
  readonly renew: () => void
  readonly onChange: (trouble: PictureTrouble) => void
  readonly waitMs?: number
}

export function guardPicture({ canvas, renew, onChange, waitMs = WAIT_MS }: PictureGuardOptions): PictureGuard {
  let trouble: PictureTrouble | null = null, waiting: ReturnType<typeof setTimeout> | undefined
  const watch = (): (() => void) => watchPicture(canvas(), { onLost, onRestored })
  function say(next: PictureTrouble): void {
    trouble = next
    onChange(next)
  }
  function onLost(): void {
    clearTimeout(waiting)
    waiting = setTimeout(() => say('stuck'), waitMs)
    say('lost')
  }
  function onRestored(): void {
    clearTimeout(waiting)
    unwatch() // 换画布时会自己交还旧的，那不算丢失
    try {
      renew()
    } catch (error) {
      console.error(error)
      say('stuck')
      return
    }
    unwatch = watch()
    say('back')
  }
  let unwatch = watch()

  return {
    get trouble() { return trouble },
    get isDark() { return trouble === 'lost' || trouble === 'stuck' },
    settle() { if (trouble === 'back') trouble = null },
    refresh() {
      if (trouble === 'lost' || trouble === 'stuck') return // 还回来时会换新的
      unwatch()
      renew()
      unwatch = watch()
    },
    close() {
      clearTimeout(waiting)
      unwatch()
    },
  }
}
