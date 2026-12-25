import type { SoundDesk } from '../audio/desk.ts'
import { DEFAULT_BINDINGS, rebind, type Bindings } from '../input/actions.ts'
import type { KeyChange } from '../ui/settings.ts'
import { openPart } from '../ui/part.ts'
import { button, el, openDialog } from '../ui/start.ts'
import { settingsText } from '../ui/text.settings.zh.ts'
import type { Game } from './game.ts'
import { settingsPart } from './parts.ts'
import { showReports, type ReportStore } from './reporter.ts'
import type { Settings } from './store.ts'

// 设置页的后面：改了就存、当场交给正在开的页面，另管每次最多开几趟。设置页的界面点了才载入。

export interface SettingsHost {
  readonly root: HTMLElement
  /** 改了什么，由打开它的页面当场换上 */
  readonly onChange?: (before: Settings, after: Settings) => void
  readonly onClose?: () => void
}
export interface PlayerSettings {
  readonly values: Settings
  /** 设置页或趟数提示正盖在上面，这时不收驾驶键 */
  readonly isOpen: boolean
  open(host: SettingsHost): void
  /** 开新的一趟之前问。开满了就说明，返回 false */
  mayStart(root: HTMLElement): boolean
  /** 开到终点或中途失败 */
  tripDone(): void
  /** 打开它的页面要拆了，一起收走。不通知 onClose */
  close(): void
}
export interface PlayerSettingsOptions {
  readonly game: Pick<Game, 'settings' | 'changeSettings'>
  readonly sound: SoundDesk
  /** 设置页里看已记的挑错 */
  readonly reports: ReportStore
  readonly onResetHints: () => void
  /** 删掉本机数据，返回删没删掉 */
  readonly onClear: () => boolean
  readonly reload: () => void
}

/** Tab 用来换焦点，绑了就没法只用键盘走完菜单 */
const RESERVED = new Set(['Tab'])

export function changeKeys(bindings: Bindings, action: keyof Bindings, codes: readonly string[]): { readonly bindings: Bindings; readonly change: KeyChange } {
  const result = codes.some((code) => RESERVED.has(code)) ? null : rebind(bindings, action, codes)
  if (result?.ok) return { bindings: result.bindings, change: { ok: true, keys: result.bindings } }
  return { bindings, change: { ok: false, usedBy: result?.reason === 'conflict' ? result.usedBy : null } }
}

/** 开满了没有。还在开的那趟不算在 done 里 */
export const isSpent = (done: number, maxTrips: number | null): boolean => maxTrips !== null && done >= maxTrips

/** 整个网页都看得到的几样，写在最外层，由样式照着变 */
export function applyLook({ largeText, showTopBar, showNextCode }: Pick<Settings, 'largeText' | 'showTopBar' | 'showNextCode'>, node: HTMLElement): void {
  node.dataset.largeText = String(largeText)
  node.dataset.topBar = String(showTopBar)
  node.dataset.nextCode = String(showNextCode)
}

export function createPlayerSettings({ game, sound, reports, onResetHints, onClear, reload }: PlayerSettingsOptions): PlayerSettings {
  const lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)'), look = (): void => applyLook(game.settings, document.documentElement)
  let isOpen = false, done = 0, closeNow = (): void => undefined
  look()
  void sound.hasVoice // 浏览器问过一次才去载入本机语音，头一次总答没有。先问掉，点开设置时才说得准

  function show({ openSettings }: typeof import('../ui/settings.ts'), { root, onChange }: SettingsHost, leave: () => void): () => void {
    let closeReports: (() => void) | null = null
    const change = (next: Partial<Settings>): boolean => {
      const before = game.settings, isSaved = game.changeSettings({ ...before, ...next })
      look()
      onChange?.(before, game.settings)
      return isSaved
    }
    const soundNow = () => ({ ...sound.settings, hasVoice: sound.hasVoice, trouble: sound.trouble }), countNow = () => reports.loadReports().length
    const open = (): () => void => openSettings(root, {
      own: game.settings, keys: game.settings.bindings, display: { quality: game.settings.quality, reduceFlashing: game.settings.reduceFlashing, isReducedBySystem: lessMotion.matches }, sound: soundNow(), reportCount: countNow(),
    }, {
      onChange: change, onQuality: (quality) => { change({ quality }) }, onReduceFlashing: (reduceFlashing) => { change({ reduceFlashing }) },
      onSound: sound.change,
      onSoundRetry() { sound.retry(); close(); close = open() },
      onKeys(action, codes) {
        const next = changeKeys(game.settings.bindings, action, codes)
        if (next.change.ok) change({ bindings: next.bindings })
        return next.change
      },
      onResetKeys() { change({ bindings: DEFAULT_BINDINGS }); return DEFAULT_BINDINGS },
      onResetHints,
      onReports(showCount) {
        closeReports = showReports(root, reports, () => { closeReports?.(); closeReports = null; showCount(countNow()) })
      },
      onClear() {
        if (!onClear()) return false
        reload()
        return true
      },
      onClose: leave,
    })
    let close = open()
    /** 本机语音到得比设置页还晚：换成能勾的 */
    const onVoices = (): void => {
      if (!sound.hasVoice || closeReports) return // 挑错记录正盖在上面，不能翻到它前面去
      voices?.removeEventListener('voiceschanged', onVoices)
      close()
      close = open()
    }
    const voices = 'speechSynthesis' in window && !sound.hasVoice ? window.speechSynthesis : null
    voices?.addEventListener('voiceschanged', onVoices)
    return () => {
      voices?.removeEventListener('voiceschanged', onVoices)
      closeReports?.()
      close()
    }
  }

  return {
    get values() { return game.settings },
    get isOpen() { return isOpen },
    open(host) {
      if (isOpen) return
      isOpen = true
      const leave = (): void => {
        closeNow()
        host.onClose?.()
      }
      const close = openPart(host.root, settingsPart, (module) => show(module, host, leave), { onBack: leave })
      closeNow = () => { close(); isOpen = false; closeNow = () => undefined }
    },
    mayStart(root) {
      const { maxTrips } = game.settings
      if (maxTrips === null || !isSpent(done, maxTrips)) return true
      isOpen = true
      const { limit } = settingsText, leave = (): void => closeNow()
      const close = openDialog(root, 'pause settings-limit', limit.title, [el('p', '', limit.body(done)), el('div', 'pause-actions', button(limit.close, 'menu-primary', leave)), el('p', 'pause-note', limit.note)], leave)
      closeNow = () => { close(); isOpen = false; closeNow = () => undefined }
      return false
    },
    tripDone() { done++ },
    close: () => closeNow(),
  }
}
