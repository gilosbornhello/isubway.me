import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { look as lookCab, pilot as pilotCab } from './loop.pilot.ts'
import { frames, look, pilot } from './metro.app.ts'
import { arriveInCab, click, home, useSite } from './metro-rides.app.ts'

// T16：生产构建上按 M 挑错、看列表、导出、删除；全网开到终点有曲线，再开一趟能对照。

const { visit, shoot } = useSite(4187, 'itrain/evidence/T16')
const dialog = (page: Page) => page.getByRole('dialog').last()
const HTML = '<img src=x onerror="document.title=1"> 这里应该是上坡 WPS'

/** 弹框的脚本真的要读 */
const opened = (page: Page) => page.getByRole('heading', { name: '挑错', exact: true }).waitFor()

describe('挑错和到站页', { concurrency: 2 }, () => {
  test('全网：按 M 暂停弹框，打字不动车；存下后能在首页看、导出、删除；HTML 只当文字', async () => {
    const { page, end } = await visit('?ride=3', { size: { width: 1024, height: 640 } })
    await arriveInCab(page)
    await page.keyboard.press('KeyR')
    await frames(page, 60)
    await page.keyboard.down('KeyW')
    await frames(page, 80)
    await page.keyboard.up('KeyW')
    const moving = await look(page)
    assert.ok(moving.kmh > 5, JSON.stringify(moving))
    await page.keyboard.press('KeyM')
    await opened(page)
    const words = await dialog(page).innerText()
    for (const wanted of [/3 号线/, /行车 \d+:\d\d/, /离赤峰路/, /\d+ km\/h/, /里程 \d+ m/, /坡度 · 未知/, /限速 80 km\/h · 推定/, /不会上传/]) assert.match(words, wanted)
    assert.match(words, /这里的限速是推定的，还没有查到资料/)
    await dialog(page).getByRole('radio', { name: '弯道' }).check()
    assert.match(await dialog(page).innerText(), /这里的弯道是推定的，还没有查到资料/)
    await page.getByRole('textbox').fill('')
    await page.getByRole('textbox').pressSequentially(HTML)
    await frames(page, 10)
    assert.equal(await page.getByRole('textbox').inputValue(), HTML)
    await shoot(page, '挑错-1024')
    const box = await dialog(page).boundingBox()
    assert.ok(box && box.y >= 0 && box.y + box.height <= 640 && box.x >= 0 && box.x + box.width <= 1024)
    assert.equal(await dialog(page).evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true, '1024×640 不用滚')
    await click(page, '记下来')
    await page.getByRole('heading', { name: '已暂停' }).waitFor()
    await click(page, '继续')
    await frames(page, 1)
    const after = await look(page)
    assert.ok(Math.abs(after.kmh - moving.kmh) <= 3 && after.handle === moving.handle, `${JSON.stringify(moving)} ${JSON.stringify(after)}`)

    await page.getByRole('button', { name: /^挑错/ }).click() // 旗子
    await opened(page)
    await click(page, '不记了')
    await click(page, '返回首页')
    await home(page).waitFor()
    await click(page, '挑错记录 1 条')
    await page.getByRole('heading', { name: '挑错记录' }).waitFor()
    assert.equal(await page.locator('.report-said').innerText(), HTML)
    assert.equal(await page.locator('.report-said *').count(), 0)
    await page.waitForFunction(() => { const canvas = document.querySelector<HTMLCanvasElement>('canvas.report-shot'), pixels = canvas?.width === 480 ? canvas.getContext('2d')?.getImageData(0, 0, 480, 60).data : null; return pixels ? new Set(pixels).size > 8 : false })
    await shoot(page, '挑错记录-1024')
    const waiting = page.waitForEvent('download')
    await click(page, '导出 JSON')
    const text = readFileSync(await (await waiting).path(), 'utf8'), { reports } = JSON.parse(text) as { reports: Record<string, unknown>[] }
    assert.deepEqual([reports.length, reports[0]?.note, reports[0]?.category, reports[0]?.lineId], [1, HTML, 'curve', 'shanghai-3'])
    assert.deepEqual(Object.keys(reports[0] ?? {}).sort(), ['category', 'city', 'clockS', 'evidence', 'lineHash', 'lineId', 'madeAt', 'note', 'place', 'screenshot', 'speedMs', 'x'])
    await click(page, '删除')
    assert.equal(await page.locator('.report-list li').count(), 1, '要按两次')
    await click(page, '再按一次就删掉')
    assert.equal(await page.locator('.report-list li').count(), 0)
    await click(page, '关闭')
    await home(page).waitFor()
    assert.equal(await page.getByRole('button', { name: /^挑错记录/ }).count(), 0)
    await end()
  })

  test('全网开到终点有停站表和曲线，再开一趟能与上一趟对照；刷新后还在', async () => {
    const { page, end } = await visit('?ride=10')
    await arriveInCab(page)
    assert.equal((await pilot(page, () => false)).dialog, '港城路到了')
    await page.locator('.journey .chart').waitFor()
    const first = await page.locator('.journey').innerText()
    assert.match(first, /停了 2 \/ 2 站/)
    assert.match(first, /允许速度（推定）/)
    assert.match(await page.locator('path.chart-limit').getAttribute('d') ?? '', /^M/)
    assert.match(first, /还没有上一趟的曲线/)
    assert.doesNotMatch(first, /\d 分/)
    await shoot(page, '全网-第一趟')
    await click(page, '这趟再开一次')
    await frames(page, 3)
    await pilot(page, () => false, { cruiseKmh: 50 })
    await page.locator('path.chart-before').waitFor({ state: 'attached' })
    assert.match(await page.locator('path.chart-before').getAttribute('d') ?? '', /^M/)
    await shoot(page, '全网-第二趟')
    await page.reload()
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('itrain:v1:curves') ?? '[]').length as number), 1)
    await end()
  })

  test('三站：M 弹框写明坡度是推定的；存满时不动旧的，可以不带截图存；全程两趟曲线叠放', async () => {
    const { page, end } = await visit()
    await home(page).waitFor()
    await page.getByRole('radio', { name: '体验' }).check()
    await click(page, '开始驾驶')
    await page.locator('.hud canvas').waitFor()
    await page.waitForTimeout(100)
    await frames(page, 5)
    await page.keyboard.press('KeyM')
    await opened(page)
    await dialog(page).getByRole('radio', { name: '坡度' }).check()
    assert.match(await dialog(page).innerText(), /这里的坡度是推定的，还没有查到资料/)
    // 只留几百字的空位：带截图放不下，不带就放得下
    await page.evaluate(`(() => { let size = 1 << 20; while (size >= 1) { try { localStorage.setItem('fill' + Math.random(), 'x'.repeat(size)) } catch { size /= 2 } } for (const key of Object.keys(localStorage)) if (key.startsWith('fill') && localStorage[key].length === 2048) { localStorage.removeItem(key); break } })()`)
    await click(page, '记下来')
    await dialog(page).getByText('本机存储已满，这一条还没存下').waitFor()
    await shoot(page, '挑错-存满')
    await click(page, '不带截图再存')
    await page.getByRole('heading', { name: '已暂停' }).waitFor()
    assert.deepEqual(await page.evaluate(() => (JSON.parse(localStorage.getItem('itrain:v1:reports') ?? '[]') as { screenshot: unknown }[]).map(({ screenshot }) => screenshot)), [null])
    await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('fill')) localStorage.removeItem(key) })
    await click(page, '继续')
    await frames(page, 1)
    assert.equal((await lookCab(page)).dialog, null)
    for (const [i, compared] of [/还没有上一趟的曲线/, null].entries()) {
      assert.equal((await pilotCab(page, () => false)).dialog, '徐家汇 → 常熟路')
      const remark = page.locator('.result .chart-remark')
      if (compared) assert.match(await remark.innerText(), compared)
      else { assert.equal(await remark.count(), 0); assert.match(await page.locator('path.chart-before').getAttribute('d') ?? '', /^M/) }
      await shoot(page, `三站-第${i + 1}趟`)
      if (i === 0) { await click(page, '从头再开'); await frames(page, 2) }
    }
    await end()
  })
})
