import assert from 'node:assert/strict'
import type { Page } from 'playwright'

// 只看画面、只按键盘和按钮的司机：读仪表上的字，和玩家看到的一样。只用于体验档，那一档一直显示距离。

export interface Seen {
  readonly station: string
  readonly kmh: number
  /** 没显示距离时为 null */
  readonly distanceM: number | null
  readonly handle: number
  readonly message: string
  readonly lamps: readonly string[]
  readonly canClose: boolean
  /** 盖在上面的对话框标题 */
  readonly dialog: string | null
}

// 写成字符串：tsx 会给具名函数加上页面里没有的辅助函数
const LOOK = `(() => {
  const read = (selector) => document.querySelector(selector)?.textContent ?? ''
  const number = (text) => Number.parseFloat(text.replace('−', '-'))
  const distance = read('.hud-distance dt') === '距离' ? number(read('.hud-distance dd')) : NaN
  return {
    station: read('.hud-station'), kmh: number(read('.gauge-kmh')), distanceM: Number.isNaN(distance) ? null : distance,
    handle: number(read('.handle-percent')), message: read('.hud-message'),
    lamps: [...document.querySelectorAll('.lamp.is-on')].map((node) => node.textContent),
    canClose: document.querySelector('.key-close')?.classList.contains('is-ready') ?? false,
    dialog: document.querySelector('dialog[open] h1')?.textContent ?? null,
  }
})()`
export const look = (page: Page): Promise<Seen> => page.evaluate(LOOK)

export async function waitFor(page: Page, done: (seen: Seen) => boolean, what: string, timeoutMs = 15_000): Promise<Seen> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const seen = await look(page)
    if (done(seen)) return seen
    if (Date.now() > deadline) assert.fail(`等不到${what}：${JSON.stringify(seen)}`)
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
}

/** 点「开始驾驶」以后，驾驶室的脚本可能还没读完：键盘和画面接上了才按键、推时钟，早了页面收不到 */
export const untilCab = (page: Page): Promise<void> => page.locator('.hud canvas').waitFor()

/** 手柄一格 5%，一格一格按到 percent */
export async function setHandle(page: Page, from: number, percent: number): Promise<void> {
  const steps = Math.round((percent - from) / 5)
  for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'KeyW' : 'KeyS')
}

/** 巡航速度低于第二区间的 65 */
const CRUISE_KMH = 58
const BRAKE_MS2 = 0.6

/** 模拟时间：由测试推着浏览器的时钟走，一次一帧。skipBraking 时到站不制动。停在 done 成立或弹出结算时 */
export async function pilot(page: Page, done: (seen: Seen) => boolean, { skipBraking = false } = {}): Promise<Seen> {
  let isBraking = false
  for (let i = 0; i < 6000; i++) {
    const seen = await look(page)
    if (seen.dialog !== null || done(seen)) return seen
    const { message, distanceM, kmh, handle, lamps, canClose } = seen
    let stepMs = 100
    if (!lamps.includes('门关好')) {
      if (canClose) await page.keyboard.press('KeyR')
      stepMs = 240
    } else if (message.startsWith('停短')) {
      isBraking = false
      if (handle > -100) await setHandle(page, handle, -100)
      else await page.keyboard.press('KeyF')
    } else if (message.startsWith('停过')) await page.getByRole('button', { name: /^授权开门/ }).click()
    else if (message.startsWith('停准了')) isBraking = false
    else {
      const v = kmh / 3.6, neededMs2 = v * v / 2 / Math.max(0.1, distanceM ?? Infinity)
      const isCreeping = message.startsWith('慢速前行')
      isBraking ||= !skipBraking && v > 0 && neededMs2 >= (isCreeping ? 0.1 : BRAKE_MS2)
      const cruise = isCreeping ? 10 : Math.max(0, Math.min(100, (CRUISE_KMH - kmh) * 10))
      await setHandle(page, handle, isBraking ? -Math.min(100, neededMs2 * 100) : cruise)
      if ((distanceM ?? 0) > 450) stepMs = 240
    }
    await page.clock.fastForward(stepMs)
  }
  return assert.fail(`一直没有到：${JSON.stringify(await look(page))}`)
}
