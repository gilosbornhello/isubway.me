import type { ReportFacts, SaveResult } from '../ui/report.ts'
import { openPart } from '../ui/part.ts'
import { button } from '../ui/start.ts'
import { text } from '../ui/text.zh.ts'
import { reportPart } from './parts.ts'
import type { Store } from './store.ts'

// 挑错接到驾驶页：截图、存取、按需载入弹框。三站和全网共用。暂停由各页自己先做好。

const SHOT_WIDTH = 480, SHOT_QUALITY = 0.6

export type ReportStore = Pick<Store, 'loadReports' | 'saveReports' | 'problems' | 'dismiss'>
export interface Reporter {
  readonly isOpen: boolean
  /** 正开着就不理会 */
  open(facts: ReportFacts): void
  /** 拆下这一页时用，不会再调用 onClose */
  close(): void
}

/** onClose：玩家关掉了弹框，由驾驶页把暂停页摆好 */
export function createReporter(root: HTMLElement, store: ReportStore, onClose: () => void): Reporter {
  let isOpen = false, closeDialog: (() => void) | null = null
  const shut = (): void => {
    isOpen = false
    closeDialog?.()
    closeDialog = null
    onClose()
  }
  return {
    get isOpen() { return isOpen },
    open(facts) {
      if (isOpen) return
      isOpen = true
      closeDialog = openPart(root, reportPart, ({ openReport }) => openReport(root, facts, { ...actionsOf(store), onClose: shut }), { onBack: shut })
    },
    close() {
      isOpen = false
      closeDialog?.()
      closeDialog = null
    },
  }
}

const actionsOf = (store: ReportStore) => ({
  list: () => store.loadReports(),
  /** 存满时绝不拿已有成绩去换，由弹框说明后让玩家选 */
  onSave(report: Parameters<Store['saveReports']>[0][number]): SaveResult {
    if (store.saveReports([...store.loadReports(), report], { keepsOld: true })) return 'saved'
    const isFull = store.problems.some(({ area, reason }) => area === 'reports' && reason === 'full')
    store.dismiss('reports') // 弹框里已经当面说了
    return isFull ? 'full' : 'unavailable'
  },
  onReplace: (reports: Parameters<Store['saveReports']>[0]) => store.saveReports(reports, { keepsOld: true }),
})

/** 首页上看已记的。返回值用来关掉 */
export const showReports = (root: HTMLElement, store: ReportStore, onClose: () => void): () => void =>
  openPart(root, reportPart, ({ openReportList }) => openReportList(root, actionsOf(store), onClose), { onBack: onClose })

/** 现在是几点，世界时，只到分钟：看得出先后就够，不必更细 */
export const minuteNow = (): string => `${new Date().toISOString().slice(0, 16)}Z`

/** 必须在刚画完的同一刻调用，浏览器随后就会清掉三维画布。截不到时为 null */
export function shotOf(canvas: HTMLCanvasElement): string | null {
  try {
    const small = document.createElement('canvas'), scale = Math.min(1, SHOT_WIDTH / canvas.width)
    small.width = Math.max(1, Math.round(canvas.width * scale))
    small.height = Math.max(1, Math.round(canvas.height * scale))
    const pen = small.getContext('2d')
    if (!pen) return null
    pen.drawImage(canvas, 0, 0, small.width, small.height)
    return small.toDataURL('image/jpeg', SHOT_QUALITY)
  } catch {
    return null
  }
}

/** 提示栏里的小旗子。code 是挑错的键 */
export function createFlag(code: string | undefined, onPress: () => void): HTMLButtonElement {
  const node = button('⚑', 'hud-key key-report', onPress)
  labelFlag(node, code)
  node.addEventListener('mousedown', (event) => event.preventDefault()) // 焦点留在原处，空格才还是紧急制动
  return node
}
/** 改了键位，或换成触屏、手柄控制器以后。没有键就只写「挑错」 */
export function labelFlag(node: HTMLElement, code: string | undefined): void {
  const label = code ? `${text.review.report} ${text.hud.keyName(code)}` : text.review.report
  node.setAttribute('aria-label', label)
  node.title = label
}
