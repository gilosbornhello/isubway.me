import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { frames, look, pilot } from './metro.app.ts'
import { arriveInCab, ride, zoomOf, type useSite } from './metro-rides.app.ts'

// 两个乘客测试文件共用：开到下一站，候车、开门、上下车、关门、暂停，从驾驶室和车外都看一遍。样张留给人看。

/** 画面本身，不含界面 */
const picture = async (page: Page): Promise<string> => (await page.locator('.metro canvas').screenshot()).toString('base64')

export async function rideAndLook({ visit, shoot }: Pick<ReturnType<typeof useSite>, 'visit' | 'shoot'>, id: string): Promise<void> {
  const { page, end } = await visit(`?ride=${id}`), { stations } = ride(id)
  await arriveInCab(page)
  await frames(page, 20)
  await shoot(page, `${id}-1-起点驾驶室`)
  await page.keyboard.press('KeyC')
  await frames(page, 30)
  assert.ok(await zoomOf(page) > 0)
  await shoot(page, `${id}-2-起点车外`)
  await page.keyboard.press('Digit0')
  await frames(page, 20)
  // 快到站时先看一眼候车的人，再停稳
  const near = await pilot(page, ({ station, distanceM, kmh }) => station === stations[1] && distanceM !== null && distanceM < 70 && kmh > 5)
  assert.equal(near.station, stations[1])
  await shoot(page, `${id}-3-进站候车`)
  await pilot(page, ({ message }) => /正在开门|上下车/.test(message))
  await page.keyboard.press('KeyC')
  await frames(page, 26)
  await shoot(page, `${id}-4-先下`)
  const before = await picture(page)
  await frames(page, 16)
  assert.ok(before !== await picture(page), '站台上没有动静')
  await shoot(page, `${id}-5-后上`)
  await page.keyboard.press('Escape')
  await frames(page, 5)
  const paused = await picture(page)
  await frames(page, 20)
  assert.ok(paused === await picture(page), '暂停以后人还在动')
  await page.keyboard.press('Escape')
  await frames(page, 40)
  await page.keyboard.press('KeyR')
  await frames(page, 45)
  await shoot(page, `${id}-6-关门以后`)
  // 两站的短程到这里就开完了
  assert.equal((await look(page)).dialog, stations.length > 2 ? null : `${stations[1]}到了`)
  await end()
}
