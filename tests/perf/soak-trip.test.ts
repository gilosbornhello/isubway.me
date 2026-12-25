import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { look, waitFor } from '../e2e/loop.pilot.ts'
import { begin, chooseQuality, openPage } from './ride.ts'
import { canRecord, checkCounts, checkQuality, driveTrip, isAtSecond, noCounts } from './soak-trip.ts'

// 耐久的判定自己先要靠得住：在正式页面上故意弄出错来，看它认不认得，会不会照样算一趟。

let server: PreviewServer | undefined, browser: Browser | undefined
before(async () => {
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
async function open(quality: '中' | '高' = '中'): Promise<Page> {
  assert.ok(browser)
  const { page } = await openPage(browser)
  await begin(page)
  await chooseQuality(page, quality)
  return page
}

test('档位不是中档：一趟都不算', async () => {
  const page = await open('高'), counts = noCounts()
  await assert.rejects(checkQuality(page, counts), /画质不是中档/)
  await assert.rejects(driveTrip(page, counts), /已暂停/, '暂停页还开着就往下走了')
  assert.deepEqual(counts, noCounts())
  await page.context().close()
})

test('半路冒出暂停页、车一直走不动：都失败，不算开完', async () => {
  const paused = await open(), counts = noCounts(), startedMs = Date.now()
  let isDone = false
  // 车动了以后从外面按暂停，和切走窗口、误按一样
  const interrupt = waitFor(paused, ({ kmh }) => kmh > 5, '车动起来', 60_000).then(() => paused.keyboard.press('Escape')).then(() => { isDone = true })
  await assert.rejects(driveTrip(paused, counts), /中途弹出「已暂停」/)
  await interrupt
  assert.ok(isDone && Date.now() - startedMs < 60_000)
  assert.equal((await look(paused)).dialog, '已暂停')
  assert.deepEqual([counts.arrivals, counts.finishes], [0, 0])
  await paused.context().close()

  const stuck = await open(), none = noCounts()
  await assert.rejects(driveTrip(stuck, none, { legS: 3 }), /秒内没有到/)
  assert.deepEqual([none.arrivals, none.finishes], [0, 0])
  await stuck.context().close()
})

test('好好开完一趟：到两站、看左侧、去全城、走到结算，每样次数正好，停回徐家汇', async (t) => {
  const page = await open(), counts = noCounts(), startedMs = Date.now()
  let records = 0, nextMs = Date.now() + 10_000
  await driveTrip(page, counts, { every: { isDue: () => Date.now() >= nextMs, run: async () => { records++; nextMs = Date.now() + 10_000 } } })
  t.diagnostic(`用了 ${((Date.now() - startedMs) / 1000).toFixed(0)} 秒，中间插进来记了 ${records} 次；${JSON.stringify(counts)}`)
  checkCounts(counts, 1)
  assert.ok(records >= 5)
  assert.equal((await look(page)).station, '停在徐家汇')
  await page.context().close()
})

test('进站制动、刚停下还没开门时不插进来记账，离站还远或开着门才记', () => {
  const seen = { station: '', kmh: 60, distanceM: 1200, handle: 0, message: '', lamps: ['门关好'], canClose: false, dialog: null }
  assert.ok(canRecord(seen) && canRecord({ ...seen, kmh: 0, distanceM: 0, lamps: ['停准'] }))
  assert.ok(![{ ...seen, distanceM: 450 }, { ...seen, distanceM: null }, { ...seen, kmh: 0, distanceM: 0.1 }, { ...seen, dialog: '已暂停' }].some(canRecord))
})

test('到没到衡山路看车站和车门，提示换成别的话也认得；门没开不算', () => {
  const seen = { station: '停在衡山路', kmh: 0, distanceM: 0, handle: 0, message: '停站时间到了。按 R 关门。', lamps: ['停准'], canClose: true, dialog: null }
  assert.ok(isAtSecond(seen))
  assert.ok(![{ ...seen, lamps: ['停准', '门关好'] }, { ...seen, station: '下一站衡山路' }, { ...seen, dialog: '已暂停' }].some(isAtSecond))
})

test('次数和趟数对不上就失败；没开完一趟也过不了', () => {
  const twice = { arrivals: 4, sideViews: 2, cityTours: 2, finishes: 2, qualityChecks: 2 }
  checkCounts(twice, 2)
  assert.throws(() => checkCounts(twice, 3))
  for (const key of ['arrivals', 'sideViews', 'cityTours', 'finishes', 'qualityChecks'] as const) assert.throws(() => checkCounts({ ...twice, [key]: twice[key] - 1 }, 2), new RegExp(key))
})
