import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enterMetro, frames, look, pick } from './metro.app.ts'
import { click, useSite } from './metro-rides.app.ts'

// 按时刻表、照平时的方式开：提示一出来就按，也该准点；回看到终点有读数。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4236, 'itrain/evidence/G4/shots')

test('值守的线照提示按，站站准点，没有早发；回看拖到终点有读数', { timeout: 240_000 }, async () => {
  const { page, end } = await visit()
  await enterMetro(page)
  await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '人民广场' })
  await click(page, '照平时的方式开')
  await click(page, '按时刻表开')
  await page.waitForTimeout(60)
  await frames(page, 25)
  for (let i = 0; i < 20_000; i++) {
    const { message, dialog } = await look(page)
    if (dialog !== null) break
    if (/按“/.test(message) && !/想自己开|想早点走/.test(message)) await page.keyboard.press('Enter')
    await page.clock.fastForward(240)
  }
  assert.match((await look(page)).dialog ?? '', /人民广场.*到了/)
  await frames(page, 4)
  const sum = await page.locator('.duty-sum').innerText(), [, called, onTime] = (/(\d+) 站里 (\d+) 站准点/.exec(sum) ?? []).map(Number)
  assert.ok(called !== undefined && called >= 4 && onTime === called, sum)
  assert.doesNotMatch(sum, /没到点就发车/)
  await shoot(page, 'on-time-到站页')
  await click(page, '回看这一趟')
  for (let i = 0; i < 300 && !await page.locator('.replay').count(); i++) { await page.waitForTimeout(10); await frames(page, 1, 20) }
  await page.locator('.replay-time').evaluate((node) => { const slider = node as HTMLInputElement; slider.value = slider.max; slider.dispatchEvent(new Event('input', { bubbles: true })) })
  await frames(page, 6)
  assert.match(await page.locator('.replay .chart-reading').innerText(), /0 km\/h/)
  await end()
})
