import assert from 'node:assert/strict'
import type { Page } from 'playwright'

// 全网驾驶共用：从开始页进去、选车，和一个只看画面、只按键盘的司机。时钟由测试推。

export interface MetroSeen {
  readonly label: string
  readonly station: string
  /** 停着开门时不显示 */
  readonly distanceM: number | null
  readonly kmh: number
  readonly handle: number
  readonly message: string
  readonly count: string
  readonly canClose: boolean
  readonly dialog: string | null
}

// 写成字符串：tsx 会给具名函数加上页面里没有的辅助函数
const LOOK = `(() => {
  const read = (selector) => document.querySelector(selector)?.textContent ?? '', number = (words) => Number.parseFloat(words.replace('−', '-'))
  const far = read('.metro-distance'), distance = number(far) * (far.endsWith('km') ? 1000 : 1)
  return {
    label: read('.metro-label'), station: read('.metro-next'), distanceM: Number.isNaN(distance) ? null : distance, kmh: number(read('.gauge-kmh')), handle: number(read('.handle-percent')),
    message: read('.metro-stage .hud-message'), count: read('.metro-count'), canClose: document.querySelector('.key-close')?.classList.contains('is-ready') ?? false,
    dialog: document.querySelector('dialog[open] h1')?.textContent ?? null,
  }
})()`
export const look = (page: Page): Promise<MetroSeen> => page.evaluate(LOOK)
export const frames = async (page: Page, count: number, ms = 100): Promise<void> => { for (let i = 0; i < count; i++) await page.clock.fastForward(ms) }

/** 资料真的要读，城市真的要搭，所以真等 */
export async function enterMetro(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^全网驾驶/ }).click()
  for (let i = 0; i < 600 && !await page.locator('.metro canvas').count(); i++) { await page.waitForTimeout(15); await page.clock.fastForward(20) }
  await page.locator('.metro canvas').waitFor()
  await page.waitForTimeout(60) // 尺寸变化由浏览器自己报
  await frames(page, 3)
}
export interface Pick { readonly line: string; readonly route?: string; readonly from?: string; readonly to?: string }
export async function pick(page: Page, { line, route, from, to }: Pick): Promise<void> {
  await page.locator('.metro-pick').getByRole('button', { name: line, exact: true }).click()
  if (route) await page.locator('.atlas-routes').getByRole('button', { name: route, exact: true }).click()
  const choose = async (side: '起点' | '终点', station: string) => {
    await page.locator('.metro-ends button', { hasText: side }).first().click()
    await page.locator('.atlas-stops').getByRole('button', { name: new RegExp(`^${station}(起点|终点|$)`) }).click()
  }
  if (from) await choose('起点', from)
  if (to) await choose('终点', to)
  await frames(page, 2)
}
export async function begin(page: Page): Promise<void> {
  await page.getByRole('button', { name: '开这趟车' }).click()
  await page.waitForTimeout(60)
  await frames(page, 25)
}

async function setHandle(page: Page, from: number, percent: number): Promise<void> {
  const steps = Math.round((percent - from) / 5)
  for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'KeyW' : 'KeyS')
}

/** 看读数开车：推、收、拉、对位、开关门，全用键盘。停在 done 成立或弹出对话框时 */
export async function pilot(page: Page, done: (seen: MetroSeen) => boolean, { cruiseKmh = 76, heeds = false, fullBrakeMs2 = 1 }: { readonly cruiseKmh?: number; /** 照提示说的开到多快就收 */ readonly heeds?: boolean; /** 手柄拉到底有多大的制动。磁浮比地铁小 */ readonly fullBrakeMs2?: number } = {}): Promise<MetroSeen> {
  let isBraking = false, askedKmh = Infinity
  for (let i = 0; i < 9000; i++) {
    const seen = await look(page), { message, distanceM, kmh, handle, canClose } = seen
    if (seen.dialog !== null || done(seen)) return seen
    if (heeds) askedKmh = Number(/[开慢]到 (\d+) km/.exec(message)?.[1] ?? (kmh === 0 ? Infinity : askedKmh))
    let stepMs = 100
    if (message.startsWith('停准了')) { isBraking = false; await setHandle(page, handle, 0); await page.keyboard.press('KeyQ') } else if (canClose) { await page.keyboard.press('KeyR') } else if (/开门|关门|上下车/.test(message)) stepMs = 240
    else if (/停车点还有|停过了/.test(message)) {
      isBraking = false
      await page.keyboard.down('KeyF')
      await frames(page, 60)
      await page.keyboard.up('KeyF')
    } else if (distanceM !== null) {
      const v = kmh / 3.6, needMs2 = v * v / 2 / Math.max(0.1, distanceM)
      if (kmh === 0 && distanceM > 60) isBraking = false
      isBraking ||= v > 0 && distanceM > 0 && needMs2 >= 0.6 * fullBrakeMs2
      await setHandle(page, handle, isBraking ? -Math.max(5, Math.min(100, needMs2 / fullBrakeMs2 * 100)) : Math.max(0, Math.min(100, (Math.min(cruiseKmh, askedKmh) - kmh) * 10)))
      if (distanceM > 500) stepMs = 240
    }
    await page.clock.fastForward(stepMs)
  }
  return assert.fail(`一直没有到：${JSON.stringify(await look(page))}`)
}
