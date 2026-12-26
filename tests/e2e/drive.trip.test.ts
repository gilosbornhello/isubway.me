import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { after, before, test, type TestContext } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { createSim, type Snapshot } from '../../src/core/index.ts'
import { createDriver, drive, IDLE, line, options, vehicle, type Driver } from '../helpers/autodriver.ts'
import { DESKTOP, shoot, shotPath } from './drive.layout.ts'
import { soundOf, SILENT_MOMENT } from '../../src/audio/params.ts'
import { needleAngle } from '../../src/world/gauges.ts'
import { createRide, detune, hear, judgeTone, LISTENER, readNeedles, type Ride } from './drive.trip.ts'
import { look, untilCab, waitFor } from './loop.pilot.ts'

// T08 整体验收：生产构建、默认页面，照 docs/05 的 F01–F11、X01–X04、X07 真的开。
// 前两趟的时钟由测试推，页面仍然处理每一次按键、每一步和每一帧；重开 20 次用真实时间。

const ORIGIN = 'http://127.0.0.1:4183'
const STEP = 'step9'
let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  server = await preview()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

async function open(t: TestContext) {
  assert.ok(browser)
  const context = await browser.newContext({ viewport: DESKTOP })
  const page = await context.newPage()
  t.diagnostic(`Chrome ${browser.version()}，无头，${DESKTOP.width}×${DESKTOP.height}，像素比 ${await page.evaluate('devicePixelRatio')}`)
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (r) => { if (!r.url().startsWith(`${ORIGIN}/`)) problems.push(`外部请求 ${r.url()}`) })
  return { context, page, problems }
}
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

/** 时钟停住后点「开始驾驶」，默认就是正式司机 */
async function startRide(page: Page): Promise<Ride> {
  await page.clock.install({ time: 0 })
  await page.goto(ORIGIN)
  await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
  await page.clock.pauseAt(60_000)
  await click(page, '开始驾驶')
  await untilCab(page)
  const ride = createRide(page)
  await ride.frame()
  return ride
}
async function shootBothSizes(page: Page, name: string): Promise<void> {
  for (const size of [{ width: 1024, height: 640 }, DESKTOP]) {
    await page.setViewportSize(size)
    await page.waitForTimeout(150)
    await shoot(page, `${name}-${size.width}x${size.height}`, STEP)
  }
}
/** 这时候电机和逆变器该发的音，照产品的算式。只在牵引时用，电制动时逆变器低一半 */
const tonesOf = ({ train }: Snapshot) => soundOf({ ...SILENT_MOMENT, speedMs: train.v })
const message = async (page: Page) => (await look(page)).message
/** 三维表上的两根针指着现在的车速和限速。从画面像素量，1 度不到半个 km/h */
async function checkNeedles(page: Page, { train, atc }: Snapshot): Promise<{ readonly speed: number; readonly limit: number }> {
  const seen = await readNeedles(page), wanted = { speed: needleAngle(train.v * 3.6) * 180 / Math.PI, limit: needleAngle(atc.codeKmh) * 180 / Math.PI }
  assert.ok(Math.abs(seen.speed - wanted.speed) <= 1 && Math.abs(seen.limit - wanted.limit) <= 1, `画面上 ${JSON.stringify(seen)}，应为 ${JSON.stringify(wanted)}`)
  return seen
}
/** 结算页五项和总分 */
async function readScore(page: Page) {
  const items = (await page.locator('.result-points').allInnerTexts()).map((text) => Number.parseInt(text, 10))
  const total = Number.parseInt(await page.locator('.result-total').innerText(), 10)
  return { items, total, words: await page.locator('dialog[open]').innerText() }
}

const isStopped = ({ phase }: Snapshot) => phase === 'stopped'
const isOver = ({ phase }: Snapshot) => phase === 'finished' || phase === 'failed'
const within = (metres: number) => ({ phase, stop }: Snapshot) => phase === 'running' && stop.distanceM < metres
/** 只用牵引和惰行守着一个速度 */
const cruiseAt = (kmh: number): Driver => ({ train }) => ({ ...IDLE, handle: Math.max(0, Math.min(1000, Math.round((kmh - train.v * 3.6) * 8) * 50)) })

test('听声音的判法抓得住错：电机或逆变器的音调改歪了就判错，还原又过', async (t) => {
  const { context, page, problems } = await open(t)
  await page.addInitScript({ content: LISTENER })
  const ride = await startRide(page)
  await ride.key('close')
  await ride.drive(() => IDLE, ({ doors }) => doors.locked)
  await page.waitForTimeout(4000) // 关门提示音的余响散掉
  await ride.setHandle(100)
  for (const speedMs of [4, 12]) {
    await ride.drive(() => ({ ...IDLE, handle: 1000 }), ({ train }) => train.v > speedMs)
    const tones = tonesOf(ride.now()), judge = async (name: string) => {
      const judged = judgeTone(await hear(page), tones)
      t.diagnostic(`${speedMs} m/s ${name}：最响的是${judged.loudest}，高出两侧：基频 ${judged.motorOverDb.toFixed(1)}、逆变器 ${judged.inverterOverDb.toFixed(1)} dB；${judged.faults.join('；') || '没有错'}`)
      return judged.faults
    }
    assert.deepEqual(await judge('原样'), [])
    for (const cents of [-500, 500]) {
      await detune(page, { kind: 'motor' }, cents)
      assert.notDeepEqual(await judge(`电机改 ${cents} 音分`), [])
      await detune(page, { kind: 'motor' }, 0)
    }
    for (const cents of [-200, 200]) {
      await detune(page, { kind: 'inverter', hz: tones.inverterHz }, cents)
      assert.notDeepEqual(await judge(`逆变器改 ${cents} 音分`), [])
      await detune(page, { kind: 'inverter', hz: tones.inverterHz }, 0)
    }
    assert.deepEqual(await judge('还原'), [])
  }
  assert.deepEqual(problems, [])
  await context.close()
})

test('F01–F05、F07–F11：正式司机从徐家汇开到常熟路，两站停准，重开后段', async (t) => {
  const { context, page, problems } = await open(t)
  await page.addInitScript({ content: LISTENER })
  const ride = await startRide(page)

  // F01
  const first = await ride.check()
  assert.deepEqual([first.station, first.kmh, first.lamps.includes('门关好'), first.message], ['停在徐家汇', 0, false, '按 R 关门。'])
  await shootBothSizes(page, 'start')
  // F02
  await ride.setHandle(20)
  await ride.wait(2)
  const pushed = await ride.check()
  assert.deepEqual([pushed.kmh, pushed.lamps.includes('门关好'), pushed.message], [0, false, '门没关好，车不会动。按 R 关门。'])
  await ride.key('neutral')
  // F03
  await ride.key('close')
  await ride.drive(() => IDLE, ({ doors }) => doors.locked)
  assert.ok((await look(page)).lamps.includes('门关好'))
  await page.waitForTimeout(4000) // 关门提示音的余响散掉。时钟停着，声音照常走
  const still = await hear(page), parkedNeedle = (await checkNeedles(page, ride.now())).speed
  await ride.setHandle(100)
  await ride.drive(() => ({ ...IDLE, handle: 1000 }), ({ train }) => train.v > 4)
  await shoot(page, 'depart', STEP)
  const slow = await hear(page), slowTones = tonesOf(ride.now()), slowJudged = judgeTone(slow, slowTones), slowKmh = (await ride.check()).kmh
  const slowNeedle = (await checkNeedles(page, ride.now())).speed
  assert.ok(slowNeedle > parkedNeedle + 20, '黄针动了')
  await ride.drive(() => ({ ...IDLE, handle: 1000 }), ({ train }) => train.v > 12)
  assert.ok((await checkNeedles(page, ride.now())).speed > slowNeedle + 20, '黄针接着升')
  const fast = await hear(page), fastTones = tonesOf(ride.now()), fastJudged = judgeTone(fast, fastTones), fastKmh = (await ride.check()).kmh
  t.diagnostic(`声音：停着 ${still.rms.toFixed(5)}；${slowKmh} km/h ${slow.rms.toFixed(4)}，最响 ${slow.toneHz.toFixed(1)} Hz（${slowJudged.loudest}），电机基频 ${slowTones.motorHz.toFixed(1)} 高出两侧 ${slowJudged.motorOverDb.toFixed(1)} dB，逆变器 ${slowTones.inverterHz.toFixed(1)} 高出 ${slowJudged.inverterOverDb.toFixed(1)}；${fastKmh} km/h ${fast.rms.toFixed(4)}，最响 ${fast.toneHz.toFixed(1)} Hz（${fastJudged.loudest}），基频 ${fastTones.motorHz.toFixed(1)} 高出两侧 ${fastJudged.motorOverDb.toFixed(1)} dB，逆变器 ${fastTones.inverterHz.toFixed(1)} 高出 ${fastJudged.inverterOverDb.toFixed(1)}；一格 ${fast.binHz.toFixed(2)} Hz`)
  // 站里留着一点底噪，停着不是全静
  assert.ok(20 * Math.log10(slow.rms / still.rms) >= 30, '停着至少比开动时轻 30 dB')
  assert.ok(slow.rms > 0.01 && fast.rms > slow.rms, '声音和黄针一起升')
  assert.deepEqual([slowJudged.faults, fastJudged.faults], [[], []])
  assert.ok(fastTones.motorHz > slowTones.motorHz && fast.toneHz > slow.toneHz, '音高和黄针一起升')

  // F04
  await ride.drive(() => ({ ...IDLE, handle: 1000 }), ({ train }) => train.v * 3.6 > 79)
  assert.ok(!(await ride.check()).lamps.includes('超速'))
  await ride.drive(() => ({ ...IDLE, handle: 1000 }), ({ atc }) => atc.overspeed, 20)
  assert.ok((await ride.check()).lamps.includes('超速'), '超过的那一步灯就亮')
  await ride.frame(20)
  const over = await ride.check()
  assert.deepEqual([over.lamps.includes('超速'), over.handle, over.message], [true, 100, '超速，正在自动制动。按 X 回零。'])
  await shoot(page, 'overspeed', STEP)
  // 牵引先平顺地退掉，制动才上来。手柄始终没动，制动灯亮就是自动制动
  let topKmh = 0, hasBraked = false
  while (ride.now().atc.overspeed) {
    await ride.frame(20)
    topKmh = Math.max(topKmh, ride.now().train.v * 3.6)
    const { lamps } = await ride.check()
    hasBraked ||= lamps.includes('制动')
  }
  assert.ok(hasBraked, '自动制动了')
  const eased = await ride.check()
  t.diagnostic(`超速：最高 ${topKmh.toFixed(2)} km/h，灯灭时 ${(ride.now().train.v * 3.6).toFixed(2)}`)
  assert.ok(!eased.lamps.includes('超速') && eased.kmh <= 80)
  // F05：手柄一直在 +100%，车只会越来越慢
  const speeds = [eased.kmh]
  for (let i = 0; i < 5; i++) {
    await ride.wait(1)
    speeds.push((await ride.check()).kmh)
  }
  const waiting = await ride.check()
  assert.ok(waiting.handle === 100 && speeds.every((kmh, i) => i === 0 || kmh <= (speeds[i - 1] ?? 0)) && waiting.kmh < eased.kmh, speeds.join(' '))
  assert.equal(waiting.message, '车速已降下来。先按 X 回零，再按住 W 牵引。')
  await ride.key('neutral')
  await ride.frame()
  await ride.setHandle(-50) // 这里是下坡，先降几公里，免得一推又超速
  await ride.wait(4)
  await ride.key('neutral')
  await ride.wait(1)
  const lowered = await ride.check()
  await ride.setHandle(100)
  await ride.wait(3)
  assert.ok((await ride.check()).kmh > lowered.kmh, '回零后牵引恢复')

  // F07
  const driver = createDriver()
  await ride.drive(driver, within(60))
  await shoot(page, 'arriving', STEP)
  await ride.drive(driver, isStopped)
  await checkAligned(page, '停在衡山路')
  // F08
  await ride.key('openRight')
  await ride.wait(4)
  const refused = await ride.check()
  assert.deepEqual([refused.message, refused.lamps.includes('门关好')], ['站台在左侧。', true], '门没开')
  // F09
  await ride.key('openLeft')
  await ride.drive(() => IDLE, ({ phase }) => phase === 'dwell')
  await ride.frame()
  assert.match(await message(page), /^衡山路到了/)
  assert.ok(!(await look(page)).lamps.includes('门关好'))
  await shoot(page, 'arrived', STEP)

  // F10。这一段故意在行驶中按一次开门，重开后它不该再算
  await ride.drive(driver, within(700))
  await ride.key('openLeft')
  await ride.frame()
  assert.equal(await message(page), '停稳后才能开门。')
  await ride.drive(driver, within(420))
  await shootBothSizes(page, 'curve')
  await ride.drive(driver, isStopped)
  await checkAligned(page, '停在常熟路')
  await ride.drive(driver, isOver)
  const before = await readScore(page)
  t.diagnostic(`结算：${before.items.join(' + ')} = ${before.total}`)
  t.diagnostic(`自动制动：${ride.events().flatMap((event) => (event.type === 'overspeed' ? [`${event.x.toFixed(0)} m 处 ${event.kmh.toFixed(1)}/${event.codeKmh}`] : [])).join('、')}`)
  assert.equal(before.items.length, 5)
  assert.equal(before.items.reduce((sum, item) => sum + item, 0), before.total)
  assert.equal(await message(page), '常熟路到了。')
  for (const words of ['按错侧开门 1 次', '被自动制动 1 次', '停稳前按开门 1 次']) assert.ok(before.words.includes(words), before.words)
  await shoot(page, 'result', STEP)

  // F11：回到发车时，前段的扣分留着，后段作废的不算
  const departedS = (ride.events().filter(({ type }) => type === 'departed').at(-1)?.tick ?? NaN) / 50
  await click(page, '重开 衡山路 → 常熟路')
  ride.restarted()
  await ride.frame()
  const again = await ride.check()
  assert.deepEqual([again.dialog, again.station, again.kmh, again.handle, again.lamps.includes('门关好')], [null, '停在衡山路', 0, 0, true])
  const clock = await page.locator('.hud-time dd').first().innerText()
  assert.equal(clock, `${Math.floor(departedS / 60)}:${String(Math.floor(departedS % 60)).padStart(2, '0')}`, '时间回到发车时')
  await ride.drive(createDriver(), isOver)
  const redone = await readScore(page)
  assert.equal(redone.items.reduce((sum, item) => sum + item, 0), redone.total)
  assert.ok(redone.words.includes('按错侧开门 1 次') && !redone.words.includes('停稳前按开门'), redone.words)
  // 真实时间：从点下到键盘能推动手柄
  await page.clock.resume()
  const ms = await timeRestart(page, '重开 衡山路 → 常熟路')
  t.diagnostic(`结算页重开到能操作：${ms.toFixed(0)} ms`)
  assert.ok(ms <= 1000)
  assert.deepEqual(problems, [])
  await context.close()
})

async function checkAligned(page: Page, station: string): Promise<void> {
  const seen = await look(page)
  assert.equal(seen.station, station)
  assert.ok(seen.lamps.includes('停准'))
  const error = (await page.locator('.hud-distance dd').innerText()).replace('−', '-')
  assert.match(error, /^[+-]?\d\.\d\d m$/, '误差显示到厘米')
  assert.ok(Math.abs(Number.parseFloat(error)) <= 0.25, error)
}

/** 从点下重开算起，一直按 W 到手柄真的动了。对话框刚关掉时仪表还是上一趟的，车速回到 0 才是新的一趟 */
async function timeRestart(page: Page, button: string): Promise<number> {
  const fromMs = performance.now()
  await click(page, button)
  for (;;) {
    await page.keyboard.press('KeyW')
    const { handle, dialog, kmh } = await look(page)
    if (dialog === null && kmh === 0 && handle > 0) return performance.now() - fromMs
    assert.ok(performance.now() - fromMs < 5000, '重开后键盘没有反应')
  }
}

test('F06、X01–X04：350 米标制动、越站重开、紧急缓解、慢速前行补停、授权开门', async (t) => {
  const { context, page, problems } = await open(t)
  const ride = await startRide(page)
  await ride.key('close')
  await ride.drive(() => IDLE, ({ doors }) => doors.locked)

  // F06：键盘一格 5%，最近的是 −70%。过标后不再动手柄
  await ride.drive(cruiseAt(79), within(352))
  await ride.drive(cruiseAt(79), ({ stop }) => stop.marker === 350, 20)
  const markerKmh = ride.now().train.v * 3.6
  await ride.setHandle(-70)
  await ride.drive(() => ({ ...IDLE, handle: -700 }), ({ train }) => train.v === 0)
  const braked = await ride.check()
  t.diagnostic(`F06：过标 ${markerKmh.toFixed(2)} km/h，−70% 不动，${braked.message}`)
  assert.ok(markerKmh > 78 && markerKmh <= 80)
  assert.deepEqual([ride.now().phase, braked.station, braked.dialog], ['stopped', '停在衡山路', null])
  await page.keyboard.press('Escape')
  await click(page, '重开这一区间')
  ride.restarted()
  await ride.frame()

  // X01
  await ride.drive(cruiseAt(75), isOver)
  const missed = await look(page)
  assert.equal(missed.dialog, '越过了衡山路')
  const words = await page.locator('dialog[open]').innerText()
  assert.match(words, /冲过停车点 1\.\d\d米，|冲过停车点 1\.\d\d 米，/)
  assert.match(words, /进站时没有制动。[\s\S]*晚了约 \d+ 米/)
  await shoot(page, 'missed', STEP)
  await click(page, '重开 徐家汇 → 衡山路')
  ride.restarted()
  await ride.frame()
  assert.deepEqual([(await ride.check()).dialog, (await look(page)).station], [null, '停在徐家汇'])

  // X04
  await ride.drive(createDriver(), ({ train }) => train.v * 3.6 > 50)
  await ride.hold('emergency', 0.5)
  await ride.setHandle(-100)
  await ride.click('releaseEmergency')
  await ride.wait(1)
  const falling = await ride.check()
  assert.ok(falling.kmh > 0 && falling.message === '紧急制动，停稳前不能缓解。')
  assert.equal(await page.locator('.lamp.is-emergency').count(), 1)
  await ride.drive(() => ({ ...IDLE, handle: -1000 }), ({ train }) => train.v === 0)
  await ride.wait(1)
  assert.equal(await page.locator('.lamp.is-emergency').count(), 1, '停稳了也要自己缓解')
  await ride.click('releaseEmergency')
  await ride.frame()
  assert.equal(await page.locator('.lamp.is-emergency').count(), 0)

  // X02
  const short = createDriver({ aimM: -1 })
  await ride.drive(short, isStopped)
  const shortBy = ride.now().stop.errorM ?? NaN
  assert.ok(shortBy < -0.7 && shortBy > -1.3, `${shortBy}`)
  await ride.key('openLeft')
  await ride.frame()
  assert.deepEqual([(await ride.check()).lamps.includes('停准'), await message(page)], [false, '还没停准，门打不开。先慢速前行补一段。'])
  await ride.drive(() => ({ ...IDLE, handle: -1000, creep: true }), ({ atc }) => atc.codeKmh === 20)
  assert.equal(await page.locator('.gauge-code').textContent(), '限速 20')
  await shoot(page, 'creep', STEP)
  let creepKmh = 0
  await ride.drive((now) => {
    creepKmh = Math.max(creepKmh, now.train.v * 3.6)
    return short(now)
  }, ({ phase, stop }) => phase === 'stopped' && stop.alignment === 'ok', 20)
  t.diagnostic(`X02：先停在 ${shortBy.toFixed(2)} m，慢速前行最快 ${creepKmh.toFixed(1)} km/h，补到 ${ride.now().stop.errorM?.toFixed(2)} m`)
  assert.ok(creepKmh > 0 && creepKmh <= 20)
  await checkAligned(page, '停在衡山路')
  await ride.key('openLeft')
  await ride.drive(() => IDLE, ({ phase }) => phase === 'dwell')

  // X03
  const long = createDriver({ aimM: 0.8 })
  await ride.drive(long, ({ phase, stop }) => phase === 'stopped' && stop.stationIndex === 2)
  const longBy = ride.now().stop.errorM ?? NaN
  assert.ok(longBy > 0.5 && longBy < 1.1, `${longBy}`)
  await ride.key('openLeft')
  await ride.wait(4)
  assert.ok((await ride.check()).lamps.includes('门关好'), '普通开门不行')
  await ride.wait(1)
  assert.match(await message(page), /^停过 .*点「授权开门」/)
  await ride.click('requestOverride')
  await ride.drive(() => IDLE, isOver)
  const { items: [stop = NaN], words: result } = await readScore(page)
  t.diagnostic(`X03：停过 ${longBy.toFixed(2)} m；两站停准合计 ${stop}/30`)
  assert.match(result, /先停在 −\d\.\d\d m，再补到/)
  assert.match(result, /停过 \d\.\d\d m，经授权开门/)
  // 每站 15 分：补停的最多 10.5，最少 8.4；授权的为 0
  assert.ok(stop >= 8 && stop <= 11, `${stop}`)
  assert.deepEqual(problems, [])
  await context.close()
})

test('F06 补证：键盘按不出 −68%，用内核给准确手柄，从标处一直不动，停在站台范围内', (t) => {
  const sim = createSim(line, vehicle, options)
  const depart: Driver = (now) => (now.phase === 'dwell' ? { ...IDLE, door: now.doors.closeReady ? 'close' : 'none' } : cruiseAt(79.9)(now))
  drive(sim, depart, ({ stop }) => stop.marker === 350)
  const markerKmh = sim.snapshot().train.v * 3.6
  drive(sim, () => ({ ...IDLE, handle: -680 }), ({ train, phase }) => train.v === 0 || phase === 'failed')
  const { phase, stop } = sim.snapshot()
  t.diagnostic(`过标 ${markerKmh.toFixed(2)} km/h，−68%，停在停车点前 ${stop.distanceM.toFixed(2)} m`)
  assert.ok(markerKmh > 79 && phase === 'stopped', phase)
})

test('F06 边界：独立物理算例，从 350 m 整、80 km/h 整惰行起拉 −68%，停在站台内', (t) => {
  // 不是浏览器里开出来的车速。取一份真开到标处的存档，只换列车的位置、车速和受力，经正规的存档恢复接口交给内核
  const real = createSim(line, vehicle, options)
  drive(real, createDriver(), ({ stop }) => stop.marker === 350)
  const station = line.stations[1] ?? assert.fail('没有衡山路')
  const sim = createSim(line, vehicle, options, { ...real.save(), handle: 0, train: { x: station.stopM - 350, v: 80 / 3.6, a: 0, forceKN: 0 } })
  const { stop: from, train, atc, phase } = sim.snapshot()
  assert.ok(Math.abs(from.distanceM - 350) < 1e-9 && Math.abs(train.v * 3.6 - 80) < 1e-9)
  assert.deepEqual([phase, train.handle, train.forceKN, atc.overspeed, atc.intervention, atc.needHandleNeutral], ['running', 0, 0, false, 'none', false])

  let topKmh = 0
  const events = drive(sim, ({ train: { v } }) => {
    topKmh = Math.max(topKmh, v * 3.6)
    return { ...IDLE, handle: -680 }
  }, (now) => now.train.v === 0 || now.phase === 'failed')
  const { stop, train: { x, v }, phase: ended } = sim.snapshot()
  const speeding = events.filter(({ type }) => type === 'overspeed' || type === 'intervention').length
  t.diagnostic(`停在停车点前 ${stop.distanceM.toFixed(3)} m，${ended}/${stop.alignment}，超速或自动制动 ${speeding} 次，最高 ${topKmh.toFixed(3)} km/h`)
  t.diagnostic(`车头 ${x.toFixed(2)} m，站台 ${station.platformFromM}–${station.platformToM} m，停车点 ${station.stopM} m`)
  assert.equal(speeding, 0)
  assert.deepEqual([v, ended, stop.stationIndex], [0, 'stopped', 1])
  assert.equal(events.filter(({ type }) => type === 'arrived').length, 1)
  assert.ok(x >= station.platformFromM && x <= station.platformToM, `车头 ${x} 不在站台范围内`)
})

test('X07：真实时间连续重开 20 次，每次 1 秒内键盘能用，内存、监听、画布都不涨', async (t) => {
  const { context, page, problems } = await open(t)
  await page.goto(ORIGIN)
  await click(page, '开始驾驶')
  await untilCab(page)
  await page.keyboard.press('KeyR')
  await waitFor(page, ({ lamps }) => lamps.includes('门关好'), '门关好')
  await page.locator('canvas').evaluate((node) => { node.dataset.mark = 'first' })
  const session = await context.newCDPSession(page)
  await session.send('Performance.enable')
  const measure = async () => {
    await session.send('HeapProfiler.collectGarbage')
    const { metrics } = await session.send('Performance.getMetrics')
    const of = (name: string) => metrics.find((metric) => metric.name === name)?.value ?? NaN
    return { heapKB: Math.round(of('JSHeapUsedSize') / 1024), nodes: of('Nodes'), listeners: of('JSEventListeners') }
  }

  const rounds: ({ ms: number } & Awaited<ReturnType<typeof measure>>)[] = []
  for (let i = 0; i < 20; i++) {
    await page.keyboard.down('KeyW')
    await waitFor(page, ({ kmh }) => kmh >= 3, `第 ${i + 1} 轮车动起来`)
    await page.keyboard.up('KeyW')
    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: '已暂停' }).waitFor()
    assert.ok((await look(page)).kmh >= 3, '重开前车在走')
    const memory = await measure()
    const ms = await timeRestart(page, '重开这一区间')
    rounds.push({ ms: Math.round(ms), ...memory })
  }
  await page.keyboard.down('KeyW')
  await waitFor(page, ({ kmh }) => kmh >= 3, '最后一次重开后也能开')
  await page.keyboard.up('KeyW')

  const list = (pick: (round: (typeof rounds)[number]) => number) => rounds.map(pick)
  const slowest = Math.max(...list(({ ms }) => ms))
  t.diagnostic(`每次毫秒：${list(({ ms }) => ms).join(' ')}；最慢 ${slowest}`)
  t.diagnostic(`回收后 JS 堆 KB：${list(({ heapKB }) => heapKB).join(' ')}`)
  t.diagnostic(`节点：${list(({ nodes }) => nodes).join(' ')}；监听：${list(({ listeners }) => listeners).join(' ')}`)
  const path = shotPath(STEP, 'restarts')?.replace(/png$/, 'json')
  if (path) writeFileSync(path, JSON.stringify({ chrome: browser?.version(), isHeadless: true, viewport: DESKTOP, rounds }, null, 1))
  assert.ok(slowest <= 1000)
  // 头 5 轮算热身；之后按两头各 5 轮的平均比
  const mean = (part: readonly number[]) => part.reduce((sum, value) => sum + value, 0) / part.length
  const heap = list(({ heapKB }) => heapKB)
  assert.ok(mean(heap.slice(-5)) <= mean(heap.slice(5, 10)) * 1.05, '内存一直在涨')
  assert.equal(rounds.at(-1)?.listeners, rounds[5]?.listeners)
  assert.equal(rounds.at(-1)?.nodes, rounds[5]?.nodes)
  assert.deepEqual([await page.locator('canvas').count(), await page.locator('canvas').getAttribute('data-mark')], [1, 'first'])
  assert.deepEqual(problems, [])
  await context.close()
})
