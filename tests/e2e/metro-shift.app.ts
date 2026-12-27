import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { frames, look } from './metro.app.ts'

// 「一个班」的浏览器用例共用：换端、照平时的方式开完一趟、读存档。只按键盘，只看画面。

interface Saved { readonly shift?: { readonly of: number; readonly legs: readonly unknown[] }; readonly legs: readonly unknown[] }
export const saved = (page: Page): Promise<Saved | null> => page.evaluate(() => JSON.parse(localStorage.getItem('itrain:v1:duty') ?? 'null') as Saved | null)

/** 换端一步一步按，直到能往回开 */
export async function turnRound(page: Page): Promise<void> {
  await page.locator('.duty-turn').waitFor()
  for (let i = 0; i < 400; i++) {
    const press = page.locator('.duty-turn .menu-primary')
    if (await press.innerText() === '开始往回开') return press.click()
    if (await press.getAttribute('aria-disabled') !== 'true') await press.click()
    await frames(page, 5)
  }
  assert.fail('一直没有换好端')
}

export interface Watched { readonly title: string; /** 停短了、接手对位的站 */ readonly aligned: readonly string[]; readonly topKmh: number }
/** 值守：叫按就按，停短了就接手、对准、交还。到终点或 done 成立为止 */
export async function watchTrip(page: Page, done: (seen: Awaited<ReturnType<typeof look>>) => boolean = () => false): Promise<Watched> {
  const aligned: string[] = []
  let topKmh = 0
  for (let i = 0; i < 60_000; i++) {
    const seen = await look(page), { message, dialog, kmh, distanceM, station } = seen
    topKmh = Math.max(topKmh, kmh)
    if (dialog !== null || done(seen)) return { title: dialog ?? '', aligned, topKmh }
    if (/停短了一点/.test(message)) {
      aligned.push(station)
      await page.keyboard.press('Enter')
      await frames(page, 3)
      await page.keyboard.down('KeyF')
      await frames(page, 60)
      await page.keyboard.up('KeyF')
      await page.keyboard.press('KeyT')
      await frames(page, 45) // 「交还系统了」先说完
    } else if (/按“/.test(message) && !/想自己开|想早点走/.test(message)) await page.keyboard.press('Enter')
    await page.clock.fastForward(240)
    // 区间里没有要按的，看一眼走四格
    if (kmh > 30 && distanceM !== null && distanceM > 300) await frames(page, 3, 240)
  }
  return assert.fail(`一直没有到：${JSON.stringify(await look(page))}`)
}
