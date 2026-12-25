import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick } from './metro.app.ts'

// 照这条线平时的方式开：选线页、三种开法、接手和交还，和各线不同的驾驶室、车头。生产构建、真 Chrome。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/SH14/shots` : null
let server: PreviewServer | undefined, browser: Browser | undefined
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const click = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\s*(C|Esc|T|Enter)?$`) }).first().click({ timeout: 5000 })
const read = async (page: Page, selector: string) => await page.locator(selector).first().textContent() ?? ''
async function open(size = { width: 1440, height: 900 }) {
  const opened = await openHome(browser, size)
  await enterMetro(opened.page)
  return { ...opened, async end() { assert.deepEqual(opened.problems, []); await opened.context.close() } }
}
/** 看着等到成立，最多这么多次，每次 0.24 秒 */
async function until(page: Page, isDone: (seen: Awaited<ReturnType<typeof look>>) => boolean, most = 900): Promise<void> {
  for (let i = 0; i < most; i++) { if (isDone(await look(page))) return; await page.clock.fastForward(240) }
  assert.fail(`一直没有等到：${JSON.stringify(await look(page))}`)
}
const usual = (page: Page) => click(page, '照平时的方式开')

describe('照平时的方式开', { concurrency: 3 }, () => {
  test('六条线各拍驾驶室和车外；台面盖着时没有可点的键', async () => {
    const { page, end } = await open()
    for (const [line, route, from, isAuto, keys] of [['1 号线', '莘庄 → 富锦路', '莘庄', false, 10], ['6 号线', '港城路 → 东方体育中心', '港城路', true, 10], ['15 号线', '紫竹高新区 → 顾村公园', '紫竹高新区', true, 0], ['16 号线', '龙阳路 → 滴水湖', '龙阳路', true, 10], ['17 号线', '虹桥火车站 → 西岑', '徐盈路', true, 10], ['浦江线', '沈杜公路 → 汇臻路', '沈杜公路', true, 0]] as const) {
      await pick(page, { line, route, from })
      if (isAuto) await usual(page)
      else await click(page, '手动驾驶')
      await shoot(page, `${line}-0选线`)
      await begin(page)
      await frames(page, 30)
      const shown = await page.locator('.hud-desk .hud-key:visible').count()
      assert.ok(keys === 0 ? shown === 0 : shown > 5, `${line} 有 ${shown} 个键`)
      assert.equal(await page.locator('.metro-pilot:visible').count(), isAuto ? 1 : 0)
      if (isAuto) {
        const desk = await page.locator('.metro-pilot').boundingBox(), strip = await page.locator('.zoom-strip').boundingBox()
        assert.ok(desk && strip && desk.x >= strip.x + strip.width, '小台压住了缩放条')
      }
      await shoot(page, `${line}-1驾驶室`)
      await click(page, '看车外')
      await frames(page, 20)
      await page.mouse.move(720, 400)
      await page.mouse.down()
      await page.mouse.move(1200, 390, { steps: 6 })
      await page.mouse.up()
      await frames(page, 25)
      await shoot(page, `${line}-2车外`)
      await page.keyboard.press('Escape')
      await click(page, '选线')
      await frames(page, 3)
    }
    await end()
  })

  test('10 号线放着不管自己开过一站；点接手台面打开，手柄不跳；交还后接着自己开', async () => {
    const { page, end } = await open()
    await pick(page, { line: '10 号线' })
    assert.ok((await read(page, '.metro-way')).includes('GoA4'))
    await usual(page)
    await shoot(page, '10 号线-0选线')
    await begin(page)
    await frames(page, 5)
    await shoot(page, '10 号线-1驾驶室')
    assert.equal(await read(page, '.metro-limit-mode'), '系统守着限速')
    assert.ok((await read(page, '.metro-wayline')).includes('平时'))
    await until(page, ({ kmh }) => kmh > 40)
    await shoot(page, '10 号线-自动')
    const before = await look(page)
    await page.keyboard.press('KeyT')
    await frames(page, 12)
    const after = await look(page)
    assert.ok(Math.abs(after.handle - before.handle) <= 40 && await page.locator('.hud-desk .hud-key:visible').count() > 5)
    assert.ok((await read(page, '.metro-pilot')).includes('游戏设定'))
    assert.equal(await read(page, '.metro-limit-mode'), '你在开，超速会自动制动')
    await shoot(page, '10 号线-接手')
    await click(page, '交还系统')
    await until(page, ({ count }) => count.startsWith('第 3 '))
    assert.equal(await page.locator('.hud-desk .hud-key:visible').count(), 0)
    await end()
  })

  test('3 号线：关门、确认、发车，自己停准，再开门；推一下手柄就是接手', async () => {
    const { page, end } = await open({ width: 1280, height: 720 })
    await pick(page, { line: '3 号线' })
    assert.match(await read(page, '.metro-way'), /GoA2[\s\S]*GoA3/)
    await usual(page)
    await shoot(page, '3 号线-小屏选线')
    await begin(page)
    const press = async (name: string) => { await page.locator('.metro-pilot-main', { hasText: name }).waitFor({ timeout: 100 }).catch(() => undefined); for (let i = 0; i < 60 && !await page.locator('.metro-pilot-main:visible', { hasText: name }).count(); i++) await page.clock.fastForward(240); await page.locator('.metro-pilot-main', { hasText: name }).click({ timeout: 2000 }) }
    await press('关门')
    await press('确认')
    await press('发车')
    await frames(page, 120)
    await shoot(page, '3 号线-小屏自动')
    await until(page, ({ message }) => message.startsWith('停准了'))
    await page.keyboard.press('Enter')
    await until(page, ({ count, canClose }) => count.startsWith('第 2 ') && canClose)
    await page.keyboard.press('KeyR')
    await press('确认')
    await page.keyboard.press('KeyS')
    await frames(page, 2)
    assert.ok((await read(page, '.metro-pilot')).includes('你在开'))
    await end()
  })

  test('8 号线和 16 号线可以换车；依据页有等级和来源；手动开时没有自动运行的东西', async () => {
    const { page, end } = await open()
    await pick(page, { line: '8 号线' })
    await click(page, '6 节 C 型车')
    assert.ok((await read(page, '.metro-fleet')).includes('6 节 C 型车'))
    await begin(page)
    assert.ok((await read(page, '.metro-top')).includes('6 节 C 型车') && await page.locator('.metro-pilot:visible').count() === 0)
    await page.keyboard.press('Escape')
    await click(page, '选线')
    await pick(page, { line: '16 号线' })
    await click(page, '两列 3 节 A 型车连着开')
    await click(page, '开法和驾驶室依据')
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.ok(await dialog.getByRole('link').count() >= 3 && await dialog.getByText('推定', { exact: true }).count() > 0)
    await shoot(page, '16 号线-依据')
    await page.keyboard.press('Escape')
    await begin(page)
    await click(page, '看车外')
    await frames(page, 30)
    await shoot(page, '16 号线-重联车外')
    await end()
  })

  test('到终点写明谁开的：全程自动没有曲线和停准，中途接手的说清各开多久；都不改上次的曲线', async () => {
    const { page, end } = await open()
    const saved = () => page.evaluate(() => Object.keys(localStorage).filter((key) => /curve/i.test(key)).map((key) => localStorage.getItem(key)).join())
    const before = await saved()
    await pick(page, { line: '10 号线', route: '虹桥火车站 → 基隆路', to: '虹桥2号航站楼' })
    await usual(page)
    await begin(page)
    await until(page, ({ dialog }) => dialog !== null)
    const dialog = page.getByRole('dialog')
    assert.match(await dialog.locator('.metro-driven').textContent() ?? '', /全程是自动运行/)
    assert.equal(await dialog.locator('.journey').count(), 0)
    assert.equal(await dialog.locator('.result-total').count(), 0)
    assert.match(await dialog.textContent() ?? '', /系统开过的一趟没有手动驾驶成绩/)
    await shoot(page, '到站页-全程自动')
    await click(page, '这趟再开一次')
    await until(page, ({ kmh }) => kmh > 30)
    await page.keyboard.press('KeyT')
    await frames(page, 30)
    await page.keyboard.press('KeyT')
    await until(page, ({ dialog: open }) => open !== null)
    await dialog.locator('.journey').waitFor()
    assert.match(await dialog.locator('.metro-driven').textContent() ?? '', /你开了 [23] 秒/)
    assert.equal(await dialog.locator('.result-total').count(), 0, '中途接手的有曲线，没有分数')
    assert.match(await dialog.textContent() ?? '', /系统开过的一趟没有手动驾驶成绩/)
    await shoot(page, '到站页-中途接手')
    assert.equal(await saved(), before)
    await end()
  })

  test('1024×640 选线页：两组选法分得清，照平时开时手动的两种不能选并写明原因；「开这趟车」一直看得见', async () => {
    const { page, end } = await open({ width: 1024, height: 640 })
    const modes = page.locator('.metro-mode-picks button')
    const isInView = () => page.evaluate(() => {
      const node = document.querySelector('.metro-begin'), box = node?.getBoundingClientRect()
      return !!node && !!box && box.top >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth && node.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 3))
    })
    for (const line of ['1 号线', '8 号线', '10 号线', '16 号线', '17 号线', '浦江线']) {
      await pick(page, { line })
      await click(page, '手动驾驶')
      assert.ok(await isInView(), `${line} 手动`)
      assert.ok(await modes.nth(0).isEnabled() && await modes.nth(1).isEnabled())
      if (line === '1 号线') { await modes.nth(1).click(); await shoot(page, '小屏选线-1 号线-手动') }
      await usual(page)
      await frames(page, 2)
      assert.ok(await isInView(), `${line} 照平时`)
      assert.ok(await modes.nth(0).isDisabled() && await modes.nth(1).isDisabled())
      assert.match(await read(page, '.metro-mode-note'), /系统总是守限速/)
      await shoot(page, `小屏选线-${line}-照平时`)
    }
    await click(page, '手动驾驶')
    assert.equal(await modes.nth(1).getAttribute('aria-pressed'), 'true', '换回手动，原来选的还在')
    await end()
  })
})
