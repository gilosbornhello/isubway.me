import { chromium } from 'playwright'
import { createServer } from 'vite'
import { line } from './visual-tunnel.shared.ts'

// 正式画面测试共用：起开发服务，在本机 Chrome 里打开默认外观的场景。
// 两个测试文件各用一个端口，单独跑这两个文件时可以同时进行。

export const SIZE = [1920, 1080] as const
export const [xujiahuiM = NaN, hengshanM = NaN, changshuM = NaN] = line.stations.map(({ stopM }) => stopM.value)
export const places = (fromM: number, toM: number, stepM: number) => Array.from({ length: Math.floor((toM - fromM) / stepM) + 1 }, (_, i) => fromM + i * stepM)

export async function openTunnelBench(port: number) {
  const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port } })
  await server.listen()
  const browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } })
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto(`http://127.0.0.1:${port}`, { waitUntil: 'networkidle' })
  // 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码
  const call = <T = void>(name: string, ...args: unknown[]): Promise<T> =>
    page.evaluate<T>(`import('/tests/e2e/visual-tunnel.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
  await call('openDefault', ...SIZE)
  return {
    call, problems, version: browser.version(),
    async close() {
      await browser.close()
      await server.close()
    },
  }
}
