import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { openHome } from './city.app.ts'
import { begin, enterMetro, frames, look, pick } from './metro.app.ts'

// 正式页面上的运行事件：选忙不忙、照提示处理、到终点有几行。种子由测试定，司机只看字、只按键。

const SHOTS = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/G2/events` : null
let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
const shoot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }) }
const seeded = (seed: number) => (page: Page) => page.addInitScript({ content: `crypto.getRandomValues = (list) => { list.fill(${seed}); return list }` })
const read = (page: Page, selector: string): Promise<string> => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`)
const LINE_1 = { line: '1 号线', route: '富锦路 → 莘庄', from: '共富新村', to: '彭浦新村' }

async function setHandle(page: Page, from: number, percent: number): Promise<void> {
  const steps = Math.round((percent - from) / 5)
  for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'KeyW' : 'KeyS')
}
/** 照提示开到终点。小牌子每换一次叫一次 onCard */
async function drive(page: Page, onCard: (card: string) => Promise<void>): Promise<Set<string>> {
  const said = new Set<string>()
  let isBraking = false, last = ''
  for (let i = 0; i < 9000; i++) {
    const { message, distanceM, kmh, handle, canClose, dialog } = await look(page), card = await page.evaluate<string>(`(() => { const node = document.querySelector('.metro-event'); return node && !node.hidden ? node.querySelector('strong').textContent + ' ' + node.querySelector('span').textContent : '' })()`)
    if (dialog !== null) return said
    said.add(message)
    const kind = card.replace(/[\d.]+ k?m/, '')
    if (kind !== last) { last = kind; if (kind) await onCard(card) }
    let stepMs = 100
    if (/调度叫这趟车等|先等乘客拿开|停着等一等/.test(message)) { await setHandle(page, handle, 0); if (/调度/.test(message) && canClose) await page.keyboard.press('KeyR'); stepMs = 240 }
    else if (message.startsWith('停准了')) { isBraking = false; await setHandle(page, handle, 0); await page.keyboard.press('KeyQ') } else if (canClose) await page.keyboard.press('KeyR')
    else if (/开门|关门|上下车|多等几秒/.test(message)) stepMs = 240
    else if (/停车点还有|停过了/.test(message)) {
      isBraking = false
      await page.keyboard.down('KeyF')
      await frames(page, 60)
      await page.keyboard.up('KeyF')
    } else if (distanceM !== null) {
      const limitKmh = Number.parseFloat(await read(page, '.metro-limit-kmh')), v = kmh / 3.6, needMs2 = v * v / 2 / Math.max(0.1, distanceM)
      const [, far, unit, drop] = /^前方 ([\d.]+) (k?m) 降到 (\d+)$/.exec(await read(page, '.metro-limit-next')) ?? [], aheadM = Number(far) * (unit === 'km' ? 1000 : 1)
      const slowKmh = drop ? Math.sqrt(Math.max(0, Number(drop) - 4) ** 2 + 2 * 0.5 * Math.max(0, aheadM - 30) * 12.96) : Infinity, targetKmh = Math.min(limitKmh - 4, slowKmh)
      if (kmh === 0 && distanceM > 60) isBraking = false
      isBraking ||= v > 0 && distanceM > 0 && needMs2 >= 0.6
      await setHandle(page, handle, isBraking ? -Math.max(5, Math.min(100, needMs2 * 100)) : Math.max(-70, Math.min(100, (targetKmh - kmh) * 10)))
    }
    await page.clock.fastForward(stepMs)
  }
  return assert.fail(`一直没有到：${JSON.stringify(await look(page))}`)
}

const RIDES = [
  { name: '扣车和前车', seed: 13, size: { width: 1440, height: 900 }, kinds: ['扣车', '前车没走远'], busy: 2 },
  { name: '客流和临时限速', seed: 30, size: { width: 1440, height: 900 }, kinds: ['客流多', '临时限速'], busy: 2 },
  { name: '小屏夹门', seed: 16, size: { width: 844, height: 390 }, kinds: ['车门夹住东西'], busy: 2 },
] as const

describe('路上的事', { concurrency: 1 }, () => {
  for (const { name, seed, size, kinds, busy } of RIDES) {
    test(`${name}：选了高峰，照提示开完，每件都做对了`, async () => {
      const { context, page, problems } = await openHome(browser, size, seeded(seed))
      await enterMetro(page)
      await pick(page, LINE_1)
      const cycle = page.locator('.metro-trip .metro-cycle').first()
      assert.match(await cycle.getAttribute('aria-label') ?? '', /平常/)
      for (let i = 0; i < busy; i++) await cycle.click()
      assert.match(await cycle.getAttribute('aria-label') ?? '', /高峰/)
      await frames(page, 2)
      await shoot(page, `${name}-1-选车`)
      await begin(page)
      const cards: string[] = []
      const said = await drive(page, async (card) => { cards.push(card); await shoot(page, `${name}-2-${cards.length}`) })
      for (const kind of kinds) assert.ok(cards.some((card) => card.startsWith(kind)), `${kind}：${cards.join(' / ')}`)
      assert.deepEqual([...said].filter((words) => /自动制动|紧急制动/.test(words)), [])
      const rows = page.locator('.metro-events .metro-event-row')
      await rows.first().waitFor()
      assert.deepEqual(await rows.locator('strong').allInnerTexts(), [...kinds])
      assert.deepEqual(await rows.locator('.metro-event-how').allInnerTexts(), kinds.map(() => '做对了'))
      await shoot(page, `${name}-3-到终点`)
      assert.deepEqual(problems, [])
      await context.close()
    })
  }

  test('平常：没有小牌子，也没有这几行', async () => {
    const { context, page, problems } = await openHome(browser, { width: 1440, height: 900 }, seeded(13))
    await enterMetro(page)
    await pick(page, { ...LINE_1, to: '呼兰路' })
    await begin(page)
    assert.equal(await page.locator('.metro-event:visible').count(), 0)
    await drive(page, () => assert.fail('不该有小牌子'))
    assert.equal(await page.locator('.metro-events').count(), 0)
    assert.deepEqual(problems, [])
    await context.close()
  })
})
