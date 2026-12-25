import type { SimEvent } from '../core/index.ts'
import type { Game, GameView } from './game.ts'

// 纯文字调试页，只有技术字段。按钮只做玩家也能做的事，没有改状态的入口。

const MAX_EVENTS = 8
const DIFFICULTIES = ['easy', 'driver', 'rules'] as const

export interface DebugPage {
  /** 接上之后每帧刷新 */
  connect(game: Game): void
  /** 停在一条状态上。给了 retry 就多一个重试按钮 */
  showStatus(status: Readonly<Record<string, string>>, retry?: () => void): void
}

export function createDebugPage(root: HTMLElement): DebugPage {
  const text = document.createElement('pre')
  const buttons = document.createElement('div')
  root.replaceChildren(buttons, text)

  const addButton = (name: string, onClick: (timeMs: number) => void): void => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = name
    button.addEventListener('click', (event) => onClick(event.timeStamp))
    buttons.append(button)
  }

  return {
    connect(game) {
      const recent: SimEvent[] = []
      buttons.replaceChildren()
      addButton('pause', game.pause)
      addButton('resume', game.resume)
      addButton('restartTrip', game.restartTrip)
      addButton('restartSection', () => { game.restartSection() })
      addButton('requestOverride', (timeMs) => game.tap('requestOverride', timeMs))
      addButton('releaseEmergency', (timeMs) => game.tap('releaseEmergency', timeMs))
      addButton('nextDifficulty', () => {
        const index = DIFFICULTIES.indexOf(game.settings.difficulty)
        game.changeSettings({ ...game.settings, difficulty: DIFFICULTIES[(index + 1) % DIFFICULTIES.length] ?? 'driver' })
      })
      game.subscribe({
        onEvents(events) {
          recent.push(...events)
          recent.splice(0, Math.max(0, recent.length - MAX_EVENTS))
        },
        onFrame(view) { text.textContent = describe(view, game, recent) },
      })
    },
    showStatus(status, retry) {
      buttons.replaceChildren()
      if (retry) addButton('retry', retry)
      text.textContent = JSON.stringify(status, null, 1)
    },
  }
}

function describe({ frame, history, ...view }: GameView, { settings }: Game, recentEvents: readonly SimEvent[]): string {
  return JSON.stringify({
    state: 'driving', pausedBy: frame.pausedBy, ...view, nextDifficulty: settings.difficulty,
    runTotals: history.runs.map(({ card }) => card.total), bestTotal: history.best?.total ?? null,
    snapshot: frame.current, recentEvents,
  }, null, 1)
}
