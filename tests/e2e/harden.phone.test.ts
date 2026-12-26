import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { text } from '../../src/ui/text.zh.ts'
import { enterAtlas } from './city.app.ts'
import { begin, enterMetro, pick } from './metro.app.ts'
import { beginTrip, enterRide, settle, useTouchSite } from './touch.app.ts'

// T18：手机横屏。暂停页一屏看完，不用上下滚；车外的小窗和按钮之间留得出缝。

const { visit, shoot } = useTouchSite(4205, 'harden-phone')
const PLACES = [['三站', '', beginTrip], ['全网', '?ride=3', enterRide]] as const

/** 出滚动条、出画面、太矮、压着别人的，都列出来 */
const faultsOf = (page: Page): Promise<string[]> => page.evaluate(`(() => {
  const dialog = document.querySelector('dialog[open]'), faults = [], seen = [...dialog.querySelectorAll('button, label, h1, p, legend')].filter((node) => node.getClientRects().length > 0 && node.textContent.trim() !== '')
  if (dialog.scrollHeight > dialog.clientHeight + 1 || dialog.scrollWidth > dialog.clientWidth + 1) faults.push('出滚动条 ' + dialog.scrollWidth + '×' + dialog.scrollHeight + ' / ' + dialog.clientWidth + '×' + dialog.clientHeight)
  const boxes = seen.map((node) => ({ node, name: node.textContent, box: node.getBoundingClientRect() }))
  for (const { node, name, box } of boxes) {
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) faults.push('出画面 ' + name)
    if (/^(BUTTON|LABEL)$/.test(node.tagName) && box.height < 43.5) faults.push('太矮 ' + name + ' ' + box.height)
    if (node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0) faults.push('字放不下 ' + name)
  }
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.node.contains(b.node) || b.node.contains(a.node)) return
    if (a.box.left < b.box.right - 0.5 && b.box.left < a.box.right - 0.5 && a.box.top < b.box.bottom - 0.5 && b.box.top < a.box.bottom - 0.5) faults.push('相叠 ' + a.name + ' / ' + b.name)
  }))
  return faults
})()`)

/** 字幕整块在驾驶窗里，不碰署名、按钮、滑杆、车速小窗和限速牌 */
const CAPTION_FAULTS = `(() => {
  const a = document.querySelector('.hud-caption').getBoundingClientRect(), box = document.querySelector('.hud-window').getBoundingClientRect()
  return [...(a.width === 0 ? ['没有字幕'] : []), ...(a.left < box.left || a.right > box.right || a.top < box.top || a.bottom > box.bottom ? ['出了驾驶窗'] : []),
    ...[...document.querySelectorAll('.zoom-credit, .zoom-strip, .zoom-card, .zoom-tool, .strip-key, .metro-limit, .metro-pilot, .touch-key, .touch-lever, .hud-key')].filter((node) => {
      const b = node.getBoundingClientRect()
      return b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    }).map((node) => '压着 ' + node.className)]
})()`

/** 两组里谁和谁隔得不到 gap 像素。自己不和自己比 */
const overlaps = (own: string, others: string, gap = 0): string => `[...document.querySelectorAll('${own}')].filter((node) => node.getClientRects().length > 0).flatMap((node) => {
  const a = node.getBoundingClientRect()
  return [...document.querySelectorAll('${others}')].filter((other) => {
    const b = other.getBoundingClientRect()
    return other !== node && b.width > 0 && Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom) < ${gap} - 0.01
  }).map((other) => (node.textContent || node.className) + ' / ' + (other.textContent || other.className))
})`
/** 漫游页看得见的按钮：够高、整块在屏幕里、字放得下，彼此不叠。能滚的两块另算 */
const ATLAS_FAULTS = `(() => {
  const seen = [...document.querySelectorAll('.atlas button')].filter((node) => node.getClientRects().length > 0 && !node.closest('.atlas-stops, .atlas-routes')), faults = []
  // 盖在下面、点不到的不算看得见
  const live = seen.filter((node) => { const box = node.getBoundingClientRect(), top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return !(document.querySelector('.is-lines') && node.closest('.atlas-window')) || node.contains(top) })
  live.forEach((a, i) => {
    const box = a.getBoundingClientRect()
    if (box.height < 43.5) faults.push('太矮 ' + a.textContent + ' ' + box.height)
    if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) faults.push('出屏幕 ' + a.textContent)
    if (a.scrollWidth > a.clientWidth + 1) faults.push('字放不下 ' + a.textContent)
    const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    if (!a.contains(at)) faults.push('点不到 ' + a.textContent + '，盖着 ' + (at && at.className))
    for (const b of live.slice(i + 1)) { const other = b.getBoundingClientRect(); if (box.left < other.right - 0.5 && other.left < box.right - 0.5 && box.top < other.bottom - 0.5 && other.top < box.bottom - 0.5) faults.push('相叠 ' + a.textContent + ' / ' + b.textContent) }
  })
  return faults
})()`
/** 署名整行在三维窗里，每个链接都点得到，没有东西压着 */
const CREDIT_FAULTS = `(() => {
  const credit = document.querySelector('.atlas-window .zoom-credit'), box = credit.getBoundingClientRect(), view = document.querySelector('.atlas-window').getBoundingClientRect(), faults = []
  if (box.width === 0 || box.left < view.left || box.right > view.right + 0.5 || box.top < view.top || box.bottom > view.bottom + 0.5) faults.push('署名出了三维窗')
  credit.style.pointerEvents = 'auto' // 平时字不接鼠标，会点到底下的画布，量不出谁压着谁
  for (let x = box.left + 2; x < box.right; x += 8) for (const y of [box.top + 3, box.bottom - 3]) { const top = document.elementFromPoint(x, y); if (!credit.contains(top)) faults.push('署名被盖住 ' + (top && top.className)) }
  credit.style.pointerEvents = ''
  return [...new Set(faults)]
})()`

/** 看车外时看得见的按钮，每颗量九个点：都要点得到自己，整颗在屏幕里 */
const OUTSIDE_FAULTS = `(() => {
  const seen = [...document.querySelectorAll('.hud button, .hud [role=slider]')].filter((node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible' && !node.closest('.zoom-credit')), faults = []
  for (const node of seen) {
    const box = node.getBoundingClientRect(), name = node.getAttribute('aria-label') || node.textContent
    if (box.left < 0 || box.top < 0 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) faults.push('出屏幕 ' + name)
    if (node.matches('button') && (box.height < 43.5 || box.width < 43.5)) faults.push('太小 ' + name + ' ' + box.width + '×' + box.height)
    // 圆钮的角上本来就不是它：往里收四分之一
    const round = getComputedStyle(node).borderRadius === '50%' ? 0.25 : 0.08
    for (const x of [round, 0.5, 1 - round]) for (const y of [round, 0.5, 1 - round]) {
      const top = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y)
      if (!node.contains(top)) faults.push('点不到 ' + name + '，盖着 ' + (top && (top.className || top.tagName)))
    }
    // 小窗不接手指，点得到不等于看得见，另外量框
    for (const other of document.querySelectorAll('.zoom-card, .metro-limit, .metro-pilot, .hud-caption, .duty-strip')) {
      const b = other.getBoundingClientRect()
      if (b.width > 0 && !other.contains(node) && box.left < b.right - 0.5 && b.left < box.right - 0.5 && box.top < b.bottom - 0.5 && b.top < box.bottom - 0.5) faults.push('被盖住 ' + name + '，上面是 ' + other.className)
    }
  }
  return [...new Set(faults)]
})()`
const PHONES = [{ width: 667, height: 375 }, { width: 740, height: 360 }, { width: 844, height: 390 }, { width: 932, height: 430 }] as const

describe('手机横屏', { concurrency: 1 }, () => {
  for (const [name, query, enter] of PLACES) for (const size of [{ width: 844, height: 390 }, { width: 740, height: 360 }]) test(`${name} ${size.width}×${size.height}：自己暂停和离开页面引起的暂停，都不用滚动，按钮够高、不相叠`, async () => {
    const { page, end } = await visit(query, { size })
    await enter(page)
    await page.keyboard.press('Escape')
    await settle(page)
    await shoot(page, `${name}-暂停-${size.width}`)
    assert.deepEqual(await faultsOf(page), [])
    await page.getByRole('button', { name: '继续', exact: true }).click()
    await settle(page)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await settle(page)
    await page.getByText(/刚才离开了页面/).waitFor()
    await shoot(page, `${name}-离开页面-${size.width}`)
    assert.deepEqual(await faultsOf(page), [])
    await end()
  })

  for (const [name, query, enter] of PLACES) for (const largeText of [false, true]) test(`${name} 740×360${largeText ? ' 大字' : ''} 拉到车外：车速小窗、远近滑杆和按钮之间至少隔 4 像素`, async () => {
    const { page, end } = await visit(query, { size: { width: 740, height: 360 }, settings: { largeText } })
    await enter(page)
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Minus'); await settle(page) }
    for (let i = 0; i < 400 && !await page.locator('.zoom-card:visible').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
    await settle(page)
    await shoot(page, `${name}-车外-740${largeText ? '-大字' : ''}`)
    const boxes = await page.locator('.zoom-strip, .zoom-card, .zoom-tool:visible').evaluateAll((nodes) => nodes.map((node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { name: node.className, left, top, right, bottom } }))
    assert.ok(boxes.length >= 3, `只看到 ${boxes.length} 样`)
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
      if (a.name.includes('zoom-tool') && b.name.includes('zoom-tool')) continue // 一排按钮自己有间距
      const gap = Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)
      assert.ok(gap >= 4, `${a.name} 和 ${b.name} 只隔 ${gap.toFixed(1)}`)
    }
    await end()
  })

  for (const [name, query, enter] of PLACES) for (const size of [{ width: 740, height: 360 }, { width: 844, height: 390 }]) for (const largeText of [false, true]) test(`${name} ${size.width}×${size.height}${largeText ? ' 大字' : ''} 看车外：字幕不盖署名，也不压别的`, async () => {
    const { page, end } = await visit(query, { size, settings: { largeText } })
    await enter(page)
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Minus'); await settle(page) }
    for (let i = 0; i < 400 && !await page.locator('.zoom-credit:visible').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
    await settle(page)
    const shown = await page.locator('.hud-caption').innerText()
    assert.ok(shown.length > 10, '发车前的字幕还在')
    await shoot(page, `${name}-字幕-${size.width}${largeText ? '-大字' : ''}`)
    const faults = await page.evaluate(CAPTION_FAULTS)
    // 报站最长的一类：要换的线多、途中有不停的站。照产品的句式放一句进去
    const long = text.calls.next('世纪大道', 'right', ['浦东南路', '东昌路'], ['2 号线', '4 号线', '9 号线'], false)
    await page.locator('.hud-caption').evaluate((node, words) => { node.textContent = words }, long)
    await shoot(page, `${name}-长字幕-${size.width}${largeText ? '-大字' : ''}`)
    assert.deepEqual([faults, await page.evaluate(CAPTION_FAULTS)], [[], []], `${shown} / ${long}`)
    await end()
  })

  for (const size of [...PHONES, { width: 1024, height: 640 }, { width: 1024, height: 768 }, { width: 1180, height: 820 }, { width: 1194, height: 834 }]) test(`选线页 ${size.width}×${size.height}：站名列表够高，普通和大字号、16 号线大站车都看得到几站`, async () => {
    const least = size.height < 500 ? 88 : 200, faults: string[] = [] // 手机两行，平板和小窗口四五行
    for (const largeText of [false, true]) {
      const { page, end } = await visit('', { size, settings: { largeText } }), mark = `${size.width}${largeText ? '-大字' : ''}`
      await enterMetro(page)
      for (const name of ['1 号线', '16 号线'] as const) {
        await pick(page, name === '16 号线' ? { line: name, route: '滴水湖 → 龙阳路' } : { line: name })
        if (name === '16 号线') await page.getByRole('button', { name: '大站车' }).click()
        await settle(page)
        await shoot(page, `选线-${name}-${mark}`)
        const high = await page.locator('.metro-stations .atlas-stops').evaluate((node) => node.clientHeight)
        if (high < least) faults.push(`${name} ${mark} 只有 ${high}`)
      }
      await end()
    }
    assert.deepEqual(faults, [])
  })

  test('选线页 820×1180 竖着的平板：触屏提示横过来，转过去就能选；用鼠标时竖着也能选，列表够高', async () => {
    const high = (page: Page): Promise<number> => page.locator('.metro-stations .atlas-stops').evaluate((node) => node.clientHeight), faults: string[] = []
    for (const largeText of [false, true]) for (const touch of [true, false]) {
      const { page, end } = await visit('', { size: { width: 820, height: 1180 }, touch, settings: { largeText } }), mark = `${touch ? '触屏' : '鼠标'}${largeText ? '-大字' : ''}`
      await enterMetro(page)
      await settle(page)
      await shoot(page, `选线-竖屏-820-${mark}`)
      assert.equal(await page.getByRole('heading', { name: '请横过来' }).count(), touch ? 1 : 0, mark)
      if (touch) await page.setViewportSize({ width: 1180, height: 820 })
      await settle(page)
      assert.equal(await page.locator('dialog[open]').count(), 0, `${mark}：转过来以后还盖着`)
      await pick(page, { line: '16 号线', route: '滴水湖 → 龙阳路' })
      await page.getByRole('button', { name: '大站车' }).click()
      await settle(page)
      if (await high(page) < 200) faults.push(`${mark} 只有 ${await high(page)}`)
      await end()
    }
    assert.deepEqual(faults, [])
  })

  for (const size of PHONES) test(`看车外 ${size.width}×${size.height}：三站、全网、系统在开，普通和大字号，每颗按钮都不被盖住、点得到`, async () => {
    const faults: unknown[] = [] // 都拍完再一起判
    for (const largeText of [false, true]) for (const place of ['三站', '全网', '系统在开'] as const) {
      const { page, end } = await visit(place === '全网' ? '?ride=3' : '', { size, settings: { largeText } })
      if (place === '三站') await beginTrip(page)
      else if (place === '全网') await enterRide(page)
      else {
        await enterMetro(page)
        await pick(page, { line: '3 号线' })
        await settle(page)
        await page.locator('.metro-way').getByRole('button', { name: '照平时的方式开' }).tap()
        await begin(page)
        await settle(page)
      }
      for (let i = 0; i < 4; i++) { await page.keyboard.press('Minus'); await settle(page) }
      for (let i = 0; i < 400 && !await page.locator('.zoom-credit:visible').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
      await settle(page)
      const name = `${place}-${size.width}${largeText ? '-大字' : ''}`, now = await page.evaluate<string[]>(OUTSIDE_FAULTS)
      // 开起来字最长的时候
      for (const [selector, words] of [['.zoom-place', text.zoom.next('衡山路', text.zoom.about(1290))], ['.zoom-speed', '80 km/h']] as const) await page.locator(selector).evaluateAll((nodes, own) => { for (const node of nodes) node.textContent = own }, words)
      await shoot(page, `车外按钮-${name}`)
      const longest = await page.evaluate<string[]>(OUTSIDE_FAULTS)
      if (now.length + longest.length > 0) faults.push([name, [...new Set([...now, ...longest])]])
      // 真点一下：回得去
      await page.getByRole('button', { name: /^回驾驶室/ }).first().tap()
      for (let i = 0; i < 200 && await page.locator('.hud-desk.is-outside').count(); i++) { await page.waitForTimeout(10); await page.clock.fastForward(50) }
      if (await page.locator('.hud-desk.is-outside').count()) faults.push([name, '点了「回驾驶室」没有回去'])
      await end()
    }
    assert.deepEqual(faults, [])
  })

  test('三站 740×360 大字 拉到车外：开起来字最长的时候，车速小窗也不压按钮和字幕', async () => {
    const { page, end } = await visit('', { size: { width: 740, height: 360 }, settings: { largeText: true } })
    await beginTrip(page)
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Minus'); await settle(page) }
    for (let i = 0; i < 400 && !await page.locator('.zoom-card:visible').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
    await settle(page)
    for (const [selector, words] of [['.zoom-place', text.zoom.next('衡山路', text.zoom.about(1290))], ['.zoom-speed', '80 km/h'], ['.hud-caption', text.calls.next('世纪大道', 'right', ['浦东南路', '东昌路'], ['2 号线', '4 号线', '9 号线'], false)]] as const) await page.locator(selector).evaluate((node, value) => { node.textContent = value }, words)
    await shoot(page, '三站-车外-740-大字-最长')
    assert.deepEqual([await page.evaluate(CAPTION_FAULTS), await page.evaluate(overlaps('.zoom-card', '.zoom-tool, .zoom-strip, .strip-key', 4))], [[], []])
    await end()
  })

  for (const size of [{ width: 740, height: 360 }, { width: 844, height: 390 }]) test(`照平时的方式开 ${size.width}×${size.height} 看车外：小台在的时候，字幕也不盖署名、不压别的`, async () => {
    const { page, end } = await visit('', { size })
    await enterMetro(page)
    await pick(page, { line: '3 号线' })
    await settle(page)
    await page.locator('.metro-way').getByRole('button', { name: '照平时的方式开' }).tap()
    await begin(page)
    await settle(page)
    for (let i = 0; i < 4; i++) { await page.keyboard.press('Minus'); await settle(page) }
    for (let i = 0; i < 400 && !await page.locator('.zoom-credit:visible').count(); i++) { await page.waitForTimeout(20); await page.clock.fastForward(50) }
    await settle(page)
    assert.equal(await page.locator('.metro-pilot:visible').count(), 1)
    await page.locator('.hud-caption').evaluate((node, words) => { node.textContent = words }, text.calls.next('世纪大道', 'right', ['浦东南路', '东昌路'], ['2 号线', '4 号线', '9 号线'], false))
    await shoot(page, `小台-长字幕-${size.width}`)
    assert.deepEqual(await page.evaluate(CAPTION_FAULTS), [])
    await end()
  })

  for (const size of [{ width: 740, height: 360 }, { width: 844, height: 390 }]) for (const largeText of [false, true]) test(`全网漫游 ${size.width}×${size.height}${largeText ? ' 大字' : ''}：三维窗占屏高六成以上，按钮不相叠，署名一直看得见；选线和更多都打得开`, async () => {
    const { page, finger, end } = await visit('', { size, settings: { largeText } }), mark = largeText ? '-大字' : ''
    await enterAtlas(page)
    const faults: unknown[] = [] // 各个状态都拍完再一起判，图才齐
    const check = async (name: string): Promise<void> => {
      await settle(page)
      await shoot(page, `漫游-${name}-${size.width}${mark}`)
      const high = (await page.locator('.atlas-window').boundingBox() ?? assert.fail('没有三维窗')).height
      const found = [...(high >= size.height * 0.6 ? [] : [`三维窗只有 ${high}`]), ...await page.evaluate<string[]>(ATLAS_FAULTS), ...await page.evaluate<string[]>(CREDIT_FAULTS)]
      if (found.length > 0) faults.push([name, found])
    }
    await check('收起')
    // 平时就点得到的：出去、前后站、播放、地标名
    for (const name of ['回开始页', '上一站', '播放', '下一站', '隐藏地标名']) assert.equal(await page.getByRole('button', { name, exact: true }).isVisible(), true, name)
    assert.equal(await page.locator('.atlas-metro').isVisible(), true, '开这条线')

    await finger.tap('.atlas-open-lines')
    await check('选线')
    await page.getByRole('button', { name: /^10 号线/ }).tap() // 分支最多、站最多的一类
    await check('选线-10')
    const [stops, routes] = [await page.locator('.atlas-stops').boundingBox(), await page.locator('.atlas-routes').boundingBox()]
    assert.ok(stops && stops.height >= 88 && routes && routes.height >= 44, `车站 ${stops?.height}，方向 ${routes?.height}`)
    await page.locator('.atlas-stop', { hasText: '江湾体育场' }).tap()
    await settle(page)
    assert.match(await page.locator('.atlas-place').innerText(), /江湾体育场/)
    assert.equal(await page.locator('.atlas-stops').isVisible(), false, '选好站就收起')

    await page.locator('.atlas-stop', { hasText: '陕西南路' }).evaluate((node: HTMLElement) => node.click()) // 换乘多的一站
    await finger.tap('.atlas-open-more')
    await check('更多')
    assert.ok(await page.locator('.atlas-transfers button:visible').count() >= 2)
    const rate = page.locator('.atlas-rate').last()
    await rate.tap()
    await settle(page)
    assert.equal(await rate.getAttribute('aria-pressed'), 'true')
    await finger.tap('.atlas-open-lines')
    await settle(page)
    assert.deepEqual([await page.locator('.atlas-stops').isVisible(), await rate.isVisible()], [true, false], '一次只开一块')
    assert.deepEqual(faults, [])
    await end()
  })

  test('全网漫游 1180×820：还是原来的排法，左边一直开着', async () => {
    const { page, end } = await visit('', { size: { width: 1180, height: 820 } })
    await enterAtlas(page)
    await settle(page)
    await shoot(page, '漫游-1180')
    for (const [selector, isVisible] of [['.atlas-open-lines', false], ['.atlas-open-more', false], ['.atlas-metro', true], ['.atlas-exit', true], ['.atlas-rates', true]] as const) assert.equal(await page.locator(selector).isVisible(), isVisible, selector)
    await end()
  })
})
