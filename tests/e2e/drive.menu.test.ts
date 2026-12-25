import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import type { GameView } from '../../src/app/game.ts'
import { line } from '../helpers/autodriver.ts'
import type { StartData } from '../../src/ui/start.ts'
import { checkLayout, DESKTOP, shoot } from './drive.layout.ts'

// T08 第二步：开始页。真 Chrome、真键盘，底下的调试页照常运行。

const PHONE = { width: 844, height: 390 }

let server: ViteDevServer | undefined
let browser: Browser | undefined
let page: Page
const problems: string[] = []

before(async () => {
  server = await createServer({ logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: DESKTOP })
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => { if (!/^(http:\/\/127\.0\.0\.1:5183\/|data:)/.test(r.url())) problems.push(`外部请求 ${r.url()}`) })
  await page.goto('http://127.0.0.1:5183/?debug=1', { waitUntil: 'networkidle' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

/** 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码 */
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> =>
  page.evaluate<T>(`import('/tests/e2e/drive.menu.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
const button = (name: string | RegExp) => page.getByRole('button', { name })
const debugState = async () => JSON.parse(await page.locator('pre').textContent() ?? '') as { handle: number; pausedBy: string | null }

/** 应用可以直接把 GameView 里的东西交给界面，形状不合就过不了类型检查 */
export const startDataFrom = ({ history, problems: list }: GameView, linePackage: StartData['line'], difficulty: StartData['difficulty']): StartData =>
  ({ line: linePackage, difficulty, lastRun: history.runs.at(-1) ?? null, problems: list })

const lastRun = { difficulty: 'driver', card: { total: 86, medal: 'silver' } }
const fresh = { difficulty: 'driver', lastRun: null, problems: [] }

test('开始页：三站、方向、站距、难度、资料说明和安全提示都看得见，没有弹窗', async () => {
  await call('start', fresh)
  const text = await page.locator('.start').innerText() + await page.locator('.start svg').textContent()
  for (const wanted of [
    '徐家汇', '衡山路', '常熟路', 'Hengshan Road', '往富锦路', '1473 m', '1156 m', '银线', '还没有开过', 'OpenStreetMap contributors', 'ODbL',
    '站序、里程、速度码档位来自公开资料。坡度、弯道半径、各段限速为推定。', '这是游戏。现实中不要进入轨道和驾驶室。',
  ]) assert.ok(text.includes(wanted), `缺少：${wanted}`)
  assert.doesNotMatch(text, /真实还原|司机培训|训练合格/)
  assert.deepEqual(await page.locator('svg .route-name').allTextContents(), line.stations.map(({ name }) => name.zh))
  assert.ok(await page.getByRole('radio', { name: /正式司机/ }).isChecked())
  assert.equal(await page.getByRole('radio').count(), 3)
  assert.match(await page.locator('.start').innerText(), /规章[^]*不代表真实规章/)
  assert.equal(await page.getByRole('dialog').count(), 0)
})

test('站距由线路包里程算出，不是写死的', async () => {
  await call('start', fresh, 100)
  assert.deepEqual(await page.locator('svg .route-distance').allTextContents(), ['1473 m', '1256 m'])
})

test('只用键盘：选难度、开始；空格不被底下的驾驶键盘吞掉，焦点看得见', async () => {
  await call('start', fresh)
  await page.getByRole('radio', { name: /正式司机/ }).focus()
  await page.keyboard.press('ArrowDown')
  assert.deepEqual(await call('takeCalls'), ['difficulty:rules'])
  await page.keyboard.press('Tab')
  const begin = page.locator('.start-begin') // 按下后文字会变，不能按名字找
  assert.ok(await begin.evaluate((node) => node === document.activeElement), '难度之后就是开始')
  assert.notEqual(await begin.evaluate((node) => getComputedStyle(node).outlineStyle), 'none')
  const before = await debugState()
  await page.keyboard.press('Space')
  assert.deepEqual(await call('takeCalls'), ['start:rules'])
  assert.ok(await begin.isDisabled(), '按下后要有反应，不能连按')
  assert.deepEqual([(await debugState()).handle, (await debugState()).pausedBy], [before.handle, before.pausedBy])
})

test('资料来源：打开本地说明，逐条列出线路包的来源和网址，不外连；Esc 关闭后焦点回到按钮', async () => {
  await call('start', fresh)
  await button('资料来源').focus()
  await page.keyboard.press('Enter')
  const panel = page.getByRole('dialog', { name: '资料来源' })
  const text = await panel.innerText()
  const raw = await page.evaluate<{ title: string; url: string; caveat: string }[]>(`import('/data/lines/cn-shanghai-1/line.json').then((m) => Object.values(m.default.sources))`)
  assert.ok(raw.length >= 8)
  for (const { title, url, caveat } of raw) assert.ok(text.includes(title) && text.includes(url) && text.includes(caveat), title)
  for (const level of ['公开', '推定', '未知']) assert.ok(text.includes(level))
  assert.match(text, /参数参考 01A06 的 8 节 A 型车/)
  assert.equal(await panel.locator('a').count(), 0)
  const { top, bottom, scrolled } = await panel.evaluate((node) => ({ ...node.getBoundingClientRect().toJSON() as { top: number; bottom: number }, scrolled: node.scrollTop }))
  assert.ok(top > 0 && bottom < DESKTOP.height && scrolled === 0, `面板 ${top} 至 ${bottom}，滚到 ${scrolled}`)
  await shoot(page, 'start-sources')
  await page.keyboard.press('Escape')
  assert.equal(await panel.count(), 0)
  assert.ok(await button('资料来源').evaluate((node) => node === document.activeElement))
  assert.equal((await debugState()).pausedBy, null, 'Esc 只关面板，不碰游戏')
})

test('上次成绩：正式司机给分数和奖章，体验档给星；存储有问题要说', async () => {
  await call('start', { ...fresh, lastRun })
  assert.match(await page.locator('.start-last').innerText(), /86[^]*银章[^]*正式司机/)
  await call('start', { ...fresh, lastRun: { difficulty: 'easy', card: { total: 95, medal: 'gold' } }, problems: [{ area: 'runs', reason: 'full' }, { area: 'settings', reason: 'damaged' }] })
  assert.match(await page.locator('.start-last').innerText(), /★★★[^]*体验/)
  const notice = await page.getByRole('status').innerText()
  assert.match(notice, /成绩没有保存/)
  assert.match(notice, /设置/)
})

test('开始页在 1440×900 和 1024×640 不切边、不相叠；手机横屏可以上下滚，不横滚', async () => {
  await call('start', { ...fresh, lastRun })
  await checkLayout(page, 'start','.start')
  await call('start', { ...fresh, lastRun, problems: [{ area: 'runs', reason: 'full' }] })
  await checkLayout(page, 'start-notice','.start')
  await page.setViewportSize(PHONE)
  assert.ok(await page.locator('.start').evaluate((node) => node.scrollWidth <= node.clientWidth))
  await button('开始驾驶').scrollIntoViewIfNeeded()
  await button('开始驾驶').click()
  assert.deepEqual(await call('takeCalls'), ['start:driver'])
  await page.setViewportSize(DESKTOP)
})

test('关掉菜单后不留东西，调试页还在，全程没有错误、警告和外部请求', async () => {
  await call('closeMenu')
  assert.equal(await page.locator('.start, dialog').count(), 0)
  await button('restartTrip').click()
  assert.deepEqual(problems, [])
})
