import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { text } from '../../src/ui/text.zh.ts'
import { drivable, network } from '../unit/metro-limits.shared.ts'
import { begin, frames, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'
import { turnRound, watchTrip } from './metro-shift.app.ts'

// 上海玩法：19 条线都有专项练习；自动开的线，班里往回那趟自己开并写明是练习；自己开时出站说这一段什么样，停稳说怎么停的。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4237, 'itrain/evidence/G4/shots')
const PHONE = { width: 844, height: 390 }, DESK = { width: 1440, height: 900 }
/** 开到终点，把说过的话一句一句记下来 */
async function hear(page: Page): Promise<string[]> {
  const said: string[] = []
  const { dialog } = await pilot(page, ({ message }) => { if (message && message !== said.at(-1)) said.push(message); return false })
  assert.match(dialog ?? '', /到了/)
  return said
}

describe('上海玩法', () => {
  test('专项练习：19 条地铁轻轨、磁浮和市域机场线一个选单，写清哪一段多长；小屏放得下；挑平时没有的 16 号线就开 16 号线', { timeout: 120_000 }, async () => {
    const { page, end } = await visit()
    await click(page, /^练习和值守/)
    const where = page.getByLabel('在哪条线')
    await where.waitFor()
    const names = await where.locator('option').allInnerTexts()
    assert.equal(names.length, 21)
    for (const name of names) assert.match(name, /^.+线：.+ → .+，[\d.]+ 公里$/)
    for (const size of [PHONE, DESK]) {
      await page.setViewportSize(size)
      await frames(page, 3)
      const box = await where.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= size.width && box.height >= 44, JSON.stringify(box))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await shoot(page, `play-a-练习-${size.width}`)
    }
    await where.selectOption('16')
    assert.match(await page.getByRole('button', { name: /^最省电/ }).innerText(), /约 4–5 分钟/)
    await click(page, /^最省电/)
    await arriveInCab(page)
    // 画面先出来，站名晚几帧才写上；钟是停着的，边等边走。最多等 5 秒
    const next = page.locator('.metro-next')
    for (const until = Date.now() + 5000; Date.now() < until && !await next.innerText();) await frames(page, 1)
    await frames(page, 10)
    assert.match(await page.locator('.metro-next').textContent() ?? '', /周浦东/)
    await end()
  })

  test('10 号线：资料页写真线路上什么时候手动开；班里第一趟系统开，往回那趟写明是练习', { timeout: 300_000 }, async () => {
    const { page, end } = await visit()
    await click(page, /^练习和值守/)
    await click(page, '上一个班')
    await arriveInCab(page)
    await pick(page, { line: '10 号线', route: '虹桥火车站 → 基隆路', from: '虹桥火车站', to: '虹桥2号航站楼' })
    await click(page, '手动驾驶')
    assert.match(await page.locator('.metro-way-note').innerText(), /平时这条线由系统开，这一趟是练习，换你手动开/)
    const brake = page.locator('.metro-brake input')
    assert.ok(await brake.isChecked(), '上海手动开，刹车提示默认开着')
    await brake.uncheck()
    await click(page, '照平时的方式开')
    assert.equal(await brake.count(), 0, '系统开的不用提示')
    await click(page, '手动驾驶')
    assert.equal(await brake.isChecked(), false, '关了就一直关着')
    await brake.check()
    await click(page, '开法和驾驶室依据')
    const real = page.getByRole('dialog').locator('li', { hasText: '真线路上' })
    await real.waitFor()
    assert.match(await real.innerText(), /设备故障[^]*公开二手[^]*2019 年的报道[^]*来源 \d/)
    await real.scrollIntoViewIfNeeded()
    await shoot(page, 'play-d-依据')
    await page.keyboard.press('Escape')
    await click(page, '照平时的方式开')
    await page.setViewportSize(PHONE)
    await frames(page, 3)
    await shoot(page, 'play-b-选线')
    await page.setViewportSize(DESK)
    await click(page, '开始上班')
    await page.waitForTimeout(60)
    await frames(page, 25)
    assert.match((await watchTrip(page)).title, /虹桥2号航站楼到了/)
    await frames(page, 4)
    await click(page, '折返，往回开')
    await turnRound(page)
    await frames(page, 25)
    assert.match(await page.locator('.metro-stage .hud-message').innerText(), /平时这条线由系统开，这一趟是练习，换你手动开/)
    await page.setViewportSize(PHONE)
    await frames(page, 3)
    await shoot(page, 'play-c-往回自己开')
    assert.match((await pilot(page, () => false)).dialog ?? '', /虹桥火车站到了/)
    await end()
  })

  test('1 号线整班八趟全由自己开，照屏幕提示操作：没到点不亮关门、写着还剩几秒，每站都准点，没有一趟早发；手机横屏的按钮同一套', { timeout: 1_500_000 }, async () => {
    const { page, end } = await visit()
    await click(page, /^练习和值守/)
    await click(page, '上一个班')
    await arriveInCab(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '常熟路' })
    await click(page, '手动驾驶')
    const brake = page.locator('.metro-brake input')
    assert.ok(await brake.isChecked(), '刹车提示默认开着')
    await page.setViewportSize(PHONE)
    await frames(page, 3)
    await page.getByLabel('这个班多长').selectOption('4')
    const cut = await page.getByLabel('这个班多长').evaluate((node) => { const pen = document.createElement('canvas').getContext('2d'), style = getComputedStyle(node); if (!pen || !(node instanceof HTMLSelectElement)) return -1; pen.font = style.font; return node.clientWidth - pen.measureText(node.selectedOptions[0]?.text ?? '').width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) })
    assert.ok(cut >= 0, `选班那一栏少 ${-cut} 像素`)
    await shoot(page, 'play-e-选班-844')
    await click(page, '开始上班')
    await page.waitForTimeout(60)
    await frames(page, 25)
    for (let at = 1; at <= 8; at++) {
      await page.setViewportSize(at === 1 ? PHONE : DESK)
      await frames(page, 2)
      let waits = 0
      const { dialog } = await pilot(page, ({ message, canClose }) => { if (/还有 \d+ 秒发车/.test(message)) { waits++; assert.ok(!canClose, message) } return false }, { heeds: true })
      assert.match(dialog ?? '', /到了/)
      assert.ok(waits > 0, `第 ${at} 趟没说还剩几秒`)
      await frames(page, 4)
      const rows = (await page.locator('.shift-end tbody tr').allInnerTexts()).map((row) => row.replace(/\s+/g, ' '))
      console.log(`读数 第 ${at} 趟：${rows.at(-1) ?? ''}`)
      const [, on, called] = /(\d+)\/(\d+) 站/.exec(rows.at(-1) ?? '') ?? []
      assert.ok(called !== undefined && on === called, rows.join('；'))
      assert.equal(await page.getByText(/没到点就发车/).count(), 0)
      if (at === 8) break
      await click(page, '折返，往回开')
      await turnRound(page)
      await frames(page, 25)
    }
    await page.setViewportSize(PHONE)
    await frames(page, 3)
    await shoot(page, 'play-f-最后成绩单-844')
    await end()
  })

  test('16 号线和 6 号线自己开：长区间出站先说；每站说怎么停的，连着三站停在 30 厘米内才夸，只夸停得准', { timeout: 300_000 }, async () => {
    const { page, end } = await visit('?ride=network')
    await arriveInCab(page)
    await pick(page, { line: '16 号线', route: '龙阳路 → 滴水湖', from: '龙阳路', to: '罗山路' })
    await begin(page)
    const long = await hear(page)
    assert.ok(long.some((own) => /^到华夏中路有 4\.4 公里/.test(own)), long.join(' / '))
    await page.reload()
    await arriveInCab(page)
    await pick(page, { line: '6 号线', route: '港城路 → 东方体育中心', from: '港城路', to: '东靖路' })
    await begin(page)
    const said = await hear(page), stops = said.filter((own) => /米开始刹/.test(own))
    console.log(`读数 ${said.join('\n读数 ')}`)
    assert.ok(stops.length >= 5, said.join(' / '))
    let row = 0
    for (const own of stops) {
      const cm = Number(/停[过短] (\d+) 厘米/.exec(own)?.[1] ?? 0)
      row = cm <= 30 ? row + 1 : 0
      if (cm !== 30) assert.equal(/连着 (\d+) 站停在 30 厘米内/.exec(own)?.[1], row >= 3 ? String(row) : undefined, own)
    }
    await end()
  })

  test('发车那句报站：全部线路的每条交路，从名字最长的站开、开到名字第二长的站，都不碰右边的钟、限速牌和左边的小台', { timeout: 180_000 }, async () => {
    const zh = new Map(network.stations.map(({ id, name }) => [id, name.zh])), lines = new Map(network.lines.map(({ id, name }) => [id, name.zh]))
    const all = drivable.map(({ line, stops, loop }) => {
      const names = stops.map(({ station }) => zh.get(station) ?? ''), [first = '', second = ''] = [...names].sort((a, b) => b.length - a.length)
      return text.calls.begin(lines.get(line) ?? line, line === '16' ? '大站车' : null, first, loop ? `开${text.metro.loop[loop]}` : `往${names.at(-1) ?? ''}`, second)
    })
    assert.equal(new Set(drivable.map(({ line }) => line)).size, 19)
    const { page, end } = await visit()
    await click(page, /^练习和值守/)
    await click(page, '上一个班')
    await arriveInCab(page)
    await pick(page, { line: '2 号线', from: '人民广场', to: '静安寺' })
    await click(page, '照平时的方式开')
    await click(page, '开始上班')
    await page.waitForTimeout(60)
    await frames(page, 25)
    assert.ok(await page.locator('.metro-pilot').isVisible() && await page.locator('.duty-strip').isVisible())
    const bad: string[] = []
    for (const [width, height] of [[1120, 760], [1280, 720], [1280, 800], [1440, 900], [1920, 1080]] as const) for (const isLarge of [false, true]) {
      await page.setViewportSize({ width, height })
      await frames(page, 3)
      bad.push(...await page.evaluate(({ all, isLarge, size }) => {
        const root = document.documentElement, kept = root.dataset.largeText
        root.dataset.largeText = String(isLarge)
        const node = document.querySelector('.hud-caption'), own = node?.textContent ?? '', found: string[] = []
        if (!node) return ['没有报站的字']
        for (const words of all) {
          node.textContent = words
          const a = node.getBoundingClientRect()
          for (const other of ['.duty-strip', '.metro-limit', '.metro-pilot']) {
            const b = document.querySelector(other)?.getBoundingClientRect()
            if (b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) found.push(`${size}${isLarge ? ' 大字' : ''} ${other} ${words}`)
          }
        }
        node.textContent = own
        if (kept === undefined) delete root.dataset.largeText; else root.dataset.largeText = kept
        return found
      }, { all, isLarge, size: `${width}×${height}` }))
    }
    await page.setViewportSize(DESK)
    await frames(page, 3)
    await shoot(page, 'play-g-发车报站')
    assert.deepEqual(bad, [], `${bad.length} 处碰到`)
    await end()
  })

  test('手机竖着进选线页：醒目的是“请横过来”，设置是普通按钮', { timeout: 60_000 }, async () => {
    const { page, end } = await visit('?ride=network', { size: { width: 390, height: 844 }, touch: true, prepare: (own) => own.addInitScript(() => { Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }) }) })
    const turn = page.locator('.touch-turn')
    for (let i = 0; i < 1000 && !await turn.count(); i++) { await page.waitForTimeout(10); await page.clock.fastForward(20) }
    await shoot(page, 'play-h-竖着进来')
    assert.equal(await turn.locator('.menu-primary').count(), 0)
    assert.ok(await turn.getByRole('button', { name: '设置' }).isVisible())
    const [title, settings] = await turn.evaluate((node) => ['h1', 'button'].map((own) => { const it = node.querySelector(own); return it ? getComputedStyle(it).backgroundColor : '' }))
    assert.notEqual(title, settings)
    await page.setViewportSize(PHONE)
    for (let i = 0; i < 100 && await turn.count(); i++) { await page.waitForTimeout(10); await frames(page, 1) }
    assert.equal(await turn.count(), 0)
    await end()
  })
})
