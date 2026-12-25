import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import { createServer, preview, resolveConfig, type PreviewServer } from 'vite'

const origin = 'http://127.0.0.1:4183'
let server: PreviewServer | undefined
let browser: Browser | undefined

before(async () => {
  server = await preview()
  // 用本机 Chrome，不下载浏览器
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

async function openPage(url = origin) {
  assert.ok(browser)
  const page = await browser.newPage()
  const problems: string[] = []
  const requests: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`${m.text()} ${m.location().url}`) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => requests.push(r.url()))
  await page.goto(url, { waitUntil: 'networkidle' })
  return { page, problems, requests }
}

test('开发与预览端口固定，只监听本机', async () => {
  const config = await resolveConfig({}, 'serve')
  const pick = (o: { host?: string | boolean; port?: number; strictPort?: boolean }) => [o.host, o.port, o.strictPort]
  assert.deepEqual(pick(config.server), ['127.0.0.1', 5183, true])
  assert.deepEqual(pick(config.preview), ['127.0.0.1', 4183, true])
  const address = server?.httpServer.address()
  assert.ok(address && typeof address === 'object')
  assert.deepEqual([address.address, address.port], ['127.0.0.1', 4183])
})

test('页面打开正常：标题正确、入口已运行、样式生效、控制台无错误、无外部请求', async () => {
  const { page, problems, requests } = await openPage()
  assert.equal(await page.title(), 'isubway.me')
  assert.equal(await page.locator('html').getAttribute('data-app'), 'ready')
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).margin), '0px')
  assert.deepEqual(problems, [])
  assert.deepEqual(requests.filter((url) => !url.startsWith(`${origin}/`)), [])
  await page.close()
})

test('开发模式也能打开，热更新和样式不被内容安全策略拦下', async () => {
  const dev = await createServer({ logLevel: 'warn' })
  try {
    await dev.listen()
    const { page, problems } = await openPage('http://127.0.0.1:5183')
    assert.equal(await page.locator('html').getAttribute('data-app'), 'ready')
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).margin), '0px')
    assert.deepEqual(problems, [])
    await page.close()
  } finally {
    await dev.close()
  }
})

test('内容安全策略拦下外部连接和内联脚本', async () => {
  const { page } = await openPage()
  const blocked = await page.evaluate(async () => {
    const seen: string[] = []
    document.addEventListener('securitypolicyviolation', (e) => seen.push(e.effectiveDirective))
    // 策略失效时也只会连到本机空端口，不会真的发到外网
    await fetch('http://127.0.0.1:9/').catch(() => undefined)
    const script = document.createElement('script')
    script.textContent = 'document.documentElement.dataset.inline = "ran"'
    document.head.append(script)
    await new Promise((resolve) => setTimeout(resolve, 100))
    return { seen, inline: document.documentElement.dataset.inline ?? null }
  })
  assert.ok(blocked.seen.includes('connect-src'), blocked.seen.join())
  assert.ok(blocked.seen.some((d) => d.startsWith('script-src')), blocked.seen.join())
  assert.equal(blocked.inline, null)
  await page.close()
})
