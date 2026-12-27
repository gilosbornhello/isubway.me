import { createPart } from '../ui/part.ts'
import { text } from '../ui/text.zh.ts'
import { warmNow } from './warm.ts'

// 首页点开才用的几块。全网驾驶有自己的等待页，见 metro-entry.ts。

export const drivePart = createPart('驾驶室', () => import('./drive.ts'), (isAgain) => warmNow('drive', undefined, isAgain))
export const atlasPart = createPart(() => text.atlas.title, () => import('./atlas.ts'))
export const debugPart = createPart('调试页', () => import('./debug-page.ts'))
export const practicePart = createPart('练习和值守', () => import('./practice.ts'))
export const settingsPart = createPart('设置', () => import('../ui/settings.ts'))
export const touchPart = createPart('触屏按钮', () => import('../ui/touch.ts'))
export const resultPart = createPart('成绩单', () => import('../ui/result.ts'))
export const stationCardPart = createPart('车站介绍', () => import('./station-card-open.ts'))
export const sourcesPart = createPart('资料来源', () => import('./sources.ts'))
export const replayPart = createPart('回看', () => import('./replay-desk.ts'))
export const handbookPart = createPart('司机手册', () => import('./handbook.ts'))
export const reportPart = createPart('挑错', () => import('../ui/report.ts'))

/** 首页空下来再做，不和首页自己的下载、绘制抢 */
export function whenIdle(work: () => void): void {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(work, { timeout: 2000 })
  else window.setTimeout(work, 300) // Safari 没有 requestIdleCallback
}
