import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import { loadLine } from '../../src/line/load.ts'
import { openStart, type StartData } from '../../src/ui/start.ts'

// 只在测试里用：由开发服务器交给本机 Chrome，把菜单盖在正在运行的调试页上，和以后接入时一样有应用的键盘监听。

const line = await loadLine(rawLine)
let close: (() => void) | undefined
let calls: string[] = []

/** 取走到目前为止的回调记录 */
export const takeCalls = (): string[] => calls.splice(0)
const note = (name: string) => (value?: unknown): void => { calls.push(value === undefined ? name : `${name}:${String(value)}`) }

function replaceWith(open: (root: HTMLElement) => () => void): void {
  close?.()
  calls = []
  close = open(document.body)
}

/** shiftM 把末站的公开里程挪一段，用来确认站距是算出来的 */
export function start(data: Omit<StartData, 'line'>, shiftM = 0): void {
  const shifted = structuredClone(line)
  const last = shifted.stations.at(-1)
  if (last) last.centreM.value += shiftM
  replaceWith((root) => openStart(root, { ...data, line: shifted }, { onDifficulty: note('difficulty'), onStart: note('start') }))
}

export const closeMenu = (): void => { close?.() }
