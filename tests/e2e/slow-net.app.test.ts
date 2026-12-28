import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page, Route } from 'playwright'
import { PATIENCE } from '../../src/line/again.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// 网络断断续续。生产构建、真 Chrome；断法由测试拦请求来造，时钟由测试推。

const { visit, shoot, origin } = useSite(4207, 'slow-net')
const BIG = /\/assets\/quality-[^/]*\.js$/, DATA = /\/assets\/city\/shanghai\/network-[^/]*\.json$|\/assets\/network-[^/]*\.json$/
const failed = (page: Page) => page.getByText('全网资料没有读到。')
/** 数每个文件要了几次；how 决定第几次怎么回，不管的照常 */
function watchFile(page: Page, file: RegExp, how: (route: Route, nth: number) => Promise<void> | void): { readonly times: Map<string, number>; readonly othersThen: Map<string, number>[] } {
  const times = new Map<string, number>(), othersThen: Map<string, number>[] = []
  void page.route('**/assets/**', async (route) => {
    const url = route.request().url(), nth = (times.get(url) ?? 0) + 1
    if (file.test(url)) othersThen.push(new Map(times))
    times.set(url, nth)
    if (file.test(url)) await how(route, nth)
    else await route.continue()
  })
  return { times, othersThen }
}
const QUIET = `Object.defineProperty(window, 'requestIdleCallback', { get: () => () => 1, set: () => undefined })`
/** 先停好时钟、不让首页提前下载，再从首页点一条线：时钟往前一跳，网页会当成停了很久，把正在下的都断掉 */
async function clickLine(file: RegExp, how: (route: Route, nth: number) => Promise<void> | void, script = '') {
  const { page } = await visit('', { prepare: (own) => own.addInitScript(QUIET + ';' + script) })
  await home(page).waitFor()
  const seen = watchFile(page, file, how)
  await page.getByRole('button', { name: /^3 号线/ }).first().click()
  return { page, ...seen }
}
/** 用例的时钟不动，网页就不会察觉停住了 */
async function push(page: Page, until: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !until(); i++) { await page.clock.fastForward(500); await page.waitForTimeout(20) }
  assert.ok(until())
}
const again = (times: ReadonlyMap<string, number>): string[] => [...times].filter(([, n]) => n > 1).map(([url]) => url)

describe('全网驾驶：文件没要到', { concurrency: 3 }, () => {
  for (const [name, file, breaks] of [['脚本断一次', BIG, 1], ['脚本断两次', BIG, 2], ['资料断两次', DATA, 2]] as const) test(`${name}：自己再要，进得了驾驶室；别的文件不重要`, async () => {
    const { page, othersThen } = await clickLine(file, (route, nth) => (nth <= breaks ? route.abort('connectionreset') : route.continue()))
    await arriveInCab(page)
    // 补要的那一次发出时，别的都只要过一次。资料第二次补的时候脚本已经在装了，从缓存里拿也会数到，所以看头一次补
    assert.deepEqual(again(new Map([...othersThen[file === DATA ? 1 : breaks] ?? []].filter(([url]) => !file.test(url)))), [])
    assert.ok(othersThen.length > breaks)
    await page.context().close()
  })

  test('一个文件停住不来：等一阵重新要，进得了驾驶室', async () => {
    let asked = 0
    const { page } = await clickLine(BIG, (route, nth) => { asked = nth; return nth === 1 ? undefined : route.continue() })
    await page.locator('.atlas-wait').waitFor()
    await page.waitForTimeout(500)
    await page.clock.fastForward(9000)
    await page.clock.fastForward(100)
    await page.getByText(/网络(较慢|停住)/).waitFor()
    await shoot(page, '网络较慢')
    await push(page, () => asked >= 2)
    await arriveInCab(page)
    await page.context().close()
  })

  test('收到的内容不对：不当成功，绕过缓存重新要', async () => {
    const { page } = await clickLine(BIG, (route, nth) => (nth === 1 ? route.fulfill({ contentType: 'text/javascript', body: 'export {}' }) : route.continue()),
      `(() => { const real = window.fetch; window.caches9 = []; window.fetch = (url, init) => { if (/quality-/.test(String(url))) window.caches9.push(init?.cache ?? ''); return real(url, init) } })()`)
    await arriveInCab(page)
    assert.deepEqual(await page.evaluate('window.caches9'), ['default', 'reload'])
    await page.context().close()
  })

  test('一直要不到：次数有上限，说明原因；网好了按「再读一次」，回到同一趟', async () => {
    let isBroken = true, refused = 0
    const { page } = await clickLine(BIG, (route) => { if (!isBroken) return route.continue(); refused++; return route.abort('connectionreset') })
    await failed(page).waitFor() // 断了马上说，还在自动再试
    const gaveUp = page.getByText('试了几次都不行')
    for (let i = 0; i < 400 && !await gaveUp.count(); i++) { await page.clock.fastForward(200); await page.waitForTimeout(20) }
    await gaveUp.waitFor()
    const most = refused
    assert.ok(most >= 3 && most <= PATIENCE.most + 1, `要了 ${most} 次`) // 头一回断了马上补一次，所以多一次
    await page.clock.fastForward(12_000)
    await page.waitForTimeout(500)
    assert.equal(refused, most, '停下以后不再偷偷要')
    await shoot(page, '试了几次都不行')
    isBroken = false
    await Promise.all([page.waitForEvent('load'), click(page, '再读一次')])
    await arriveInCab(page)
    await page.context().close()
  })
})

describe('首页和三站', { concurrency: 3 }, () => {
  const HOME = /\/assets\/home-[^/]*\.js$/
  test('首页脚本断一次：自己重开，首页照常', async () => {
    let refused = 0
    const { page } = await visit('', { prepare: (own) => { watchFile(own, HOME, (route) => (refused++ === 0 ? route.abort('connectionreset') : route.continue())); return Promise.resolve() } })
    for (let i = 0; i < 300 && !await home(page).count(); i++) { await page.clock.fastForward(200).catch(() => undefined); await page.waitForTimeout(20) }
    await home(page).waitFor()
    assert.ok(refused > 1, '没断到首页脚本，多半是它改了名')
    assert.equal(await page.locator('.boot-note').count(), 0)
    assert.equal(await page.evaluate(`location.origin`), origin)
    await page.context().close()
  })

  test('首页脚本一直不来：不留黑屏，说明原因；网好了按「再试一次」就进首页', async () => {
    let isBroken = true, loads = 0
    const { page } = await visit('', { prepare: (own) => { own.on('load', () => loads++); watchFile(own, HOME, (route) => (isBroken ? route.abort('connectionreset') : route.continue())); return Promise.resolve() } })
    const button = page.getByRole('button', { name: '再试一次' })
    for (let i = 0; i < 600 && !await button.count().catch(() => 0); i++) { await page.clock.fastForward(500).catch(() => undefined); await page.waitForTimeout(20) }
    await button.waitFor()
    assert.match(await page.locator('.boot-note').innerText(), /网页没有载入完。请检查网络/)
    assert.ok(loads <= 7, `重开了 ${loads} 次`)
    await shoot(page, '首页没载入完')
    isBroken = false
    await button.click()
    await home(page).waitFor()
    await page.context().close()
  })

  test('点「开始驾驶」时脚本断一次：自己再要，进得了驾驶室', async () => {
    const { page } = await visit('', { prepare: async (own) => {
      await own.addInitScript(QUIET)
      watchFile(own, BIG, (route, nth) => (nth === 1 ? route.abort('connectionreset') : route.continue()))
    } })
    await home(page).waitFor()
    await click(page, '开始驾驶')
    for (let i = 0; i < 300 && !await page.locator('.hud canvas').count(); i++) { await page.clock.fastForward(100); await page.waitForTimeout(20) }
    await page.locator('.hud canvas').waitFor()
    await page.context().close()
  })
})
