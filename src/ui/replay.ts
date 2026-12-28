import { createChart } from './chart.ts'
import { indexAt, type CurveSample, type CurveStop } from './curve.ts'
import { button, el } from './start.ts'
import { dutyText } from './text.duty.zh.ts'

// 回看时画面下面那一条：时间轴、快慢、从哪里看、速度曲线。点开才载入。

const words = dutyText.replay
export type ReplayView = 'cab' | 'outside' | 'platform'
export const VIEWS: readonly ReplayView[] = ['outside', 'platform', 'cab']
const RATES = [1, 2, 4, 8] as const
export interface ReplayBarData { readonly samples: readonly CurveSample[]; readonly stops: readonly CurveStop[]; readonly lengthS: number; readonly isLimitInferred: boolean | 'partly' }
export interface ReplayBarActions { readonly onPlay: () => void; readonly onRate: (rate: number) => void; readonly onView: (view: ReplayView) => void; readonly onSeek: (timeS: number) => void; readonly onClose: () => void }
export interface ReplayBar { readonly node: HTMLElement; update(state: { readonly timeS: number; readonly x: number; readonly isPlaying: boolean; readonly rate: number; readonly view: ReplayView }): void }

const time = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
export function createReplayBar({ samples, stops, lengthS, isLimitInferred }: ReplayBarData, actions: ReplayBarActions): ReplayBar {
  const play = button('', 'menu-primary replay-play', actions.onPlay), at = el('span', 'replay-at'), slider = el('input', 'replay-time')
  slider.type = 'range'
  slider.min = '0'
  slider.max = lengthS.toFixed(1)
  slider.step = '0.1'
  slider.setAttribute('aria-label', words.time)
  slider.addEventListener('input', () => actions.onSeek(Number(slider.value)))
  const group = <T,>(label: string, choices: readonly T[], name: (choice: T) => string, onPick: (choice: T) => void) => {
    const keys = choices.map((choice) => ({ choice, key: button(name(choice), 'menu-secondary', () => onPick(choice)) })), node = el('div', 'replay-row', ...keys.map(({ key }) => key))
    node.setAttribute('role', 'group')
    node.setAttribute('aria-label', label)
    return { node, show(chosen: T) { for (const { choice, key } of keys) key.setAttribute('aria-pressed', String(choice === chosen)) } }
  }
  const views = group(words.viewLabel, VIEWS, (view) => words.views[view], actions.onView), rates = group<number>(words.rateLabel, RATES, words.rate, actions.onRate)
  let moveTo = (_m: number): void => undefined, shownM = NaN
  const chart = createChart({ samples, stops, previous: null, isLimitInferred, link: {
    bind(move) { moveTo = move },
    onMove(m) { const own = samples[Math.min(samples.length - 1, indexAt(samples, m))]; if (own) actions.onSeek(own.atS) },
  } })
  const node = el('section', 'replay', chart, el('div', 'replay-row', play, slider, at), el('div', 'replay-row', views.node, rates.node, button(words.close, 'menu-secondary replay-close', actions.onClose)))
  node.setAttribute('aria-label', words.title)
  // 方向键归滑杆和曲线，不传给镜头
  node.addEventListener('keydown', (event) => { if (event.code.startsWith('Arrow') || event.code === 'Space' || event.code === 'Enter') event.stopPropagation() })
  return {
    node,
    update({ timeS, x, isPlaying, rate, view }) {
      const label = isPlaying ? words.pause : words.play, now = words.at(time(timeS), time(lengthS))
      if (play.textContent !== label) play.textContent = label
      if (at.textContent !== now) at.textContent = now
      slider.value = timeS.toFixed(1)
      slider.setAttribute('aria-valuetext', now)
      views.show(view)
      rates.show(rate)
      if (x !== shownM) { shownM = x; moveTo(x) }
    },
  }
}
