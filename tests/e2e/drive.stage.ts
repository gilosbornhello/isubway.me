import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'
import { createServer } from 'vite'
import { createSim, type Command, type SimEvent, type SimOptions, type Snapshot } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS } from '../../src/input/actions.ts'
import type { HudOptions, HudView } from '../../src/ui/hud.ts'
import { IDLE, line, options, vehicle, type Driver } from '../helpers/autodriver.ts'
import { DESKTOP } from './drive.layout.ts'

// 仪表测试共用：打开本机 Chrome，在 Node 里用真内核开车，挑要看的画面送进页面

export interface Bench {
  readonly page: Page
  /** 控制台的错误和警告 */
  readonly problems: readonly string[]
  /** 调用页面里那个测试模块的函数 */
  call<T = void>(name: string, ...args: unknown[]): Promise<T>
  close(): Promise<void>
}

export async function openBench(module = 'drive.hud.page.ts'): Promise<Bench> {
  const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] } })
  await server.listen()
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: DESKTOP })
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183/?debug=1', { waitUntil: 'networkidle' })
  return {
    page, problems,
    // 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码
    call: (name, ...args) => page.evaluate(`import('/tests/e2e/${module}').then((m) => m.${name}(...${JSON.stringify(args)}))`),
    async close() {
      await browser.close()
      await server.close()
    },
  }
}

export type Difficulty = SimOptions['difficulty']
/** 三条首次提示都看过的老玩家 */
export const settings: Omit<HudOptions, 'line'> = {
  keys: DEFAULT_BINDINGS, showTopBar: true, showNextCode: true, reduceFlashing: false, doneHints: ['closeDoors', 'start', 'brake'],
}

export function createStage(difficulty: Difficulty = 'driver') {
  const sim = createSim(line, vehicle, { ...options, difficulty })
  let events: SimEvent[] = []
  const run = (command: Command) => { events.push(...sim.step(command)) }
  return {
    now: () => sim.snapshot(),
    step(command: Partial<Command>) { run({ ...IDLE, ...command }) },
    /** 保持同一个指令走几秒 */
    hold(seconds: number, command: Partial<Command>) {
      for (let i = 0; i < seconds * 50; i++) run({ ...IDLE, ...command })
    },
    until(driver: Driver, done: (now: Snapshot) => boolean) {
      for (let i = 0; !done(sim.snapshot()); i++) {
        assert.ok(i < 45_000, '没有达到条件')
        run(driver(sim.snapshot()))
      }
    },
    view(): HudView {
      const current = sim.snapshot()
      return { frame: { current }, handle: current.train.handle, difficulty }
    },
    /** 上次取走之后发生的事件 */
    takeEvents(): SimEvent[] {
      const taken = events
      events = []
      return taken
    },
  }
}
export type Stage = ReturnType<typeof createStage>

export const running = (metres: number) => ({ phase, stop }: Snapshot) => phase === 'running' && stop.distanceM < metres
export const alter = (view: HudView, changes: Partial<Snapshot>): HudView => ({ ...view, frame: { current: { ...view.frame.current, ...changes } } })
