import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { frames, look, pick, pilot } from './metro.app.ts'
import { arriveInCab, click, useSite } from './metro-rides.app.ts'
import { saved, turnRound, watchTrip } from './metro-shift.app.ts'

// G4：把班真的开完。整班八趟中途关页两次再接着开，每趟回看两遍；全长的一个来回和环线一圈很久，要 SHIFT_LONG=1 才跑。生产构建、真 Chrome、只看页面。

const { visit, shoot, origin } = useSite(4235, 'itrain/evidence/G4/shots')
const isLong = process.env.SHIFT_LONG === '1'
const WAIT = { timeout: 44 * 60_000 }
const rowsOf = (page: Page): Promise<string[]> => page.locator('.shift-end tbody tr').allInnerTexts().then((rows) => rows.map((row) => row.replace(/\s+/g, ' ')))
const sumOf = (page: Page): Promise<string> => page.locator('.shift-end .duty-sum').innerText()
/** 照提示按，九成站准点，没有早发 */
async function isPunctual(page: Page): Promise<void> {
  for (const row of await rowsOf(page)) { const [, on = 0, called = 1] = (/(\d+)\/(\d+) 站/.exec(row) ?? []).map(Number); assert.ok(on >= called * 0.9, row) }
  assert.equal(await page.getByText(/没到点就发车/).count(), 0)
}
const say = (words: string): void => { console.log(`读数 ${words}`) }

async function openPick(page: Page): Promise<void> {
  await click(page, /^练习和值守/)
  await click(page, '上一个班')
  await arriveInCab(page)
}
async function beginShift(page: Page, rounds: number): Promise<void> {
  await page.getByLabel('这个班多长').selectOption(String(rounds))
  say(`选的是「${await page.getByLabel('这个班多长').locator('option:checked').innerText()}」`)
  await click(page, '开始上班')
  await page.waitForTimeout(60)
  await frames(page, 25)
}
/** 直接关掉这一页，不按暂停。另开一页，从首页接着开 */
async function closeAndReturn(page: Page, problems: string[], name: RegExp): Promise<Page> {
  const next = await page.context().newPage()
  next.setDefaultTimeout(6000)
  next.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  next.on('pageerror', (e) => problems.push(String(e)))
  await page.close({ runBeforeUnload: false })
  await next.goto(`${origin}/`)
  await frames(next, 5)
  assert.match(await next.locator('.start-resume').innerText(), name)
  await next.locator('.start-resume').click()
  await arriveInCab(next)
  await click(next, '继续')
  await frames(next, 3)
  return next
}

/** 从头到尾每两秒看一眼 */
async function replayOnce(page: Page, at: number): Promise<string[]> {
  await page.getByRole('button', { name: '回看这一趟' }).nth(at).click()
  for (let i = 0; i < 1500 && !await page.locator('.replay').count(); i++) { await page.waitForTimeout(10); await frames(page, 1, 20) }
  await page.locator('.replay').waitFor()
  await page.waitForTimeout(60)
  await frames(page, 3) // 按钮上的字要等画过一帧
  await click(page, '停住')
  const lastS = Number(await page.locator('.replay-time').getAttribute('max')), seen: string[] = []
  for (let s = 0; s <= lastS + 2; s += 2) {
    await page.locator('.replay-time').evaluate((node, to) => { (node as HTMLInputElement).value = String(to); node.dispatchEvent(new Event('input', { bubbles: true })) }, Math.min(s, lastS))
    await frames(page, 1)
    const { station, distanceM, kmh, handle } = await look(page)
    seen.push([await page.locator('.replay-at').innerText(), await page.locator('.replay .chart-reading').innerText(), station, distanceM, kmh, handle].join('|').replace(/\s+/g, ' '))
  }
  return seen
}

describe('把班开完', () => {
  test('整班八趟：第三趟改手动，开到一半关页再接着开，总成绩单；每趟回看两遍，读数一样', WAIT, async () => {
    const { page: first, end } = await visit(), problems: string[] = []
    let page = first
    await openPick(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '常熟路' })
    await click(page, '照平时的方式开')
    await beginShift(page, 4)
    for (let at = 1; at <= 8; at++) {
      const isByHand = at === 3
      const { message } = await look(page)
      assert.equal(/这一趟改由你手动开/.test(message), isByHand, `第 ${at} 趟：${message}`)
      if (isByHand) {
        await shoot(page, 'whole-a-第三趟手动')
        const isPassed = ({ station, kmh, distanceM }: { station: string; kmh: number; distanceM: number | null }): boolean => kmh > 30 && distanceM !== null && /徐家汇|常熟路/.test(station) && !station.includes('衡山路')
        const before = await pilot(page, isPassed)
        assert.equal((await saved(page))?.shift?.legs.length, 2)
        page = await closeAndReturn(page, problems, /一个班第 3\/8 趟，1 号线/)
        const now = await look(page)
        say(`第 3 趟关页前：${before.station}，还有 ${before.distanceM} 米，${before.kmh} km/h；接着开：${now.station}，还有 ${now.distanceM} 米，${now.kmh} km/h`)
        assert.equal(now.station, before.station, '从上一站关好门接着开')
        assert.match((await pilot(page, () => false)).dialog ?? '', /到了/)
      } else {
        const early: string[] = [] // 关页以前已经对过位的站
        if (at === 5) {
          const before = await watchTrip(page, ({ kmh, station }) => kmh > 30 && station.includes('常熟路'))
          early.push(...before.aligned)
          page = await closeAndReturn(page, problems, /一个班第 5\/8 趟，1 号线/)
          await shoot(page, 'whole-b-关页后接着开')
        }
        const { title, aligned: late, topKmh } = await watchTrip(page), aligned = [...early, ...late]
        assert.match(title, /到了/)
        assert.equal(aligned.length, 1, `第 ${at} 趟停短一站`)
        say(`第 ${at} 趟自动，停短的站：${aligned.join('、')}，最快 ${topKmh} km/h`)
      }
      await frames(page, 4)
      assert.equal((await rowsOf(page)).length, at)
      if (at === 8) break
      assert.match(await sumOf(page), new RegExp(`开到第 ${at} 趟，一共 8 趟`))
      await click(page, '折返，往回开')
      await turnRound(page)
      await frames(page, 25)
    }
    say(`整班 ${await sumOf(page)}；${(await rowsOf(page)).join('；')}`)
    assert.match(await sumOf(page), /总分 \d+/)
    assert.equal(await saved(page), null)
    await shoot(page, 'whole-c-总成绩单')

    await page.goto(`${origin}/`)
    await frames(page, 5)
    await click(page, /^司机手册/)
    for (let i = 0; i < 300 && !await page.locator('.book-lines').count(); i++) { await page.waitForTimeout(10); await frames(page, 1) }
    await click(page, '最近十趟')
    const replays = page.getByRole('button', { name: '回看这一趟' })
    assert.equal(await replays.count(), 8, '八趟都有录像')
    for (let at = 0; at < 8; at++) {
      const passes: string[][] = []
      for (const pass of [0, 1]) {
        passes.push(await replayOnce(page, at))
        if (at === 5 && pass === 1) await shoot(page, 'whole-d-回看')
        await click(page, '关掉回看')
        await page.locator('.book-trips').waitFor()
      }
      const [one = [], two = []] = passes
      assert.ok(one.length > 60 && new Set(one).size > 60, `只有 ${one.length} 格`)
      assert.deepEqual(two, one, `倒数第 ${at + 1} 趟两遍不一样`)
      assert.doesNotMatch(one.at(-1) ?? '', /没有开到/)
      say(`回看倒数第 ${at + 1} 趟：两遍各 ${one.length} 格，全部相同；最后一格 ${one.at(-1) ?? ''}`)
    }
    assert.deepEqual(problems, [])
    await end()
  })

  test('1 号线全程一个来回：照平时的方式开，折返，总成绩单', { ...WAIT, skip: isLong ? false : '很久，SHIFT_LONG=1 才跑' }, async () => {
    const { page, end } = await visit()
    await openPick(page)
    await pick(page, { line: '1 号线', route: '莘庄 → 富锦路' })
    await click(page, '照平时的方式开')
    await beginShift(page, 1)
    for (const at of [1, 2]) {
      const { title, aligned, topKmh } = await watchTrip(page)
      assert.match(title, at === 1 ? /富锦路到了/ : /莘庄到了/)
      assert.equal(aligned.length, 1)
      say(`1 号线第 ${at} 趟：${title}，停短的站 ${aligned.join('、')}，最快 ${topKmh} km/h`)
      await frames(page, 4)
      await shoot(page, `long-a-一号线第${at}趟`)
      await isPunctual(page)
      if (at === 1) {
        await click(page, '折返，往回开')
        await turnRound(page)
        await frames(page, 25)
      }
    }
    say(`1 号线 ${await sumOf(page)}；${(await rowsOf(page)).join('；')}`)
    assert.match(await sumOf(page), /总分 \d+/)
    assert.equal(await saved(page), null)
    await end()
  })

  test('4 号线环线：短班一圈有总分；半班开完一圈接着绕下一圈', { ...WAIT, skip: isLong ? false : '很久，SHIFT_LONG=1 才跑' }, async () => {
    for (const rounds of [1, 2]) {
      const { page, end } = await visit()
      await openPick(page)
      await pick(page, { line: '4 号线' })
      await click(page, '照平时的方式开')
      await beginShift(page, rounds)
      const { title, aligned, topKmh } = await watchTrip(page)
      assert.equal(aligned.length, 1)
      await frames(page, 4)
      say(`4 号线 ${rounds} 圈的班，第一圈：${title}，停短的站 ${aligned.join('、')}，最快 ${topKmh} km/h；${await sumOf(page)}；${(await rowsOf(page)).join('；')}`)
      await shoot(page, `long-b-环线${rounds}圈`)
      await isPunctual(page)
      if (rounds === 1) {
        assert.match(await sumOf(page), /总分 \d+/)
        assert.equal(await page.getByRole('button', { name: /下一圈/ }).count(), 0)
        assert.equal(await saved(page), null)
      } else {
        assert.match(await sumOf(page), /开到第 1 趟，一共 2 趟/)
        const from = (await saved(page))?.shift?.legs.length
        assert.equal(from, 1)
        await click(page, /下一圈/)
        await page.waitForTimeout(60)
        await frames(page, 25)
        let stops = 0, last = ''
        await watchTrip(page, ({ station, kmh }) => {
          if (kmh > 30 && station !== last) { last = station; stops++ }
          return stops === 3
        })
        say(`第二圈开到了${last}`)
        await shoot(page, 'long-c-环线第二圈')
      }
      await end()
    }
  })
})
