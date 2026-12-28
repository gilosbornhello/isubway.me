import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { pilot as pilotStations } from './loop.pilot.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, home } from './metro-rides.app.ts'

// 存档互通共用：在页面上真的开几趟，把每一种存档都存出来；再打开一遍，把页面上读到的逐项抄下来。
// 时钟由测试推，随机数固定，所以同一份构建两次存的一样。

export type Saved = Readonly<Record<string, string>>
/** 每一项读到了什么。名字给人看 */
export type Read = Readonly<Record<string, unknown>>

export const savedIn = (page: Page): Promise<Saved> => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map((key) => [key, localStorage.getItem(key) ?? ''])))
export const putSaved = (page: Page, saved: Saved): Promise<unknown> =>
  page.addInitScript((all) => { if (!sessionStorage.getItem('put')) { sessionStorage.setItem('put', '1'); for (const [key, text] of Object.entries(all)) localStorage.setItem(key, text) } }, saved)
export const fixSeed = (page: Page): Promise<unknown> => page.addInitScript({ content: 'crypto.getRandomValues = (list) => { list.fill(5); return list }' })

const TRIP = { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '常熟路' } as const
const textOf = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).first().innerText()).replace(/\s+/g, ' ').trim()
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).last().click()
async function ready(page: Page, selector: string): Promise<void> {
  for (let i = 0; i < 1500 && !await page.locator(selector).count(); i++) { await page.waitForTimeout(10); await frames(page, 1, 20) }
  await page.locator(selector).first().waitFor()
}
async function timed(page: Page): Promise<void> {
  await pick(page, TRIP)
  await press(page, '按时刻表开')
  await page.waitForTimeout(60)
  await frames(page, 25)
}
async function toHome(page: Page): Promise<void> { await click(page, /^(返回首页|退出|回首页)/); await home(page).waitFor() }

/** 设置里的每一项都换成和默认不一样的 */
async function saveSettings(page: Page): Promise<void> {
  await press(page, '设置')
  const dialog = page.locator('dialog.settings')
  await dialog.waitFor()
  for (const name of ['提示前方限速', '松手后镜头自动回正']) await dialog.getByRole('checkbox', { name }).uncheck()
  for (const name of ['大字号', '减少闪烁', '静音']) await dialog.getByRole('checkbox', { name }).check()
  await dialog.getByRole('combobox').selectOption('3')
  await dialog.getByRole('radio', { name: '低', exact: true }).check()
  for (const [name, value] of [['镜头晃动', 0], ['总音量', 10], ['车辆', 20], ['环境', 30], ['提示', 40]] as const) await dialog.getByRole('slider', { name }).fill(String(value))
  await press(page, '完成')
}
/** 三站示范段开完全程：成绩、最好成绩和它的回放、首次提示 */
async function saveStations(page: Page): Promise<void> {
  await page.getByRole('radio', { name: '体验' }).check()
  await click(page, '开始驾驶')
  await page.locator('.hud canvas').waitFor()
  await page.waitForTimeout(100)
  await frames(page, 5)
  assert.equal((await pilotStations(page, () => false)).dialog, '徐家汇 → 常熟路')
  await toHome(page)
}
/** 照限速开一趟，路上挑一处错；到站后有手册、录像、曲线、盖章和「和自己比」 */
async function saveTrip(page: Page): Promise<void> {
  await enterMetro(page)
  await timed(page)
  await pilot(page, ({ station, distanceM }) => station === '衡山路' && distanceM !== null && distanceM < 500)
  await page.keyboard.press('KeyM')
  await page.getByRole('heading', { name: '挑错', exact: true }).waitFor()
  await page.getByRole('dialog').last().getByRole('radio', { name: '弯道' }).check()
  await page.getByRole('textbox').fill('这里应该是上坡 <b>WPS</b>')
  await click(page, '记下来')
  await page.getByRole('heading', { name: '已暂停' }).waitFor()
  await click(page, '继续')
  assert.match((await pilot(page, () => false)).dialog ?? '', /常熟路到了/)
  await frames(page, 4)
  await click(page, '回全网选线')
  await frames(page, 4)
  await pick(page, TRIP)
  await begin(page)
  assert.match((await pilot(page, () => false)).dialog ?? '', /常熟路到了/)
  await frames(page, 4)
  await click(page, '回全网选线')
  await frames(page, 4)
}
/** 开到半路就走：没开完的那一趟 */
async function saveHalf(page: Page): Promise<void> {
  await timed(page)
  await pilot(page, ({ station, distanceM }) => station === '衡山路' && distanceM !== null && distanceM < 500)
  await page.keyboard.press('KeyP')
  await frames(page, 2)
  await toHome(page)
}
/** 练习：不看距离对标，乱停也有成绩 */
async function savePractice(page: Page): Promise<void> {
  await click(page, /^练习和值守/)
  await ready(page, '.practice-card')
  await click(page, /^不看距离对标/)
  await arriveInCab(page)
  for (let i = 0; i < 3000 && (await look(page)).dialog === null; i++) {
    const { kmh, handle } = await look(page)
    if (kmh > 0) for (let left = Math.round((handle + 80) / 5); left > 0; left--) await page.keyboard.press('KeyS')
    await frames(page, 1, 200)
  }
  assert.equal((await look(page)).dialog, '不看距离对标')
  await click(page, '换一种练习')
  await ready(page, '.practice-card')
  await toHome(page)
}
/** 每一种存档各存一份 */
export async function makeAll(page: Page): Promise<Saved> {
  await home(page).waitFor()
  await saveStations(page)
  await saveTrip(page)
  await saveHalf(page)
  await savePractice(page)
  await saveSettings(page)
  return await savedIn(page)
}

async function downloaded(page: Page): Promise<unknown> {
  const waiting = page.waitForEvent('download')
  await click(page, '导出 JSON')
  return JSON.parse(readFileSync(await (await waiting).path(), 'utf8')) as unknown
}
async function readSettings(page: Page): Promise<unknown> {
  await press(page, '设置')
  await page.locator('dialog.settings').waitFor()
  const all = await page.locator('dialog.settings :is(input, select)').evaluateAll((nodes) => nodes.map((node) => { const own = node as HTMLInputElement; return [own.closest('label')?.textContent?.trim() ?? own.getAttribute('aria-label') ?? own.name, own.type === 'checkbox' || own.type === 'radio' ? own.checked : own.value] }))
  await press(page, '完成')
  return all
}
async function readReports(page: Page): Promise<unknown> {
  await click(page, /^挑错记录/)
  await page.getByRole('heading', { name: '挑错记录' }).waitFor()
  const shown = await textOf(page, '.report-list'), file = await downloaded(page)
  await click(page, '关闭')
  await home(page).waitFor()
  return { shown, file }
}
/** 录像拖到几处，抄下当时的读数 */
async function readReplay(page: Page): Promise<unknown> {
  if (!await page.getByRole('button', { name: '回看这一趟' }).count()) return '不能回看'
  await click(page, '回看这一趟')
  await ready(page, '.replay')
  await page.waitForTimeout(60)
  await frames(page, 20)
  await click(page, '停住')
  const time = page.locator('.replay-time'), last = Number(await time.getAttribute('max')), seen: unknown[] = [last]
  for (const share of [0.2, 0.5, 0.8, 1]) {
    await time.evaluate((node, to) => { (node as HTMLInputElement).value = String(to); node.dispatchEvent(new Event('input', { bubbles: true })) }, Math.floor(last * share))
    await frames(page, 6)
    seen.push(await textOf(page, '.replay .chart-reading'))
  }
  await click(page, '关掉回看')
  await page.locator('.book-trips').waitFor()
  return seen
}
async function readBook(page: Page): Promise<Read> {
  await click(page, /^司机手册/)
  await ready(page, '.book-lines')
  const out: Record<string, unknown> = { 点亮: await textOf(page, '.book-card'), 亮了几段: await page.locator('.book-section[data-state="lit"]').count() }
  for (const name of ['最近十趟', '各线成绩', '开过的车', '城市护照']) { await click(page, name); await frames(page, 2); out[name] = await textOf(page, '.book') }
  out.导出的手册 = await downloaded(page)
  await click(page, '最近十趟')
  out.回看 = await readReplay(page)
  await toHome(page)
  return out
}
async function readHalf(page: Page): Promise<Read> {
  const offered = await textOf(page, '.start-resume')
  await click(page, /^接着开/)
  await arriveInCab(page)
  const clock = await textOf(page, '.duty-clock'), at = await look(page)
  if (at.dialog === null) return { 没开完的: offered, 接回来的样子: at } // 资料更新过，接不上，从头开
  await click(page, '继续')
  const over = await pilot(page, () => false)
  await frames(page, 4)
  await page.locator('.duty-table').waitFor()
  return { 没开完的: offered, 接回来的钟: clock, 接回来的样子: at, 开完: over, 到发表: await textOf(page, '.duty-table'), 到站页: await textOf(page, '.journey') }
}
/** 从首页起，把存下的每一项都打开看一遍。没开完的那趟最后接着开完，开完再抄一遍存档 */
export async function readAll(page: Page): Promise<Read> {
  await home(page).waitFor()
  const first = { 设置: await readSettings(page), 挑错: await readReports(page), ...await readBook(page) }
  await click(page, /^练习和值守/)
  await ready(page, '.practice-card')
  const practice = await page.locator('.practice-best').allInnerTexts()
  await toHome(page)
  return brief({ ...first, 练习: practice, ...await readHalf(page), 又存了一遍: numbered(await savedIn(page)) }) as Read
}
/** 截图和录带很长，只记多长和哈希，一样要逐字相同 */
const brief = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, own: unknown) => (typeof own === 'string' && own.length > 1000 ? `${own.length} 字 ${createHash('sha256').update(own).digest('hex')}` : own))) as unknown
/** 每一趟的编号照当时的时刻起，等得久一点就不同。换成第几趟再比 */
function numbered(saved: Saved): Read {
  const { recent = [] } = valueOf(saved['itrain:v1:journal'] ?? '{}') as { readonly recent?: readonly { readonly id: string }[] }
  const plain = (text: string): string => recent.reduce((all, { id }, i) => all.replaceAll(`"id":"${id}"`, `"id":"第 ${i + 1} 趟"`).replace(new RegExp(`(:tape:)${id}$`), `$1第 ${i + 1} 趟`), text)
  return Object.fromEntries(Object.entries(saved).map(([key, text]) => [plain(key), valueOf(plain(text))]).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)))
}
const valueOf = (text: string): unknown => { try { return JSON.parse(text) as unknown } catch { return text } }

/** 存档里有哪些键、每个键装的是哪一类，数组里的合在一起。同一种存档两份构建存的应该一样 */
export function shapeOf(saved: Saved): string[] {
  const out = new Set<string>()
  const walk = (value: unknown, path: string): void => {
    if (Array.isArray(value)) { out.add(`${path}[]`); for (const own of value) walk(own, `${path}[]`) }
    else if (typeof value === 'object' && value !== null) for (const [key, own] of Object.entries(value)) walk(own, `${path}.${key}`)
    else out.add(`${path}: ${value === null ? 'null' : typeof value}`)
  }
  // 录带、比较的键里带着哪一趟的编号
  for (const [key, text] of Object.entries(saved)) walk(valueOf(text), key.replace(/(tape|mate):.*$/, '$1'))
  return [...out].sort()
}
