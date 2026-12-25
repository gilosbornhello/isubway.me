import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createDriver } from '../helpers/autodriver.ts'
import { alter, createStage, openBench, running, settings, type Bench } from './drive.stage.ts'
import type { DeskState } from '../../src/ui/hud.ts'

// T11 驾驶台布局：三维台面是主要信息源，上面叠一层透明的真按钮，另有一份给读屏软件的读数。

const SIZES = [{ width: 1920, height: 1080 }, { width: 1024, height: 640 }] as const
const DESK_KEYS = ['traction', 'neutral', 'brake', 'openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency', 'emergency'] as const
interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

let bench: Bench
before(async () => { bench = await openBench('visual-cab.hud.page.ts') })
after(() => bench?.close())
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => bench.call<T>(name, ...args)
const boxOf = (selector: string): Promise<Box> => bench.page.locator(selector).evaluate((node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { left, top, right, bottom } })
const middle = ({ left, top, right, bottom }: Box) => [(left + right) / 2, (top + bottom) / 2] as const

/** 改窗口大小，等画布和按钮跟过去 */
async function resize(size: { readonly width: number; readonly height: number }): Promise<void> {
  await bench.page.setViewportSize(size)
  await bench.page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)) }))
}

test('两种尺寸：没有网页仪表板；画布和提示栏上下相接；每个实体按钮上正好有一个能点到的真按钮', async () => {
  const stage = createStage()
  await call('open', settings)
  for (const size of SIZES) {
    await resize(size)
    await call('show', stage.view())
    assert.equal(await bench.page.locator('.hud-panel, .gauge, .handle svg').count(), 0, '两套仪表并排了')
    const [canvas, guide, root] = [await boxOf('.hud canvas'), await boxOf('.hud-guide'), await boxOf('.hud')]
    assert.ok(Math.abs(canvas.bottom - guide.top) <= 1 && Math.abs(guide.bottom - size.height) <= 1 && canvas.right - canvas.left === size.width, JSON.stringify({ canvas, guide, root }))
    assert.ok((canvas.bottom - canvas.top) / size.height > 0.83, '画面应占八成以上')
    const drawn = await call<Record<string, Box>>('drawnBoxes')
    assert.deepEqual(Object.keys(drawn).sort(), [...DESK_KEYS].sort())
    for (const key of DESK_KEYS) {
      const button = await boxOf(`.key-${key}`), solid = drawn[key] ?? assert.fail(key)
      for (const side of ['left', 'top', 'right', 'bottom'] as const) assert.ok(Math.abs(button[side] - solid[side]) < 1, `${key} ${side} ${button[side]} ${solid[side]}`)
      assert.ok(button.right - button.left >= 44 && button.bottom - button.top >= 44, key)
      const hit = await bench.page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.className ?? '', middle(button))
      assert.ok(hit.includes(`key-${key}`), `${key} 点到了 ${hit}`)
    }
    // 测试页底下还有调试页，所以只看界面自己
    assert.deepEqual(await bench.page.locator('.hud').evaluate((node) => [node.scrollWidth, node.scrollHeight]), [size.width, size.height], '出了滚动条')
  }
})

test('鼠标：按下、按住、拖出、松开各算一次，不会顺带转头；按着时实体按钮陷下去；转头后按钮跟着走', async () => {
  const { page } = bench, stage = createStage()
  await resize(SIZES[0])
  await call('show', stage.view())
  await page.evaluate(() => { document.querySelector('.hud-window')?.addEventListener('pointerdown', () => { document.body.dataset.turned = 'yes' }) })
  const [x, y] = middle(await boxOf('.key-close'))
  await page.mouse.move(x, y)
  const up = await call<string>('picture')
  await page.mouse.down()
  assert.deepEqual(await call('takeCalls'), ['press:close'])
  assert.deepEqual((await call<DeskState>('desk')).pressed, [], '下一次 update 才算进去')
  assert.ok(await call<string>('picture') !== up, '按下去台面没有变')
  assert.deepEqual((await call<DeskState>('desk')).pressed, ['close'])
  await page.mouse.move(x + 500, y - 400, { steps: 3 })
  assert.deepEqual(await call('takeCalls'), [], '拖出去还算按着')
  await page.mouse.up()
  assert.deepEqual(await call('takeCalls'), ['release:close'])
  assert.ok(await call<string>('picture') === up, '松开后没有弹起来')
  assert.equal(await page.evaluate(() => document.body.dataset.turned), undefined, '按按钮带动了转头')

  await call('show', stage.view(), { view: 'front', isLeftAvailable: true }, -0.35)
  const turned = await boxOf('.key-close'), drawn = (await call<Record<string, Box>>('drawnBoxes')).close ?? assert.fail()
  assert.ok(turned.left > x && Math.abs(turned.left - drawn.left) < 1)
  await call('show', stage.view(), { view: 'front', isLeftAvailable: true }, 1)
  assert.equal(await page.locator('.key-openLeft').isVisible(), false, '转到画面外的按钮不该还能点')
})

test('键盘：Tab 走得到每个按钮，焦点看得见，回车算按一次；用鼠标点过不抢焦点', async () => {
  const { page } = bench, stage = createStage()
  await call('show', stage.view())
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
  await call('takeCalls')
  const reached: string[] = []
  // 从刚才鼠标点过的地方往后走。测试页底下还有开发用的调试页，它的按钮和文档本身不算
  for (let i = 0; i < 30 && reached.length < 12; i++) {
    await page.keyboard.press('Tab')
    if (!await page.evaluate(() => document.activeElement?.closest('.hud'))) continue
    const focus = await page.evaluate(() => {
      const node = document.activeElement
      return node instanceof HTMLButtonElement ? { name: [...node.classList].find((it) => it.startsWith('key-'))?.slice(4) ?? '', outline: getComputedStyle(node).outlineStyle, width: parseFloat(getComputedStyle(node).outlineWidth) } : null
    })
    assert.ok(focus && focus.outline !== 'none' && focus.width >= 2, `第 ${i + 1} 个看不见焦点 ${JSON.stringify(focus)}`)
    reached.push(focus.name)
    await page.keyboard.press('Enter')
    assert.deepEqual(await call('takeCalls'), [`press:${focus.name}`, `release:${focus.name}`])
  }
  assert.deepEqual([...reached].sort(), [...DESK_KEYS, 'pause', 'view'].sort())
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur() })
  await page.mouse.click(...middle(await boxOf('.key-creep')))
  assert.equal(await page.evaluate(() => document.activeElement === document.body), true)
  await call('takeCalls')
  assert.match(await page.getByRole('button', { name: /^紧急制动/ }).innerText(), /紧急制动/)
})

test('读数：和快照一致；读屏软件读得到车速、限速、手柄和亮着的灯；前方限速、可按的按钮交给台面', async () => {
  const { page } = bench, stage = createStage()
  const meter = async (name: string) => {
    const node = page.getByRole('meter', { name })
    return [await node.getAttribute('aria-valuenow'), await node.textContent()]
  }
  stage.until(createDriver(), ({ doors }) => doors.closeReady)
  await call('show', stage.view())
  assert.deepEqual((await call<DeskState>('desk')).ready, ['close'])
  stage.until(createDriver(), ({ phase, atc, train }) => phase === 'running' && atc.next !== null && atc.next.atM - train.x < 150)
  const now = stage.now(), { atc, train } = now, next = atc.next ?? assert.fail()
  await call('show', stage.view())
  const kmh = String(Math.round(train.v * 3.6)), percent = Math.round(train.handle / 10)
  assert.deepEqual(await meter('实际速度'), [kmh, kmh])
  assert.equal((await meter('手柄位置'))[0], String(percent))
  assert.equal(await page.locator('.gauge-code').textContent(), `限速 ${atc.codeKmh}`)
  assert.equal(await page.locator('.hud-next').textContent(), `前方 ${Math.round(next.atM - train.x)} m 限速 ${next.codeKmh}`)
  const desk = await call<DeskState>('desk')
  assert.ok(Math.abs((desk.next?.aheadM ?? NaN) - (next.atM - train.x)) < 1e-6 && desk.next?.codeKmh === next.codeKmh)
  assert.deepEqual([desk.lamps.locked, desk.lamps.overspeed, desk.lamps.emergency], [true, false, false])
  const spoken = () => page.locator('.lamp').evaluateAll((nodes) => nodes.filter((node) => node.ariaHidden !== 'true').map((node) => node.textContent))
  assert.ok((await spoken()).includes('门关好') && !(await spoken()).includes('超速'), '灭着的灯不该读出来')
  await call('show', alter(stage.view(), { atc: { ...atc, overspeed: true, intervention: 'emergency' } }))
  assert.deepEqual((await call<DeskState>('desk')).lamps, { overspeed: true, aligned: false, locked: true, braking: true, emergency: true })
  assert.equal(await page.locator('.lamp.is-emergency').count(), 1)

  // 关掉前方限速和顶栏：台面上没有前方限速，画布接到最上面
  await call('open', { ...settings, showNextCode: false, showTopBar: false })
  await call('show', stage.view())
  assert.equal((await call<DeskState>('desk')).next, null)
  assert.equal((await boxOf('.hud canvas')).top, 0)
})

test('看左侧时台面不在眼前：开关门的按钮收进提示栏，不盖住画面和文字；停过时换成授权开门', async () => {
  const { page } = bench, stage = createStage(), left = { view: 'left', isLeftAvailable: true } as const
  await call('open', settings)
  const visible = () => page.locator('.hud-desk button').evaluateAll((nodes) => nodes.filter((node) => node.checkVisibility()).map((node) => [...node.classList].find((it) => it.startsWith('key-'))?.slice(4)))
  const checkRow = async () => {
    for (const size of SIZES) {
      await resize(size)
      const guide = await boxOf('.hud-guide'), words = await page.locator('.hud-message').evaluate((node) => {
        const range = document.createRange()
        range.selectNodeContents(node)
        const { left, top, right, bottom } = range.getBoundingClientRect()
        return { left, top, right, bottom }
      })
      const buttons = await page.locator('.hud-desk button, .hud-guide button').evaluateAll((nodes) => nodes.filter((node) => node.checkVisibility()).map((node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { name: node.textContent, left, top, right, bottom } }))
      for (const [i, { name, left, top, right, bottom }] of buttons.entries()) {
        assert.ok(top >= guide.top && bottom <= guide.bottom && bottom - top >= 44 && right <= size.width, `${name} 不在提示栏里`)
        assert.ok(words.right <= left, `${size.width}：文字压到 ${name}`)
        for (const other of buttons.slice(i + 1)) assert.ok(right <= other.left || other.right <= left, `${name} 压到 ${other.name}`)
      }
      assert.ok(words.top >= guide.top && words.bottom <= guide.bottom, '文字高出提示栏')
    }
  }
  stage.until(createDriver(), ({ phase, stop }) => phase === 'stopped' && stop.stationIndex === 1)
  await call('show', stage.view(), left)
  assert.deepEqual(await visible(), ['openLeft', 'close', 'openRight'])
  await checkRow()
  await page.locator('.key-openLeft').click()
  assert.deepEqual(await call('takeCalls'), ['press:openLeft', 'release:openLeft'])

  const over = createStage()
  over.until(createDriver({ aimM: 0.8 }), ({ phase }) => phase === 'stopped')
  await call('show', over.view(), left)
  assert.deepEqual(await visible(), ['close', 'requestOverride'])
  await checkRow()
  const short = createStage()
  short.until(createDriver({ aimM: -1 }), ({ phase }) => phase === 'stopped')
  short.hold(0.1, { handle: -1000 })
  await call('show', { ...short.view(), handle: -500 }, left)
  await checkRow()
  await call('show', { ...short.view(), handle: -1000 }, left)
  assert.deepEqual(await visible(), ['close', 'creep'])
  await checkRow()

  const rules = createStage('rules')
  rules.until(createDriver(), ({ phase }) => phase === 'readyToDepart')
  await call('show', { ...rules.view(), handle: 500 }, left)
  assert.deepEqual(await visible(), [], '确认门关好时门已经锁了，不用再放开关门')
  await checkRow()
  // 回到前面，按钮回到台面上
  stage.until(createDriver(), running(500))
  await call('show', stage.view())
  assert.equal((await visible()).length, 10)
  const drawn = (await call<Record<string, Box>>('drawnBoxes')).close ?? assert.fail()
  assert.ok(Math.abs((await boxOf('.key-close')).left - drawn.left) < 1)
  await call('close')
  assert.equal(await page.locator('.hud, canvas').count(), 0)
  assert.deepEqual(bench.problems, [])
})
