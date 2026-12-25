import './drive.view.evidence.ts'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { SimEvent } from '../../src/core/index.ts'
import type { Shot } from './drive.view.page.ts'

// 车站画面测试共用：起开发服务，在本机 Chrome 里打开与正式界面同样装法的场景。
// 两个测试文件各用一个端口，单独跑它们时可以同时进行。

export const SIZE = [1920, 1080] as const
export const EVIDENCE = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/shots` : null

export async function openStationBench(port: number) {
  const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port, strictPort: true } })
  await server.listen()
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } })
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto(`http://127.0.0.1:${port}/?debug=1`, { waitUntil: 'networkidle' })
  // 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码
  const call = <T = void>(name: string, ...args: unknown[]): Promise<T> =>
    page.evaluate<T>(`import('/tests/e2e/visual-station.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
  await call('openWorld', ...SIZE)
  return {
    call, problems,
    async close() {
      await browser.close()
      await server.close()
    },
  }
}

const OPEN_S = 200
/** 这座站刚好开完门之后 waitS 秒，左侧视角。始发站开局门就开着，没有开门事件 */
export function boarding(index: number, stopM: number, waitS: number, more: Partial<Shot> = {}): Shot {
  const tick = OPEN_S * 50 - 1
  const events: SimEvent[] = index === 0 ? [] : [
    { type: 'arrived', tick: tick - 160, station: index, errorM: 0, decelAtStop: 0.3, realigned: false }, { type: 'doorOpened', tick, station: index, override: false },
  ]
  return { frontM: stopM, timeS: (index === 0 ? 0 : OPEN_S) + waitS, doorProgress: 1, events, gaze: { view: 'left' }, ...more }
}
export const stopped = (stopM: number): Shot => ({ frontM: stopM, timeS: 10, doorProgress: 0, gaze: { view: 'left' } })
