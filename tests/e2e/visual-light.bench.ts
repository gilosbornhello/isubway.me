import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { createServer } from 'vite'

// T12 测试共用：起开发服务，在本机 Chrome 里打开测试页，拦下报错。

const ROOT =process.env.OSSTACK_SCRATCH_ROOT
const SHOTS = ROOT ? `${ROOT.includes('/evidence/T12') ? ROOT : `${ROOT}/itrain/evidence/T12`}/light-shots` : null

/** 每个文件占自己的端口，可以和别的画面测试同时跑 */
export async function openLightBench(size = { width: 1920, height: 1080 }, port = 5187) {
  const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three', 'three/addons/geometries/RoundedBoxGeometry.js', 'three/addons/utils/BufferGeometryUtils.js'] }, server: { port, strictPort: true } })
  await server.listen()
  const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: size }), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto(`http://127.0.0.1:${port}/?debug=1`, { waitUntil: 'networkidle' })
  // 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码
  const call = <T = void>(name: string, ...args: unknown[]): Promise<T> =>
    page.evaluate<T>(`import('/tests/e2e/visual-light.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
  return {
    page, call, problems,
    /** 存下现在这一幅，供人看 */
    save(name: string, dataUrl: string): void {
      if (!SHOTS) return
      mkdirSync(SHOTS, { recursive: true })
      writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'))
    },
    async close() {
      await browser.close()
      await server.close()
    },
  }
}
