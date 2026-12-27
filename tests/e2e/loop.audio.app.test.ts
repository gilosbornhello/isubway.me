import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { look, pilot, setHandle } from './loop.pilot.ts'
import { frames } from './metro.app.ts'
import { fadeFaults, fadeOf, heard, listen, overlap, rollOn, settle, suspended } from './metro-audio.app.ts'
import { click, home, useSite } from './metro-rides.app.ts'

// 生产构建、真 Chrome：三站驾驶用的是正式的声音，不是 T08 那两个声源。声音怎么量见 metro-audio.app.ts

const { visit, shoot } = useSite(4199, 'loop-audio')
const SILENT_DB = -90
async function start(page: Page): Promise<void> {
  await home(page).waitFor()
  await page.getByRole('radio', { name: '体验' }).check()
  assert.equal((await heard(page)).made, 0, '点开始之前没有声音')
  await click(page, '开始驾驶')
  await page.locator('.hud canvas').waitFor()
  await page.waitForTimeout(60)
}
async function coast(page: Page): Promise<void> {
  assert.equal((await pilot(page, ({ kmh }) => kmh > 45)).dialog, null)
  await setHandle(page, (await look(page)).handle, 0)
  await rollOn(page)
}

describe('三站的声音', { concurrency: 2 }, () => {
  test('惰行有轮轨声；字幕报下一站和到站；暂停停住；静音全静；退出全关', async (t) => {
    const { page, end } = await visit('', { prepare: listen() })
    await start(page)
    const waiting = await settle(page)
    assert.deepEqual([waiting.open, waiting.made, waiting.spoken], [['running'], 1, []])
    assert.match(waiting.caption, /从徐家汇往富锦路。这一趟开到常熟路/)
    await pilot(page, ({ kmh }) => kmh > 8)
    assert.match((await heard(page)).caption, /下一站衡山路，(左|右)侧开门/)
    await coast(page)
    const rolling = await settle(page), { handle, kmh } = await look(page)
    assert.deepEqual([handle, kmh > 40], [0, true])
    t.diagnostic(`惰行 ${kmh} km/h：${rolling.levelDb.toFixed(1)} dBFS，单音占 ${rolling.toneShare.toFixed(2)}`)
    assert.ok(rolling.levelDb > -50 && rolling.toneShare < 0.5, `手柄回零后 ${rolling.levelDb} dBFS，${rolling.toneShare}`) // 旧的两声源这时是静的
    await shoot(page, '三站-惰行')

    await page.keyboard.press('Escape')
    assert.ok(await suspended(page), '暂停后声音没有停住')
    const panel = page.getByRole('dialog')
    for (const size of [{ width: 1024, height: 640 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      assert.equal(await panel.evaluate((node) => node.scrollHeight <= node.clientHeight + 1), true, `${size.height} 高时要滚动`)
      await shoot(page, `三站-暂停-${size.width}`)
    }
    await panel.getByRole('checkbox', { name: '静音' }).check()
    await click(page, '继续')
    assert.ok((await settle(page)).nowDb < SILENT_DB)
    await page.keyboard.press('Escape')
    await panel.getByRole('checkbox', { name: '静音' }).uncheck()
    for (const name of ['车辆', '环境']) await panel.getByRole('slider', { name }).fill('0')
    await click(page, '继续')
    assert.ok((await settle(page)).nowDb < SILENT_DB, '车辆和环境都关了，惰行时不该还有声音')
    await page.keyboard.press('Escape')
    for (const name of ['车辆', '环境']) await panel.getByRole('slider', { name }).fill('80')
    await click(page, '继续')
    assert.ok((await settle(page)).levelDb > -50)

    assert.ok((await pilot(page, ({ message }) => message.startsWith('衡山路到了'))).message.startsWith('衡山路到了'))
    assert.match((await heard(page)).caption, /^衡山路到了/)
    await page.keyboard.press('Escape')
    await click(page, '退出')
    await home(page).waitFor()
    await frames(page, 3)
    await page.waitForTimeout(150)
    assert.deepEqual([(await heard(page)).open, (await heard(page)).made], [[], 1])
    await end()
  })

  test('静音的整段淡出按 30 毫秒常数走，350 毫秒时全静；淡得慢、留着余音的反例都抓得住', async (t) => {
    const { page, end } = await visit('', { prepare: listen() })
    await start(page)
    await coast(page)
    const mute = page.getByRole('dialog').getByRole('checkbox', { name: '静音' })
    for (const kind of ['real', 'slow', 'held'] as const) {
      let fade = null
      for (let i = 0; i < 3 && !fade; i++) {
        await settle(page)
        fade = await fadeOf(page, async () => { await page.keyboard.press('Escape'); await mute.check(); await click(page, '继续') }, kind)
        await page.keyboard.press('Escape')
        await mute.uncheck()
        await click(page, '继续')
      }
      assert.ok(fade, '三次都取晚了')
      const faults = fadeFaults(fade)
      t.diagnostic(`${kind}：静音前 ${fade.beforeDb.toFixed(1)}，350 毫秒 ${fade.silentDb.toFixed(1)}；${fade.curve.map(({ ms, db }) => `${ms}:${db.toFixed(0)}`).join(' ')}`)
      assert.ok(fade.silentDb < SILENT_DB, `${kind} 350 毫秒 ${fade.silentDb}`) // 两个反例在这一刻也都静了，只看这一刻抓不住
      if (kind === 'real') assert.deepEqual(faults, [])
      else assert.ok(faults.some((fault) => Number.parseInt(fault) >= 180 && Number.parseInt(fault) <= 340), `${kind} 的余音没有抓住`)
    }
    await end()
  })

  test('重开：一份声音，字幕从头；镜头拉到车外声音变小，回来变大；全网漫游没有声音', async () => {
    const { page, end } = await visit('', { prepare: listen() })
    await start(page)
    await coast(page)
    // 从头再开以后还没发过车，不能重开区间，所以排在前面
    for (const name of ['重开这一区间', '从头再开', '从头再开']) {
      await page.keyboard.press('Escape')
      await click(page, name)
      const again = await settle(page)
      assert.deepEqual([again.open, again.made], [['running'], 1])
      assert.equal(again.caption.includes('从徐家汇'), name === '从头再开')
    }
    await coast(page)
    const inside = await settle(page)
    for (let i = 0; i < 6; i++) await page.keyboard.press('Minus')
    for (let i = 0; i < 400 && !await page.locator('.hud-desk.is-outside').count(); i++) { await page.waitForTimeout(10); await page.clock.fastForward(20) }
    await frames(page, 15)
    const outside = await settle(page)
    assert.ok(outside.levelDb < inside.levelDb - 3 && outside.levelDb > -70, `${inside.levelDb} → ${outside.levelDb}`)
    // 从头再开，趁第一句字幕还在再拉到车外，两档大小都看有没有压住别的
    await page.setViewportSize({ width: 1024, height: 640 })
    await page.keyboard.press('Escape')
    await click(page, '从头再开')
    for (let i = 0; i < 6; i++) await page.keyboard.press('Minus')
    await frames(page, 20)
    for (const size of [{ width: 1024, height: 640 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      await page.waitForTimeout(80)
      await frames(page, 1)
      await shoot(page, `三站-车外-${size.width}`)
      for (const other of ['.zoom-tools', '.zoom-card', '.zoom-strip', '.hud-desk']) assert.equal(await overlap(page, '.hud-caption', other), false, `${size.width} ${other}`)
    }
    await page.keyboard.press('Escape')
    await click(page, '退出')
    await home(page).waitFor()
    await page.locator('.start-atlas').click()
    for (let i = 0; i < 30; i++) { await page.waitForTimeout(10); await page.clock.fastForward(50) }
    await page.keyboard.press('Equal')
    assert.deepEqual([(await heard(page)).open, (await heard(page)).made], [[], 1])
    await end()
  })
})
