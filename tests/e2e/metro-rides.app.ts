import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { rides, type Ride } from '../../src/line/metro-rides.ts'
import { frames } from './metro.app.ts'

const RIDES = rides()

// 首页和短程共用：生产构建、真 Chrome。每个测试文件用自己的端口，几个文件可以同时跑。

export interface Visit { readonly page: Page; readonly origin: string; readonly asked: readonly string[]; end(): Promise<void> }
export interface VisitOptions { readonly size?: { readonly width: number; readonly height: number }; readonly touch?: boolean; readonly prepare?: (page: Page) => Promise<unknown> }

export function useSite(port: number, shotsName: string) {
  const origin = `http://127.0.0.1:${port}`, shots = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/${shotsName}` : null
  let server: PreviewServer | undefined, browser: Browser | undefined
  before(async () => {
    if (shots) mkdirSync(shots, { recursive: true })
    server = await preview({ preview: { port } })
    browser = await chromium.launch({ channel: 'chrome' })
  })
  after(async () => {
    await browser?.close()
    await server?.close()
  })
  return {
    origin,
    shoot: async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }) },
    /** 时钟由测试推。拦下报错、弹窗和外部请求 */
    async visit(query = '', { size = { width: 1440, height: 900 }, touch = false, prepare }: VisitOptions = {}): Promise<Visit> {
      assert.ok(browser)
      const context = await browser.newContext({ viewport: size, hasTouch: touch }), page = await context.newPage(), problems: string[] = [], asked: string[] = []
      page.setDefaultTimeout(6000)
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
      page.on('pageerror', (e) => problems.push(String(e)))
      page.on('dialog', (d) => { problems.push(`弹窗 ${d.message()}`); void d.dismiss() })
      page.on('request', (r) => { asked.push(r.url()); if (!r.url().startsWith(`${origin}/`)) problems.push(`外部请求 ${r.url()}`) })
      await prepare?.(page)
      await page.clock.install({ time: 0 })
      await page.goto(`${origin}/${query}`)
      await page.clock.pauseAt(60_000)
      return { page, origin, asked, async end() { assert.deepEqual(problems, []); await context.close() } }
    },
  }
}

/** 莫斯科做完了、先不开放。它自己的用例在打开页面以前，把选城表里那一项改成开放，别的都是正式构建 */
export const openMoscow = (page: Page) => page.route('**/assets/*.js', async (route) => {
  const response = await route.fetch(), body = await response.text()
  await route.fulfill({ response, body: body.replace(/(name:[`"']莫斯科[`"'],region:[`"']欧洲[`"'],isOpen:)!1/, '$1!0') })
})
/** 资料真的要读，城市真的要搭，所以真等。退回首页就不必再等 */
export async function arriveInCab(page: Page): Promise<void> {
  const canvas = page.locator('.metro canvas')
  for (let i = 0; i < 1500 && !await canvas.count(); i++) {
    assert.equal(await page.locator('.start').count(), 0, '停在首页，没有进去')
    await page.waitForTimeout(10)
    await page.clock.fastForward(20)
  }
  await canvas.waitFor()
  await page.waitForTimeout(60) // 尺寸变化由浏览器自己报
  await frames(page, 3)
}
export const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).first().click()
export const home = (page: Page) => page.getByRole('heading', { name: '徐家汇 → 常熟路' })
export const zoomOf = async (page: Page) => Number(await page.getByRole('slider', { name: '镜头远近' }).getAttribute('aria-valuenow'))
export const ride = (id: string): Ride => RIDES.find((own) => own.id === id) ?? assert.fail(id)
