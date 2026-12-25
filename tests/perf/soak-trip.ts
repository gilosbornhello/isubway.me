import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { look, waitFor, type Seen } from '../e2e/loop.pilot.ts'
import { driveUntil } from './ride.ts'

// 耐久里的一趟，每一步都要看到该有的样子才往下走。弹出别的对话框、档位不对、卡住走不完，都当场失败，不算一趟。

/** 开完三站的结算页，标题和别的对话框都不同 */
export const FINISHED = '徐家汇 → 常熟路'
export interface Counts { arrivals: number; sideViews: number; cityTours: number; finishes: number; qualityChecks: number }
export const noCounts = (): Counts => ({ arrivals: 0, sideViews: 0, cityTours: 0, finishes: 0, qualityChecks: 0 })
/** 每趟该有几次：到两站、看一次左侧、去一次全城、走到结算一次、核对一次画质 */
export const EACH_TRIP: Readonly<Counts> = { arrivals: 2, sideViews: 1, cityTours: 1, finishes: 1, qualityChecks: 1 }

/** 隔一阵要记一笔时插进来，不打断开车 */
export interface Every { isDue(): boolean; run(): Promise<void> }
const NEVER: Every = { isDue: () => false, run: async () => undefined }

const calm = ({ dialog }: Seen) => assert.equal(dialog, null, `中途弹出「${dialog}」`)
const until = async (page: Page, condition: () => Promise<boolean>, what: string, timeoutMs = 30_000): Promise<void> => {
  for (const deadline = Date.now() + timeoutMs; !await condition();) {
    calm(await look(page))
    assert.ok(Date.now() < deadline, `等不到${what}`)
    await page.waitForTimeout(100)
  }
}
const has = (page: Page, selector: string) => async () => await page.locator(selector).count() > 0

/** 开暂停页看选中的是不是中档，看完接着开 */
export async function checkQuality(page: Page, counts: Counts): Promise<void> {
  calm(await look(page))
  await page.keyboard.press('Escape')
  await waitFor(page, ({ dialog }) => dialog === '已暂停', '暂停页')
  assert.ok(await page.getByRole('radio', { name: '中', exact: true }).isChecked(), '画质不是中档')
  await page.getByRole('button', { name: '继续' }).click()
  await waitFor(page, ({ dialog }) => dialog === null, '继续')
  counts.qualityChecks++
}
/** 停站时看一眼左侧站台再转回来 */
async function lookLeft(page: Page, counts: Counts): Promise<void> {
  await page.keyboard.press('KeyC')
  await until(page, has(page, '.hud-desk.is-aside'), '左侧视角')
  await page.waitForTimeout(3000)
  assert.ok(await has(page, '.hud-desk.is-aside')(), '左侧视角自己退出了')
  await page.keyboard.press('KeyC')
  await until(page, has(page, '.hud-desk:not(.is-aside):not(.is-outside)'), '回到前方')
  counts.sideViews++
}
/** 一路拉到看见全城，再回到驾驶室 */
export async function tourCity(page: Page, counts: Counts): Promise<void> {
  const slider = page.locator('.zoom').getByRole('slider'), reach = async (goal: (value: number) => boolean) => goal(Number(await slider.getAttribute('aria-valuenow')))
  // 坐在驾驶室里只有滑杆，到了车外才有「看全城」
  const box = await slider.boundingBox()
  assert.ok(box, '没有滑杆')
  await slider.click({ position: { x: box.width / 2, y: box.height * 0.7 } })
  await until(page, has(page, '.zoom.is-outside[data-state=ready]'), '到车外', 60_000)
  await page.getByRole('button', { name: '看全城' }).click()
  await until(page, () => reach((value) => value >= 99), '拉到全上海')
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: /回驾驶室/ }).click()
  await until(page, async () => await has(page, '.zoom:not(.is-outside)')() && await has(page, '.hud-desk:not(.is-outside)')() && await reach((value) => value === 0), '回到驾驶室')
  counts.cityTours++
}

/**
 * 记一笔期间没人动手柄，记完司机从头判断，不记得自己正在制动。所以只在离站还远或开着门时记：
 * 刚停下、门还没开时插进来，司机会以为该起步，推满牵引冲过站。满速制动要 400 多米
 */
const RECORD_BEYOND_M = 700
export const canRecord = ({ dialog, lamps, distanceM }: Seen): boolean => dialog === null && (!lamps.includes('门关好') || (distanceM !== null && distanceM > RECORD_BEYOND_M))

/** 停在衡山路、门开了。「衡山路到了」那句只留几秒，晚点时很快换成催关门，认它会错过 */
export const isAtSecond = ({ dialog, station, lamps }: Seen): boolean => dialog === null && station === '停在衡山路' && !lamps.includes('门关好')

async function driveTo(page: Page, isThere: (seen: Seen) => boolean, every: Every, timeoutS: number): Promise<void> {
  const deadline = Date.now() + timeoutS * 1000
  for (;;) {
    const seen = await driveUntil(page, (now) => isThere(now) || (canRecord(now) && every.isDue()), { timeoutS: Math.max(1, (deadline - Date.now()) / 1000) })
    if (isThere(seen)) return
    await every.run()
  }
}

export interface TripOptions { readonly every?: Every; /** 一个区间最多开这么久，再久就是卡住了 */ readonly legS?: number }
/** 从徐家汇停着开始，开到结算，再点从头再开，停回徐家汇 */
export async function driveTrip(page: Page, counts: Counts, { every = NEVER, legS = 240 }: TripOptions = {}): Promise<void> {
  const first = await waitFor(page, ({ station, dialog }) => dialog !== null || station === '停在徐家汇', '停在徐家汇')
  calm(first)
  await checkQuality(page, counts)
  await driveTo(page, isAtSecond, every, legS)
  counts.arrivals++
  await lookLeft(page, counts)
  await tourCity(page, counts)
  // 终点站停准就直接结算。别的对话框由 driveUntil 当场判失败，走到这里的只能是这一页
  await driveTo(page, ({ dialog }) => dialog === FINISHED, every, legS)
  assert.match(await page.locator('dialog .result-total').innerText(), /\d/, '结算页没有分数')
  const stops = await page.locator('dialog .result-items').innerText()
  for (const station of ['衡山路', '常熟路']) assert.match(stops, new RegExp(`${station} .*\\d`), `结算里没有${station}的停车成绩`)
  counts.arrivals++
  counts.finishes++
  await page.getByRole('button', { name: '从头再开' }).click()
  await waitFor(page, ({ station, dialog: open }) => open === null && station === '停在徐家汇', '从头再开')
}

/** 每样都要正好是趟数的倍数，少一次多一次都不行 */
export function checkCounts(counts: Counts, trips: number): void {
  for (const key of Object.keys(EACH_TRIP) as (keyof Counts)[]) assert.equal(counts[key], EACH_TRIP[key] * trips, `${trips} 趟里 ${key} 是 ${counts[key]} 次`)
}
