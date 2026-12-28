import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { lineRides } from '../../src/line/metro-rides.ts'
import { checkLayout } from './drive.layout.ts'
import { frames, look } from './metro.app.ts'
import { arriveInCab, click, home, ride, useSite, zoomOf } from './metro-rides.app.ts'

const RIDES = lineRides()

// 首页：全网在第一眼，21 条线一处看全、点一个就开，三站挑战照旧。生产构建、真 Chrome、真鼠标和键盘。

const { visit, shoot } = useSite(4188, 'home')
const keyOf = (page: Page, id: string) => page.locator('.home-keys').getByRole('button', { name: new RegExp(`^${ride(id).name}，`) })
const SIZES = [{ width: 1440, height: 900 }, { width: 1024, height: 640 }, { width: 390, height: 844 }, { width: 844, height: 390 }] as const

describe('首页', { concurrency: 3 }, () => {
  test('1440×900 和 1024×640：全网驾驶、上海全网、21 条线、三站挑战都在一屏里，不相叠', async () => {
    const { page, asked, end } = await visit()
    await page.getByRole('heading', { name: '上海轨道交通' }).waitFor()
    await checkLayout(page, 'home', '.start')
    for (const size of SIZES.slice(0, 2)) {
      await page.setViewportSize(size)
      await shoot(page, `首页-${size.width}x${size.height}`)
      const [hero, main, begin] = await Promise.all(['.home-hero', '.start-metro', '.start-begin'].map((name) => page.locator(name).boundingBox()))
      assert.ok(hero && main && begin && hero.y === 0 && main.y + main.height < hero.height, '主操作在横幅里')
      assert.ok(main.width * main.height > begin.width * begin.height, '全网驾驶比三站挑战醒目')
    }
    // 只有图和字，没有三维画面，全网资料也还没有读
    assert.equal(await page.locator('canvas').count(), 0)
    assert.deepEqual(asked.filter((url) => /\/(network|city|corridor|metro)-/.test(url)), [])
    assert.equal(asked.filter((url) => /\/skyline-.*\.svg$/.test(url)).length, 1)
    await end()
  })

  test('四种尺寸：字不小于 13 px，不裁字，不横滚；线路键够大；手机能上下滚到底', async () => {
    const { page, end } = await visit()
    for (const size of SIZES) {
      await page.setViewportSize(size)
      const faults = await page.locator('.start').evaluate((root) => {
        const out = root.scrollWidth > root.clientWidth ? ['横滚'] : []
        for (const node of root.querySelectorAll('button, p, h1, h2, span, strong, label, legend, text')) {
          const { width, height } = node.getBoundingClientRect(), words = node.textContent?.trim()
          if (!words || width === 0) continue
          const scale = node instanceof SVGTextElement ? node.getScreenCTM()?.a ?? 1 : 1
          if (Number.parseFloat(getComputedStyle(node).fontSize) * scale < 12.9) out.push(`字太小：${words}`)
          if (node instanceof HTMLElement && (node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0)) out.push(`裁字：${words}`)
          if (node.tagName === 'BUTTON' && (height < 44 || width < 44)) out.push(`太小：${words}`)
        }
        return out
      })
      assert.deepEqual(faults, [], `${size.width}×${size.height}`)
      await page.locator('.start-safety').scrollIntoViewIfNeeded()
      assert.ok(await page.locator('.start-safety').isVisible())
      await page.locator('.start').evaluate((node) => { node.scrollTop = 0 })
      if (size.width < 1000) await shoot(page, `首页-手机-${size.width}x${size.height}`)
    }
    await end()
  })

  test('21 个线路键次序、站名、说明和资料一致；鼠标移上去、键盘走到都先看得到从哪开到哪', async () => {
    const { page, end } = await visit()
    const keys = page.locator('.home-keys button')
    assert.deepEqual(await keys.locator('strong').allTextContents(), [...Array.from({ length: 18 }, (_, i) => String(i + 1)), '浦江', '磁浮', '机场'])
    assert.deepEqual(await page.locator('.home-grid button strong').allTextContents().then((all) => all.slice(21)), ['5 过江段'], '过江段不是一条线，排在最后')
    const labels = await keys.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? ''))
    RIDES.forEach(({ name, stations, title }, i) => assert.ok([name, ...stations, title].every((words) => labels[i]?.includes(words)), labels[i]))
    const preview = page.locator('.home-preview')
    assert.match(await preview.innerText(), /点一个就直接开/)
    await keyOf(page, '16').hover()
    assert.match(await preview.innerText(), /16 号线[^]*罗山路 → 新场[^]*连过三站不停[^]*14\.8 km/)
    await shoot(page, '首页-预览16')
    await keyOf(page, '3').focus()
    assert.match(await preview.innerText(), /3 号线[^]*虹口足球场 → 赤峰路 → 大柏树/)
    await page.keyboard.press('Tab')
    assert.match(await preview.innerText(), /4 号线[^]*上海火车站 → 宝山路/)
    await end()
  })

  test('点 3 号线直接开，返回首页再点浦江线；键盘回车也能开', async () => {
    const { page, origin, end } = await visit()
    await keyOf(page, '3').click()
    await arriveInCab(page)
    assert.deepEqual([(await look(page)).station, await zoomOf(page), await page.locator('.metro-keys').isVisible()], ['虹口足球场', 0, true])
    assert.equal(page.url(), `${origin}/`, '从首页点的不改地址')
    await page.keyboard.press('Escape')
    await click(page, '返回首页')
    await home(page).waitFor()
    await keyOf(page, 'pujiang').focus()
    await page.keyboard.press('Enter')
    await arriveInCab(page)
    assert.deepEqual([(await look(page)).station, await page.locator('.metro-chip').textContent()], ['沈杜公路', '浦江线'])
    await end()
  })

  test('手机上用手指点一条线就开，横幅里的全网驾驶进选线页', async () => {
    const { page, end } = await visit('', { size: SIZES[2], touch: true })
    await page.locator('.start-metro').tap()
    await arriveInCab(page)
    assert.equal(await page.getByRole('button', { name: '开这趟车' }).count(), 1)
    await page.reload()
    await home(page).waitFor()
    await keyOf(page, '11').tap()
    await arriveInCab(page)
    assert.equal((await look(page)).station, '康新公路')
    await end()
  })

  test('三站挑战照旧：标明计分，默认正式司机，焦点在开始驾驶上，页面停在最上面；难度之后就是开始', async () => {
    const { page, end } = await visit('', { size: SIZES[1] })
    const begin = page.getByRole('button', { name: '开始驾驶' })
    assert.ok(await begin.evaluate((node) => node === document.activeElement))
    assert.equal(await page.locator('.start').evaluate((node) => node.scrollTop), 0)
    assert.match(await page.locator('.start-trial').innerText(), /计分[^]*徐家汇 → 常熟路[^]*还没有开过/)
    assert.deepEqual(await page.locator('svg .route-name').allTextContents(), ['徐家汇', '衡山路', '常熟路'])
    assert.deepEqual(await page.locator('svg .route-distance').allTextContents(), ['1473 m', '1156 m'])
    assert.ok(await page.getByRole('radio', { name: /正式司机/ }).isChecked())
    await page.getByRole('radio', { name: /体验/ }).check()
    await page.getByRole('radio', { name: /体验/ }).focus()
    await page.keyboard.press('Tab')
    assert.ok(await begin.evaluate((node) => node === document.activeElement))
    await page.keyboard.press('Enter')
    await page.locator('.hud').waitFor()
    await frames(page, 3)
    assert.equal(await page.locator('.metro').count(), 0)
    await end()
  })

  test('横幅是本地矢量图：没有外链、嵌图、文字和脚本', () => {
    const drawing = readFileSync(new URL('../../src/styles/skyline.svg', import.meta.url), 'utf8')
    assert.doesNotMatch(drawing.replace('http://www.w3.org/2000/svg', ''), /https?:|data:|<image|<text|<script|<style|<foreignObject|@import/i)
    for (const [, target = ''] of drawing.matchAll(/(?:href="|url\()([^")]+)/g)) assert.match(target, /^#/)
  })
})
