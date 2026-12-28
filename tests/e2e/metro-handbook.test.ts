import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright'
import { EMPTY_JOURNAL, networkSections } from '../../src/app/journal.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { begin, enterMetro, frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'

// G1：司机手册点亮区间、从图上点一段去开、回看。生产构建、真 Chrome、只看页面。

const { visit, shoot } = useSite(4188, 'itrain/evidence/G1/shots')
const read = async (page: Page, selector: string): Promise<string> => await page.locator(selector).first().textContent() ?? ''
async function openBook(page: Page): Promise<void> {
  await click(page, /^司机手册/)
  for (let i = 0; i < 300 && !await page.locator('.book-lines').count(); i++) { await page.waitForTimeout(10); await frames(page, 1) }
  await page.locator('.book-lines').waitFor()
}
/** 脚本真的要读，录像真的要算 */
async function toReplay(page: Page): Promise<void> {
  for (let i = 0; i < 300 && !await page.locator('.replay').count(); i++) { await page.waitForTimeout(10); await frames(page, 1, 20) }
  await page.locator('.replay').waitFor()
  await page.waitForTimeout(60)
  await frames(page, 20)
}
const seek = async (page: Page, seconds: number): Promise<void> => {
  await page.locator('.replay-time').evaluate((node, to) => { (node as HTMLInputElement).value = String(to); node.dispatchEvent(new Event('input', { bubbles: true })) }, seconds)
  await frames(page, 6)
}

describe('司机手册', () => {
  test('开过一段就亮，能回看、能拖时间，从图上点一段去开；导出和删除', async () => {
    const { page, end } = await visit()
    await openBook(page)
    const all = Number((await read(page, '.book-card strong')).match(/点亮 0\/(\d+) 段/)?.[1])
    assert.ok(all > 400, `${all} 段`)
    await shoot(page, 'a-手册空白')
    await click(page, '返回首页')

    await enterMetro(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '衡山路', to: '常熟路' })
    await begin(page)
    const over = await pilot(page, () => false)
    assert.match(over.dialog ?? '', /常熟路到了/)
    await frames(page, 4)
    await click(page, '回看这一趟')
    await toReplay(page)
    await shoot(page, 'b-回看车外')
    await seek(page, 60)
    const speed = await read(page, '.replay .chart-reading strong')
    await seek(page, 5)
    assert.notEqual(await read(page, '.replay .chart-reading strong'), speed, '曲线上的游标跟着走')
    await click(page, '停住')
    const last = Number(await page.locator('.replay-time').getAttribute('max'))
    await seek(page, last - 16)
    await click(page, '站台')
    await frames(page, 20)
    await shoot(page, 'c-回看站台')
    await click(page, '驾驶室')
    await frames(page, 30)
    await shoot(page, 'd-回看驾驶室')
    await click(page, '关掉回看')
    await frames(page, 4)
    assert.match((await look(page)).dialog ?? '', /常熟路到了/)
    await click(page, '返回首页')

    await openBook(page)
    assert.match(await read(page, '.book-card strong'), new RegExp(`点亮 1/${all} 段`))
    await click(page, /^1 号线，点亮 1 段/)
    await frames(page, 2)
    await page.locator('.book-section[data-state="lit"]').click()
    assert.match(await read(page, '.book-card'), /开过 1 次/)
    await shoot(page, 'e-手册点亮')
    await click(page, '最近十趟')
    await click(page, '看曲线')
    await shoot(page, 'f-最近十趟')
    await click(page, '各线成绩')
    await shoot(page, 'g-各线成绩')
    await click(page, '开过的车')
    assert.equal(await page.locator('.book-trains .is-driven').count(), 1)
    await shoot(page, 'h-开过的车')
    const saving = page.waitForEvent('download')
    await click(page, '导出 JSON')
    assert.equal((await saving).suggestedFilename(), 'itrain-handbook.json')

    await click(page, '最近十趟')
    await click(page, '回看这一趟')
    // 从手册来的没有驾驶这一步：城市搭好就是回看
    for (let i = 0; i < 1500 && !await page.locator('.replay').count(); i++) { await page.waitForTimeout(10); await page.clock.fastForward(20) }
    await toReplay(page)
    await shoot(page, 'k-从手册回看')
    await click(page, '关掉回看')
    await page.locator('.book-trips').waitFor()

    // 图上点一段：指着画出来的那条线，不是清单
    await click(page, '点亮全网')
    await click(page, /^浦江线，/)
    const spot = await page.locator('.map-hit[data-id^="pujiang/"]').first().evaluate((node) => { const path = node as SVGPathElement, at = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM() ?? undefined); return { x: at.x, y: at.y } })
    await page.mouse.click(spot.x, spot.y)
    await page.locator('.book-go button').first().click()
    await arriveInCab(page)
    assert.match(await read(page, '.atlas-title'), /浦江线/)
    assert.match(await read(page, '.metro-summary'), /1 站|2 站/)
    await click(page, '返回首页')
    await openBook(page)
    await click(page, '删掉手册')
    await click(page, '再点一次就删')
    assert.match(await read(page, '.book-card strong'), new RegExp(`点亮 0/${all} 段`))
    await end()
  })

  test('录像放满了：旧的不动，说明白，点了才删最旧的；清除本机数据以后手册和录带都没了', async () => {
    const { page, end } = await visit(), tapes = () => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('itrain:v1:tape:')).sort())
    const drive = async () => { await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '衡山路', to: '常熟路' }); await begin(page); assert.match((await pilot(page, () => false)).dialog ?? '', /常熟路到了/) }
    await enterMetro(page)
    await drive()
    assert.equal(await page.locator('.duty-unsaved').count(), 0)
    const [old = ''] = await tapes()
    await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ key: 'k', text: 'f'.repeat(1_200_000), hash: 'h' })), old)
    await click(page, '回全网选线')
    await frames(page, 4)
    await drive()
    assert.match(await read(page, '.duty-unsaved'), /放满了.*都在/)
    assert.deepEqual(await tapes(), [old], '没有问过就删了')
    await shoot(page, 'l-录像放满')
    await click(page, /^删掉最旧的录像/)
    assert.match(await read(page, '.duty-unsaved'), /存下了/)
    const left = await tapes()
    assert.ok(left.length === 1 && left[0] !== old, left.join())
    await click(page, '返回首页')
    await page.evaluate(() => { localStorage.setItem('itrain:v1:tape:zz', '{}'); localStorage.setItem('itrain:v1:duty', '{}'); localStorage.setItem('other', '1') })
    await click(page, '设置')
    await click(page, '清除本机数据')
    await Promise.all([page.waitForEvent('load'), click(page, '确定全部删掉')])
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => /journal|tape|duty|other/.test(key))), ['other'])
    await end()
  })

  test('小屏放得下', async () => {
    const { page, end } = await visit('', { size: { width: 844, height: 390 } })
    await shoot(page, 'i-小屏首页')
    await openBook(page)
    await shoot(page, 'j-小屏手册')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    await end()
  })

  test('城市护照：开完的线有章，没开完的能去看差哪几段，手机横屏不出格', async () => {
    const network = JSON.parse(readFileSync('data/shanghai/network.json', 'utf8')) as ShanghaiNetwork, sections = networkSections(network.routes, ['1', 'pujiang'])
    const lit = Object.fromEntries([...sections.values()].flat().slice(1).map((key) => [key, 1])), saved = JSON.stringify({ ...EMPTY_JOURNAL, lit })
    const { page, end } = await visit('', { prepare: (own) => own.addInitScript((journal) => { localStorage.setItem('itrain:v1:journal', journal); localStorage.setItem('itrain:v1:shenzhen:stamps', JSON.stringify({ of: 17, lines: { 1: { kind: 'own', name: '1 号线', colour: '#00a040', stations: 30, on: '2026-12-25' } } })) }, saved) })
    await openBook(page)
    await click(page, '城市护照')
    assert.equal(await page.locator('.book-stamps .is-driven').count(), 1)
    assert.match(await read(page, '.book-count'), /上海 1\/20.*一共盖了 2 个章/)
    assert.match(await read(page, '.book-trips'), /深圳 1\/17/)
    await shoot(page, 'l-城市护照')
    for (const size of [{ width: 844, height: 390 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size)
      assert.equal(await page.locator('.book').evaluate((node) => node.scrollWidth <= node.clientWidth && [...node.querySelectorAll('.book-tab, .book-exit')].every((key) => { const box = key.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth })), true, `${size.width}`)
      if (size.width === 844) await shoot(page, 'm-城市护照-手机')
    }
    await page.locator('.book-stamps li', { hasText: '还差 1 段' }).getByRole('button', { name: '1 号线，看差哪几段', exact: true }).click()
    assert.equal(await page.locator('.book-section:not([data-state="lit"])').count(), 1)
    await end()
  })

  test('纽约 4、5 号线同一股轨道：开完 4 号线，手册只亮 4 号线，护照只盖 4 号线，5 号线照样差全部', async () => {
    const network = JSON.parse(readFileSync('data/newyork/network.json', 'utf8')) as ShanghaiNetwork, sections = networkSections(network.routes, ['4', '5'])
    const saved = JSON.stringify({ ...EMPTY_JOURNAL, lit: Object.fromEntries((sections.get('4') ?? []).map((key) => [key, 1])) }), all = sections.get('5')?.length ?? 0
    const { page, end } = await visit('?city=newyork', { prepare: (own) => own.addInitScript((journal) => { localStorage.setItem('itrain:v1:newyork:journal', journal) }, saved) })
    await openBook(page)
    await click(page, '城市护照')
    assert.equal(await page.locator('.book-stamps .is-driven').count(), 1)
    assert.match(await page.locator('.book-stamps .is-driven').innerText(), /^4\s*亲手开完/)
    await page.locator('.book-stamps li', { hasText: /^5\D/ }).getByRole('button').click()
    assert.deepEqual([await page.locator('.book-section').count(), await page.locator('.book-section[data-state="lit"]').count()], [all, 0])
    await end()
  })

  test('首页：去过的城写盖了几个章、能开几条线，没去过的不写；读屏也说得出', async () => {
    const stamps = JSON.stringify({ of: 14, lines: { ginza: { kind: 'own', name: '银座线', colour: '#f39700', stations: 19, on: '2026-12-25' } } })
    const { page, end } = await visit('?city=tokyo', { prepare: (page) => page.addInitScript((own) => { localStorage.setItem('itrain:v1:tokyo:stamps', own) }, stamps) })
    const key = page.locator('.home-city')
    await key.waitFor()
    assert.match(await key.innerText(), /东京\s*1\/14/)
    assert.equal(await key.getAttribute('aria-label'), '换城市，现在是东京，14 条线盖了 1 个章')
    await shoot(page, 'n-首页章数')
    await key.click()
    assert.deepEqual((await page.locator('.city-key small').allInnerTexts()).map((own) => own.trim()), ['1/14'])
    assert.equal(await page.getByRole('button', { name: '东京', exact: true }).getAttribute('aria-description'), '14 条线盖了 1 个章')
    await shoot(page, 'n-选城章数')
    await end()
  })
})
