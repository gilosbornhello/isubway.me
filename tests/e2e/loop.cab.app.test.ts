import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { look, waitFor } from './loop.pilot.ts'

// T07 衔接：生产构建、默认入口，驾驶页用的就是三维驾驶台，按钮和键盘都接着同一套输入。

const ORIGIN = 'http://127.0.0.1:4183'
let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

test('点「开始驾驶」就是三维驾驶台：没有平面仪表板，一块画布，台面按钮真的管用，看左侧时收走', async () => {
  assert.ok(browser)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto(ORIGIN)
  await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
  await waitFor(page, ({ message }) => message !== '', '第一句提示')
  assert.deepEqual([await page.locator('.hud-panel').count(), await page.locator('.hud-desk').count(), await page.locator('canvas').count()], [0, 1, 1])
  // 按钮要落在台面上，不是堆在左上角
  const view = await page.locator('.hud-window').boundingBox() ?? assert.fail()
  for (const name of [/^关门/, /^牵引/, /^紧急制动/]) {
    const box = await page.getByRole('button', { name }).boundingBox() ?? assert.fail(String(name))
    assert.ok(box.y > view.y + view.height * 0.6 && box.y + box.height <= view.y + view.height && box.height >= 44, JSON.stringify(box))
  }
  await page.keyboard.press('KeyC')
  await page.getByRole('button', { name: /^看前方/ }).waitFor()
  assert.equal(await page.getByRole('button', { name: /^牵引/ }).count(), 0, '看左侧时还留着台面按钮')
  await page.getByRole('button', { name: /^关门/ }).click()
  await page.keyboard.press('KeyC')
  await waitFor(page, ({ lamps }) => lamps.includes('门关好'), '门关好')
  await page.getByRole('button', { name: /^牵引/ }).click()
  await waitFor(page, ({ handle }) => handle === 5, '台面上的牵引推一格')
  await page.keyboard.press('KeyW')
  await waitFor(page, ({ handle }) => handle === 10, '键盘接着推')
  await page.getByRole('button', { name: /^回零/ }).click()
  await waitFor(page, ({ handle }) => handle === 0, '回零')
  assert.equal((await look(page)).dialog, null)
  assert.deepEqual(problems, [])
})
