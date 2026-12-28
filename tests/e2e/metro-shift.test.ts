import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'
import { saved, turnRound } from './metro-shift.app.ts'

// G4：一个班。从「练习和值守」进，短班开满一个来回，中途走开能接着开，最后一张总成绩单。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4234, 'itrain/evidence/G4/shots')
/**
 * 停短在哪一站由种子定，平时每趟随机抽。2 号线中间 29 站都可能抽到，下面最多看 20,000 次、每次 240 毫秒，
 * 抽到最后几站就还没开到，用例时过时不过。所以固定成 2，停短的是第 4 站；其余各站由 metro-shift.test.ts 的单元用例逐站开过
 */
const SHORT_SEED = 2
const fixSeed = (page: Page) => page.addInitScript((seed) => { crypto.getRandomValues = (into) => { if (into instanceof Uint32Array) into.fill(seed); return into } }, SHORT_SEED)
const read = async (page: Page, selector: string): Promise<string> => await page.locator(selector).first().innerText()

describe('一个班', () => {
  test('短班一个来回：选时写出多久，开完一趟换端，走开再接着开，最后有总分；没开完没有总分', { timeout: 180_000 }, async () => {
    const { page, end } = await visit()
    await click(page, /^练习和值守/)
    await click(page, '上一个班')
    await arriveInCab(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路' })
    const long = page.getByLabel('这个班多长')
    const shown = await long.locator('option').allInnerTexts()
    assert.match(shown.join('；'), /^短班：1 个来回，约 \d 小时.*；半班：2 个来回，约 \d 小时.*；整班：4 个来回，约 \d+ 小时/)
    assert.equal(await long.inputValue(), '1')
    await page.getByLabel('几点上班').selectOption('75600')
    assert.match((await long.locator('option').allInnerTexts())[2] ?? '', /太晚了/)
    await page.getByLabel('几点上班').selectOption('36000')
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '衡山路' })
    for (const size of [{ width: 844, height: 390 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      await frames(page, 4)
      for (const own of [long, page.getByLabel('几点上班'), page.getByRole('button', { name: '开始上班' })]) { const box = await own.boundingBox(); assert.ok(box && box.y >= 0 && box.y + box.height <= size.height && box.height >= 43.5, `${size.width}：${JSON.stringify(box)}`) }
      await shoot(page, `shift-a-选班-${size.width}`)
    }
    await click(page, '开始上班')
    await page.waitForTimeout(60)
    await frames(page, 25)
    assert.match((await pilot(page, () => false)).dialog ?? '', /衡山路到了/)
    await frames(page, 4)
    assert.match(await read(page, '.shift-end'), /开到第 1 趟，一共 2 趟[^]*徐家汇 → 衡山路\s+\d+ 分/)
    assert.doesNotMatch(await read(page, '.shift-end'), /总分 \d/)
    await shoot(page, 'shift-b-开完一趟')
    const { shift } = await saved(page) ?? {}
    assert.deepEqual([shift?.of, shift?.legs.length], [2, 1], '开完就存好了下一趟')

    await click(page, '折返，往回开')
    await turnRound(page)
    await frames(page, 25)
    assert.match(await read(page, '.duty-strip'), /衡山路|发车|还有/)
    await pilot(page, ({ kmh }) => kmh > 30)
    await page.keyboard.press('Escape')
    await frames(page, 3)
    await click(page, '返回首页')
    await click(page, '回首页')
    assert.match(await read(page, '.start-resume'), /一个班第 2\/2 趟，1 号线/)
    await shoot(page, 'shift-c-首页接着开')
    await page.locator('.start-resume').click()
    await arriveInCab(page)
    await click(page, '继续')
    await frames(page, 3)
    assert.match((await pilot(page, () => false)).dialog ?? '', /徐家汇到了/)
    await frames(page, 4)
    const sheet = await read(page, '.shift-end')
    assert.match(sheet, /总分 \d+[^]*衡山路 → 徐家汇[^]*停得最准的是/)
    assert.match(sheet, /分 \d\d 秒（(按时|晚 .*)）/, '折返用时')
    assert.equal(await page.getByRole('button', { name: '折返，往回开' }).count(), 0)
    assert.equal(await saved(page), null, '班上完了，不留存档')
    await shoot(page, 'shift-d-总成绩单')
    assert.equal((await look(page)).kmh, 0)
    await end()
  })

  test('自动线：有一站停短了，按接手对位再交还；有旧存档时先问一次', { timeout: 180_000 }, async () => {
    const { page, end } = await visit('', { prepare: fixSeed })
    await click(page, /^练习和值守/)
    await click(page, '上一个班')
    await arriveInCab(page)
    await pick(page, { line: '2 号线' })
    await click(page, '照平时的方式开')
    await page.evaluate(() => { localStorage.setItem('itrain:v1:duty', localStorage.getItem('itrain:v1:duty') ?? '{}') })
    await click(page, '开始上班')
    await page.waitForTimeout(60)
    await frames(page, 25)
    let isAligned = false
    for (let i = 0; i < 20_000 && !isAligned; i++) {
      const { message, dialog } = await look(page)
      assert.equal(dialog, null, '到了终点也没有停短过')
      if (/停短了一点/.test(message)) {
        await shoot(page, 'shift-e-停短了')
        await page.keyboard.press('Enter')
        await frames(page, 3)
        await page.keyboard.down('KeyF')
        await frames(page, 60)
        await page.keyboard.up('KeyF')
        await page.keyboard.press('KeyT')
        await frames(page, 45) // 「交还系统了」先说完
        assert.match((await look(page)).message, /停准了。按“开门”/)
        isAligned = true
      } else if (/按“/.test(message) && !/想自己开|想早点走/.test(message)) await page.keyboard.press('Enter')
      await page.clock.fastForward(240)
    }
    assert.ok(isAligned)
    await page.keyboard.press('Enter')
    await frames(page, 80)
    await page.keyboard.press('Escape')
    await frames(page, 3)
    await click(page, '选线')
    await frames(page, 4)
    await click(page, '开始上班')
    await page.getByRole('button', { name: /上次没开完的会换掉/ }).waitFor()
    await end()
  })
})

