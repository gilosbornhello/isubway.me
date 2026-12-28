import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { after, before, describe, test } from 'node:test'
import type { Page } from 'playwright'
import { addStamps } from '../../src/app/passport.ts'
import { enterAtlas } from './city.app.ts'
import { untilCab } from './loop.pilot.ts'
import { begin, enterMetro, frames, look, pilot } from './metro.app.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// T18 加固：生产构建、真 Chrome。画不了三维、断网、存不了东西、想往外连，三站、全网、漫游三处都看。

const { visit, shoot, origin } = useSite(4206, 'harden-app')
const SIZE = { width: 1200, height: 750 }

/** 三处各怎么进去。进去以后有三维画面 */
const PLACES: Readonly<Record<string, (page: Page) => Promise<void>>> = {
  async 三站(page) { await page.getByRole('button', { name: '开始驾驶', exact: true }).click(); await untilCab(page); await frames(page, 3) },
  async 全网(page) { await enterMetro(page) },
  async 漫游(page) { await enterAtlas(page) },
}

const NO_WEBGL = `{
  const { getContext } = HTMLCanvasElement.prototype
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...rest) }
}`

/** 不管应用自己做了什么，只要有违反策略的就记下 */
const WATCH_POLICY = `window.refused = []; document.addEventListener('securitypolicyviolation', (event) => { window.refused.push(event.effectiveDirective + ' ' + event.blockedURI) })`

/** 存下来的只许长这样：字段一个不多、一个不少，字只能是站名、线路、时刻这几种写法。认不出的都报出来 */
type Shape = RegExp | 'number' | 'number?' | readonly [Shape] | { readonly [name: string]: Shape } | { readonly each: Shape; readonly name: RegExp }
const isEach = (shape: Shape): shape is { readonly each: Shape; readonly name: RegExp } => typeof shape === 'object' && 'each' in shape
function oddOf(value: unknown, shape: Shape, where: string): string[] {
  if (shape instanceof RegExp) return typeof value === 'string' && shape.test(value) ? [] : [`${where} ${JSON.stringify(value)}`]
  if (shape === 'number' || shape === 'number?') return Number.isFinite(value) || (shape === 'number?' && value === null) ? [] : [`${where} ${JSON.stringify(value)}`]
  if (Array.isArray(shape)) return Array.isArray(value) ? value.flatMap((own, i) => oddOf(own, (shape as readonly [Shape])[0], `${where}[${i}]`)) : [`${where} 不是一列`]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${where} 不是一组`]
  const own = Object.entries(value)
  if (isEach(shape)) return own.flatMap(([name, one]) => (shape.name.test(name) ? oddOf(one, shape.each, `${where}.${name}`) : [`${where} 多了 ${name}`]))
  const known = shape as { readonly [name: string]: Shape }
  return [...Object.keys(known).filter((name) => !(name in value)).map((name) => `${where} 少了 ${name}`), ...own.flatMap(([name, one]) => { const next = known[name]; return next ? oddOf(one, next, `${where}.${name}`) : [`${where} 多了 ${name}`] })]
}
const TRIP = '3-shanghai-south-railway-station-to-north-jiangyang-road|all|3/hongkou-football-stadium|3/dabaishu|3-6a|easy|clear|free', MATE_KEY = `itrain:v1:mate:${TRIP}`
const STATION = /^(虹口足球场|赤峰路|大柏树)$/, STATION_ID = /^3\/(hongkou-football-stadium|chifeng-road|dabaishu)$/
/** 跟自己比的那一遍：哪一趟、当时的线网和车（一串校验数和车的参数）、什么时刻、起讫站名、得分、各站到得早晚和停得准不准、一条速度曲线 */
const MATE: Shape = { trip: new RegExp(`^${TRIP.replaceAll('|', '\\|')}$`), hash: /^[0-9a-f]{16}\+3-6a\+\d+\+[\d.,]+$/, at: /^\d{4}-\d\d-\d\dT\d\d:\d\dZ?$/, from: STATION, to: STATION, score: 'number?', stops: [{ station: STATION_ID, atS: 'number?', errorM: 'number?' }], points: [['number']] }
/** 护照：能开的线有几条，盖了章的线是哪条、什么颜色、几站、哪天 */
const STAMPS: Shape = { of: 'number', lines: { name: /^[0-9A-Za-z-]{1,20}$/, each: { kind: /^(own|watch)$/, name: /^(\d{1,2} 号线|浦江线)$/, colour: /^#[0-9a-f]{6}$/i, stations: 'number', on: /^\d{4}-\d\d-\d\d$/ } } }

test('存储内容的形状：盖了章的护照认得出，多一个字段、混进别的字都不放过', () => {
  const lines = [{ id: '3', name: { zh: '3 号线' }, colour: { value: '#f9d616' } }] as unknown as Parameters<typeof addStamps>[2]
  const { stamps } = addStamps(null, [{ line: '3', sections: 28, left: 0, stations: 29, kind: 'own' }], lines, '2026-12-25'), own = stamps.lines['3']
  assert.deepEqual(oddOf(JSON.parse(JSON.stringify(stamps)), STAMPS, '护照'), [])
  assert.equal(oddOf({ ...stamps, who: '某人' }, STAMPS, '护照').length, 1)
  assert.equal(oddOf({ ...stamps, lines: { 3: { ...own, name: '某人' } } }, STAMPS, '护照').length, 1)
  assert.equal(oddOf({ ...stamps, lines: { 3: { ...own, at: [31.2, 121.5] } } }, STAMPS, '护照').length, 1)
})

describe('X10：不支持 WebGL 2', { concurrency: 3 }, () => {
  const ENTRIES: Readonly<Record<string, (page: Page) => Promise<unknown>>> = {
    三站: (page) => page.getByRole('button', { name: '开始驾驶', exact: true }).click(),
    全网: (page) => page.getByRole('button', { name: /^全网驾驶/ }).click(),
    漫游: (page) => page.getByRole('button', { name: /上海全网/ }).first().click(),
  }
  for (const [name, enter] of Object.entries(ENTRIES)) test(`${name}：说清是浏览器画不了三维，不说成资料没读到；车站介绍照样能看，全网的站都能翻`, async () => {
    const { page } = await visit('', { size: SIZE, prepare: (fresh) => fresh.addInitScript({ content: NO_WEBGL }) })
    await home(page).waitFor()
    await enter(page)
    const dialog = page.getByRole('dialog').first()
    for (let i = 0; i < 400 && !await dialog.count() && !await page.getByText('没有读到').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
    assert.equal(await page.getByText('没有读到').count(), 0, '说成了资料没有读到')
    assert.match(await dialog.innerText(), /WebGL 2/)
    assert.equal(await page.locator('canvas').count(), 0)
    await shoot(page, `没有WebGL-${name}`)
    await page.getByRole('button', { name: '车站介绍' }).click()
    const card = page.locator('dialog.station-card')
    await card.locator('.card-full').waitFor()
    assert.equal(await card.getByRole('heading').first().textContent(), '徐家汇')
    assert.equal(await card.locator('option').count(), 532)
    assert.equal(await card.locator('optgroup').count(), 21)
    await card.getByRole('combobox').selectOption('18/fudan-university')
    assert.equal(await card.getByRole('heading').first().textContent(), '复旦大学')
    await shoot(page, `没有WebGL-${name}-车站介绍`)
    await page.keyboard.press('Escape')
    assert.equal(await card.count(), 0)
    // 直达链接进来的，点重试回得了首页，不会一直撞在这里
    await page.getByRole('button', { name: '重试' }).click()
    await home(page).waitFor()
    await page.context().close()
  })

  test('从直达链接进来也一样，重试回首页', async () => {
    const { page } = await visit('?ride=3', { size: SIZE, prepare: (fresh) => fresh.addInitScript({ content: NO_WEBGL }) })
    const dialog = page.getByRole('dialog').first()
    for (let i = 0; i < 400 && !await dialog.count() && !await page.getByText('没有读到').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
    assert.match(await dialog.innerText(), /WebGL 2/)
    await page.getByRole('button', { name: '重试' }).click()
    await home(page).waitFor()
    await page.context().close()
  })
})

describe('X11：断网', { concurrency: 2 }, () => {
  test('网页打开了、脚本没下载到：说明请检查网络，不是白屏；网好了刷新就正常，那一句收走', async () => {
    const { page } = await visit('', { size: SIZE, prepare: (fresh) => fresh.route(/assets\/.*\.js$/, (route) => route.abort()) })
    await page.waitForTimeout(100)
    assert.equal(await page.locator('.boot-note').evaluate((node) => getComputedStyle(node).visibility), 'hidden', '一打开就闪一下')
    // 样式动画走真的时间，不归测试的时钟管
    await page.waitForFunction(() => { const note = document.querySelector('.boot-note'); return note !== null && getComputedStyle(note).visibility === 'visible' })
    assert.match(await page.locator('body').innerText(), /没有载入完。请检查网络，再刷新一次。/)
    await shoot(page, '脚本没下载到')
    await page.unroute(/assets\/.*\.js$/)
    await page.reload()
    await home(page).waitFor()
    assert.equal(await page.locator('.boot-note').count(), 0)
    await page.context().close()
  })

  for (const [name, enter] of Object.entries(PLACES)) test(`${name}：打开以后断网照样能用；断着网刷新是浏览器自己的断网页，连上再刷新就回来`, async () => {
    const { page } = await visit('', { size: SIZE })
    await home(page).waitFor()
    await enter(page)
    await page.context().setOffline(true)
    await frames(page, 10)
    assert.equal(await page.locator('canvas').first().isVisible(), true)
    const failure = await page.reload().then(() => null, (error: unknown) => String(error))
    assert.match(failure ?? '', /ERR_INTERNET_DISCONNECTED/)
    // 浏览器自己的断网页，有字，不是白屏
    assert.ok((await page.locator('body').innerText()).trim().length > 10)
    await shoot(page, `断网刷新-${name}`)
    await page.context().setOffline(false)
    await page.goto(origin)
    await home(page).waitFor()
    await page.context().close()
  })
})

describe('X09：本机存储，全网和漫游', { concurrency: 3 }, () => {
  const FULL = `Storage.prototype.setItem = () => { throw new DOMException('写满了', 'QuotaExceededError') }`
  const DENIED = `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError') } })`
  const BROKEN = `if (!sessionStorage.getItem('done')) { sessionStorage.setItem('done', '1'); for (const key of ['settings', 'runs', 'hints', 'curves', 'reports', 'best:cn-shanghai-1:0-2', 'journal', 'tape:5ar8']) localStorage.setItem('itrain:v1:' + key, '{坏') }`
  for (const [state, script] of [['写满', FULL], ['禁用', DENIED], ['内容损坏', BROKEN]] as const) test(`${state}：全网开得走、停得下、到终点有曲线，漫游进得去，都不报错`, async () => {
    const { page, end } = await visit('?ride=3', { size: SIZE, prepare: (fresh) => fresh.addInitScript({ content: script }) })
    await arriveInCab(page)
    const seen = await pilot(page, () => false)
    assert.match(seen.dialog ?? '', /到了$/)
    await page.locator('.journey').first().waitFor()
    if (state !== '内容损坏') assert.match(await page.getByRole('dialog').innerText(), /曲线没有保存/, '没说曲线存不下')
    await shoot(page, `存储-${state}-到站`)
    await click(page, '返回首页')
    await home(page).waitFor()
    await enterAtlas(page)
    await click(page, '回开始页')
    await home(page).waitFor()
    await end()
  })

  test('手册和录带坏了：司机手册照样打开，当作还没开过，不报错', async () => {
    const { page, end } = await visit('', { size: SIZE, prepare: (fresh) => fresh.addInitScript({ content: BROKEN }) })
    await click(page, /^司机手册/)
    for (let i = 0; i < 300 && !await page.locator('.book-lines').count(); i++) { await page.waitForTimeout(10); await frames(page, 1) }
    assert.match(await page.locator('.book-card strong').first().innerText(), /点亮 0\/\d+ 段/)
    await click(page, '最近十趟')
    assert.equal(await page.locator('.book-trip').count(), 0)
    await end()
  })

  test('开到一半存储被别处清空：接着开，设置和曲线照常存得下', async () => {
    const { page, end } = await visit('?ride=3', { size: SIZE })
    await arriveInCab(page)
    await pilot(page, ({ kmh }) => kmh > 30)
    await page.evaluate(() => localStorage.clear())
    await page.keyboard.press('Escape')
    await page.getByRole('radio', { name: '低', exact: true }).check()
    await click(page, '继续')
    assert.match((await pilot(page, () => false)).dialog ?? '', /到了$/)
    await page.locator('.journey').first().waitFor()
    // 正好这几个键，多一个都不行。录带的编号由时刻来，写不死
    const kept = await page.evaluate(() => Object.keys(localStorage).sort().map((key) => [key.replace(/^(itrain:v1:tape:)[0-9a-z]{4,12}$/, '$1<编号>'), localStorage.getItem(key) ?? ''] as const))
    assert.deepEqual(kept.map(([key]) => key), ['itrain:v1:curves', 'itrain:v1:journal', MATE_KEY, 'itrain:v1:settings', 'itrain:v1:stamps', 'itrain:v1:tape:<编号>'])
    const read = (name: string): unknown => JSON.parse(kept.find(([key]) => key === name)?.[1] ?? assert.fail(name))
    assert.deepEqual(oddOf(read(MATE_KEY), MATE, '自己最好那遍'), [])
    assert.deepEqual(oddOf(read('itrain:v1:stamps'), STAMPS, '护照'), [])
    await end()
  })
})

describe('画面被显卡收走，一直不还', { concurrency: 2 }, () => {
  /** 收走以后留着那个扩展，才还得回来 */
  const LOSE = `{ window.lent = [...document.querySelectorAll('canvas')].map((node) => node.getContext('webgl2')).find(Boolean).getExtension('WEBGL_lose_context'); window.lent.loseContext() }`
  test('漫游：先说正在恢复，十秒后换成能点的重新载入；这时还回来了，照样接着看', async () => {
    const { page, end } = await visit('', { size: SIZE })
    await PLACES['漫游']?.(page)
    await page.getByRole('button', { name: '播放', exact: true }).click()
    await frames(page, 5)
    await page.evaluate(LOSE)
    const alert = page.getByRole('alert')
    await alert.getByText('画面中断了，正在恢复。').waitFor()
    await frames(page, 1)
    assert.ok(await page.getByRole('button', { name: '播放', exact: true }).isVisible(), '没有停车')
    await frames(page, 21, 500)
    await alert.getByText('画面没能恢复').waitFor()
    await shoot(page, '漫游-画面没能恢复')
    assert.ok(await alert.getByRole('button', { name: '重新载入' }).isVisible())
    await page.evaluate('window.lent.restoreContext()')
    await alert.waitFor({ state: 'detached' })
    await frames(page, 3)
    assert.equal(await page.locator('.atlas-window canvas').count(), 1)
    await page.evaluate(LOSE)
    await alert.getByText('画面中断了，正在恢复。').waitFor()
    await frames(page, 21, 500)
    await alert.getByRole('button', { name: '重新载入' }).click()
    await home(page).waitFor()
    await end()
  })
  test('全网到站页：丢了再还，还在到站页，能从这一站接着开', async () => {
    const { page, end } = await visit('?ride=pujiang', { size: SIZE })
    await arriveInCab(page)
    assert.match((await pilot(page, () => false)).dialog ?? '', /到了$/)
    await page.evaluate(LOSE)
    await page.waitForTimeout(150)
    await frames(page, 3)
    await shoot(page, '到站页-丢了画面')
    await page.evaluate('window.lent.restoreContext()')
    await page.waitForTimeout(150)
    await frames(page, 3)
    await shoot(page, '到站页-画面恢复')
    assert.match((await look(page)).dialog ?? '', /到了$/)
    await click(page, '从这一站接着开')
    await page.waitForTimeout(60)
    await frames(page, 25)
    assert.deepEqual([(await look(page)).dialog, (await look(page)).station], [null, '闵瑞路'])
    await shoot(page, '到站页-接着开')
    await end()
  })
})

describe('内容安全策略', { concurrency: 3 }, () => {
  /** 冒充外站，在本机听着。被拦下的请求浏览器也会报一声，所以看有没有真的送来一个字节 */
  let heard: string[] = []
  const stranger = createServer((socket) => { socket.on('data', (sent) => { heard.push(sent.toString('latin1').split('\r\n')[0] ?? ''); socket.destroy() }).on('error', () => undefined) })
  const strangeUrl = (): string => {
    const at = stranger.address()
    return `http://127.0.0.1:${at && typeof at === 'object' ? at.port : assert.fail('没有听着')}/`
  }
  before(async () => {
    await new Promise<void>((done) => { stranger.listen(0, '127.0.0.1', done) })
    await fetch(strangeUrl()).catch(() => undefined)
    assert.deepEqual(heard, ['GET / HTTP/1.1'], '这个外站自己就连不上，什么都证明不了')
    heard = []
  })
  after(() => { stranger.close() })
  /** 每种往外连的办法都试一遍 */
  const tryAll = (away: string): string => `(async () => {
    const away = '${away}', add = (tag, set) => { const node = document.createElement(tag); Object.assign(node, set); document.body.append(node); return node }
    window.refused.length = 0
    await fetch(away).catch(() => {})
    try { new WebSocket(away.replace('http', 'ws')) } catch {}
    try { new EventSource(away) } catch {}
    try { navigator.sendBeacon(away, 'x') } catch {}
    try { new Worker(URL.createObjectURL(new Blob(['1']))) } catch {}
    add('img', { src: away + 'a.png' }); add('script', { src: away + 'a.js' }); add('link', { rel: 'stylesheet', href: away + 'a.css' }); add('iframe', { src: away }); add('video', { src: away + 'a.mp4' })
    add('script', { textContent: 'window.inlineRan = true' }); add('style', { textContent: 'body { outline: 1px solid red }' }); add('object', { data: away })
    new FontFace('外来', 'url(' + away + 'a.woff2)').load().catch(() => {})
    const form = add('form', { action: away, method: 'post' }); form.submit()
  })()`
  for (const [name, enter] of Object.entries(PLACES)) test(`${name}：自己一次也没违反；故意往外连、塞内联脚本和样式，样样都被拦下`, async () => {
    const { page } = await visit('', { size: SIZE, prepare: (fresh) => fresh.addInitScript({ content: WATCH_POLICY }) })
    await home(page).waitFor()
    await enter(page)
    await frames(page, 10)
    assert.deepEqual(await page.evaluate('window.refused'), [])
    const wanted = ['connect-src', 'font-src', 'form-action', 'frame-src', 'img-src', 'media-src', 'object-src', 'script-src-elem', 'style-src-elem', 'worker-src']
    await page.evaluate(tryAll(strangeUrl()))
    // 拦下的通知由浏览器陆续发来，表单最慢
    const kindsNow = () => page.evaluate<string[]>(`[...new Set(window.refused.map((said) => said.split(' ')[0]))].sort()`)
    for (let i = 0; i < 60 && (await kindsNow()).length < wanted.length; i++) await page.waitForTimeout(50)
    assert.deepEqual(await kindsNow(), wanted)
    const [inlineRan, outline] = await page.evaluate<[boolean, string]>('[window.inlineRan === true, getComputedStyle(document.body).outlineStyle]')
    assert.deepEqual([inlineRan, outline], [false, 'none'])
    assert.deepEqual(heard, [], '有请求发出去了')
    await page.context().close()
  })
})

test('全网选线页：进来、选好、发车都没有违反策略', async () => {
  const { page, end } = await visit('?ride=network', { size: SIZE, prepare: (fresh) => fresh.addInitScript({ content: WATCH_POLICY }) })
  await arriveInCab(page)
  await begin(page)
  assert.equal((await look(page)).dialog, null)
  assert.deepEqual(await page.evaluate('window.refused'), [])
  await end()
})
