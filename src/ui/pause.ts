import type { Snapshot } from '../core/index.ts'
import type { LineData } from '../line/load.ts'
import { fullKeys, installHint } from './full-screen.ts'
import { button, el, noticeOf, openDialog } from './start.ts'
import { settingsText } from './text.settings.zh.ts'
import { stationText } from './text.stations.zh.ts'
import { text } from './text.zh.ts'

// 暂停页，见 docs/01 第 4.4 节。画质、减少闪烁和声音直接放在这里，其余的在「设置」里。

/** 暂停和结算都有的三个去处 */
export interface LeaveActions {
  /** 返回 false 表示没能重开 */
  readonly onRestartSection: () => boolean
  readonly onRestartTrip: () => void
  readonly onExit: () => void
}
export interface PauseActions extends LeaveActions {
  readonly onResume: () => void
  /** 看前面这一站的介绍。不给就没有这个链接 */
  readonly onStationCard?: () => void
  /** 选了就生效，不用另按确定 */
  readonly onQuality?: (quality: Quality) => void
  readonly onReduceFlashing?: (isOn: boolean) => void
  readonly onReload?: () => void
  /** 不给就没有「设置」 */
  readonly onSettings?: () => void
  readonly onSound?: SoundActions['onSound']
  readonly onSoundRetry?: SoundActions['onSoundRetry']
}

/** 四个音量都是 0 至 100。与本机存储同形 */
export type Volumes = Readonly<Record<keyof typeof text.sound.volumes, number>>
export interface SoundChoice {
  readonly volume: Volumes
  readonly mute: boolean
  readonly speech: boolean
  /** 本机有没有能用的中文声音 */
  readonly hasVoice: boolean
  /** 该响却没响 */
  readonly trouble: keyof typeof text.sound.trouble | null
}
export interface SoundActions {
  readonly onSound: (change: Partial<Pick<SoundChoice, 'volume' | 'mute' | 'speech'>>) => void
  readonly onSoundRetry: () => void
}

/** 与本机存储的画质同形 */
export type Quality = keyof typeof text.pause.qualities
const QUALITIES: readonly Quality[] = ['auto', 'low', 'medium', 'high']

export interface DisplayChoice {
  readonly quality: Quality
  readonly reduceFlashing: boolean
  /** 系统要求减少动态效果。这时减少闪烁一直开着 */
  readonly isReducedBySystem: boolean
}
/** 显卡丢了画面：lost 正在等，stuck 等了太久，back 刚恢复 */
export type PictureTrouble = 'lost' | 'stuck' | 'back'

export interface PauseData {
  readonly line: LineData
  /** interrupted 是失焦或切到后台 */
  readonly pausedBy: 'player' | 'interrupted'
  readonly current: Snapshot
  readonly canRestartSection: boolean
  /** 不给就没有画质和减少闪烁 */
  readonly display?: DisplayChoice
  /** 不给就没有声音这一栏 */
  readonly sound?: SoundChoice
  readonly trouble?: PictureTrouble | null
  /** 代替「刚才离开了页面」，例如手柄控制器断开 */
  readonly why?: string | null
}

/** Esc 不在这里处理，照常传给应用。返回值用来关掉 */
export function openPause(root: HTMLElement, { line, pausedBy, current, canRestartSection, display, sound, trouble = null, why: told = null }: PauseData, actions: PauseActions): () => void {
  const { phase, stop, train } = current
  const station = line.stations[stop.stationIndex]?.name.zh ?? ''
  const where = phase === 'running'
    ? text.pause.running(station, Math.max(0, stop.distanceM), train.v * 3.6)
    : text.pause.standing(station)
  const notice = noticeOf([]), why = trouble ? TROUBLES[trouble] : told ?? (pausedBy === 'interrupted' ? text.pause.interrupted : null)
  const resume = button(text.pause.resume, 'menu-primary', actions.onResume)
  resume.disabled = trouble === 'lost' || trouble === 'stuck' // 没有画面不能开车
  const reason = why === null ? [] : [el('p', 'pause-why', why)]
  if (trouble) for (const node of reason) node.setAttribute('role', 'alert')

  return openDialog(root, 'pause', text.pause.title, [
    el('p', 'pause-where', where), ...stationLink(actions.onStationCard),
    ...reason,
    el('div', 'pause-actions',
      ...(trouble === 'stuck' && actions.onReload ? [button(text.pause.reload, 'menu-primary', actions.onReload)] : [resume]),
      restartButton(text.restart.section, 'menu-secondary', canRestartSection, actions, notice),
      button(text.restart.trip, 'menu-secondary', actions.onRestartTrip),
      button(text.restart.exit, 'menu-secondary', actions.onExit),
      ...(actions.onSettings ? [button(settingsText.open, 'menu-secondary', actions.onSettings)] : []),
    ),
    ...tuning(sound ? chooseSound(sound, actions) : null, display ? chooseDisplay(display, actions) : null),
    notice,
    el('p', 'pause-note', text.pause.note),
  ])
}
/** 声音和画质包在一起，手机横屏时整块挪到右边。两样都没有就什么也不放 */
export function tuning(...parts: readonly (HTMLElement | null)[]): HTMLElement[] {
  const own = parts.filter((part) => part !== null)
  return own.length > 0 ? [el('div', 'pause-tune', ...own)] : []
}
/** 「车站介绍」小字链接，暂停和到站共用 */
export const stationLink = (onOpen: (() => void) | undefined): HTMLElement[] => (onOpen ? [button(stationText.open, 'menu-link card-link', onOpen)] : [])
const TROUBLES: Readonly<Record<PictureTrouble, string>> = { lost: text.status.contextLost, stuck: text.pause.pictureStuck, back: text.pause.pictureBack }

/** 画质和减少闪烁，三站和全网的暂停页共用 */
export function chooseDisplay({ quality, reduceFlashing, isReducedBySystem }: DisplayChoice, { onQuality, onReduceFlashing }: Pick<PauseActions, 'onQuality' | 'onReduceFlashing'>): HTMLElement {
  const choices = QUALITIES.map((value) => {
    const input = el('input', '')
    input.type = 'radio'
    input.name = 'quality'
    input.checked = value === quality
    input.addEventListener('change', () => onQuality?.(value))
    return el('label', '', input, text.pause.qualities[value])
  })
  const flashing = el('input', '')
  flashing.type = 'checkbox'
  flashing.checked = reduceFlashing || isReducedBySystem
  flashing.disabled = isReducedBySystem
  flashing.addEventListener('change', () => onReduceFlashing?.(flashing.checked))
  return el('div', 'pause-display',
    el('fieldset', '', el('legend', '', text.pause.quality), ...choices),
    el('label', '', flashing, isReducedBySystem ? text.pause.reducedBySystem : text.pause.reduceFlashing),
    ...fullKeys('menu-link'), ...installHint(),
  )
}

/** 音量、静音和报站语音，三站和全网共用。拖动时就生效，继续以后听得到 */
export function chooseSound({ volume, mute, speech, hasVoice, trouble }: SoundChoice, { onSound, onSoundRetry }: Partial<SoundActions>): HTMLElement {
  const of = text.sound, volumes = { ...volume }
  const sliders = (Object.keys(of.volumes) as (keyof Volumes)[]).map((name) => {
    const input = el('input', ''), value = el('span', '', String(volume[name]))
    for (const [key, own] of [['type', 'range'], ['min', '0'], ['max', '100'], ['step', '5']] as const) input.setAttribute(key, own)
    input.value = String(volume[name])
    value.setAttribute('aria-hidden', 'true') // 滑块自己会报数
    input.addEventListener('input', () => {
      volumes[name] = input.valueAsNumber
      value.textContent = input.value
      onSound?.({ volume: { ...volumes } })
    })
    return el('label', 'pause-volume', of.volumes[name], input, value)
  })
  const check = (label: string, isOn: boolean, onChange: (isOn: boolean) => void): [HTMLElement, HTMLInputElement] => {
    const input = el('input', '')
    input.type = 'checkbox'
    input.checked = isOn
    input.addEventListener('change', () => onChange(input.checked))
    return [el('label', '', input, label), input]
  }
  const [muteLabel] = check(of.mute, mute, (isOn) => onSound?.({ mute: isOn })), [speechLabel, speechInput] = check(of.speech, speech && hasVoice, (isOn) => onSound?.({ speech: isOn }))
  speechInput.disabled = !hasVoice
  const node = el('div', 'pause-sound', ...sliders, muteLabel, speechLabel, el('p', 'pause-note', hasVoice ? of.speechNote : of.noVoice))
  node.setAttribute('role', 'group')
  node.setAttribute('aria-label', of.label)
  if (trouble) node.prepend(el('p', 'pause-why', of.trouble[trouble], button(of.retry, 'menu-link', () => onSoundRetry?.())))
  return node
}

/** 重开区间的按钮。不能重开时，原因写进 notice */
export function restartButton(label: string, className: string, isEnabled: boolean, { onRestartSection }: LeaveActions, notice: HTMLElement): HTMLButtonElement {
  const explain = (): void => {
    node.disabled = true
    notice.append(el('p', '', text.restart.unavailable))
  }
  const node = button(label, className, () => { if (!onRestartSection()) explain() })
  if (!isEnabled) explain()
  return node
}
