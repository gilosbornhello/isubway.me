import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import { loadLine, toLineData } from '../../src/line/load.ts'
import { openPause, type PauseData } from '../../src/ui/pause.ts'
import { openResult, type ResultData } from '../../src/ui/result.ts'

// 只在测试里用：把暂停页和结算页盖在正在运行的调试页上。

const line = toLineData(await loadLine(rawLine))
let close: (() => void) | undefined
let calls: string[] = []

export const takeCalls = (): string[] => calls.splice(0)
const note = (name: string) => (): void => { calls.push(name) }

const actions = (canRestart: boolean) => ({
  onRestartSection: () => { calls.push('restartSection'); return canRestart },
  onRestartTrip: note('restartTrip'),
  onExit: note('exit'),
})

export function pause(data: Omit<PauseData, 'line'>, canRestart = true): void {
  close?.()
  calls = []
  close = openPause(document.body, { ...data, line }, { ...actions(canRestart), onResume: note('resume') })
}

export function result(data: Omit<ResultData, 'line'>): void {
  close?.()
  calls = []
  close = openResult(document.body, { ...data, line }, actions(true))
}

export const closeMenu = (): void => { close?.() }
