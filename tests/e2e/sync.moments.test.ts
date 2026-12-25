import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, test, type TestContext } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { ride } from './metro-rides.app.ts'
import { align, indexWhere, mirrorRide, mirrorTrip, probe, soundLag, takeLog, type Aligned, type LogItem, type Mirror, type Patch, type Press } from './sync.probe.ts'

// T14 验收：起动、制动、停车三个时刻，内核事件到声音参数、画面变化都不超过 2 帧。生产构建、真时间、真动画帧。
// 从按键到真的有牵引力，是门锁和冲击率该有的延迟，单独报，不算在同步里。

const PORT = 4202, ORIGIN = `http://127.0.0.1:${PORT}`, SIZE = { width: 1280, height: 720 }, MOST = 2
const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/sync` : null
let server: PreviewServer | undefined, browser: Browser | undefined
before(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true })
  server = await preview({ preview: { port: PORT } })
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => { await browser?.close(); await server?.close() })

/** 1280×720 窗口里「制动」灯的灯面，从截图上量的 */
const TRIP_LAMP: Patch = { name: '制动灯', x: 422, y: 506, w: 60, h: 20 }, RIDE_LAMP: Patch = { name: '制动灯', x: 446, y: 524, w: 54, h: 18 }

const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })
const kmhOf = (page: Page): Promise<number> => page.evaluate(`Number.parseFloat(document.querySelector('.gauge-kmh').textContent)`)
async function untilKmh(page: Page, done: (kmh: number) => boolean, what: string): Promise<void> {
  for (let i = 0; i < 600; i++) { if (done(await kmhOf(page))) return; await wait(50) }
  assert.fail(`等不到${what}`)
}
/** 真按键盘：关门、起步、惰行、制动、停在半路 */
async function drive(page: Page): Promise<void> {
  const tap = async (key: string, times: number) => { for (let i = 0; i < times; i++) await page.keyboard.press(key) }
  await wait(1200)
  await page.keyboard.press('KeyR')
  await page.locator('.lamp.is-on, .hud-message', { hasText: /^门关好/ }).first().waitFor({ state: 'attached' }) // 三站看灯，全网看提示
  await wait(500)
  await tap('KeyW', 6)
  await untilKmh(page, (kmh) => kmh >= 14, '起步')
  await page.keyboard.press('KeyX')
  await wait(1200)
  await tap('KeyS', 10)
  await untilKmh(page, (kmh) => kmh === 0, '停下')
  await wait(700)
}
async function record(name: string, lateFrames = 0): Promise<LogItem[]> {
  assert.ok(browser)
  const page = await browser.newPage({ viewport: SIZE }), problems: string[] = [], isTrip = name === '三站'
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.addInitScript({ content: probe(isTrip ? '.hud canvas' : '.metro canvas', [isTrip ? TRIP_LAMP : RIDE_LAMP], lateFrames) })
  await page.goto(isTrip ? ORIGIN : `${ORIGIN}/?ride=${name}`)
  if (isTrip) await page.getByRole('button', { name: '开始驾驶' }).click()
  await page.locator(isTrip ? '.hud canvas' : '.metro canvas').waitFor({ timeout: 20_000 })
  await drive(page)
  const items = await takeLog(page)
  if (OUT && !lateFrames) { await page.screenshot({ path: `${OUT}/${name}-停下.png` }); writeFileSync(`${OUT}/${name}.json`, JSON.stringify(items)) }
  await page.close()
  assert.deepEqual(problems, [])
  return items
}

interface Delay { readonly what: string; readonly sound: number; readonly picture: number }
interface Report { readonly delays: readonly Delay[]; readonly frames: readonly Aligned[]; readonly presses: readonly Press[]; readonly keyToForceMs: number; readonly lampLight: readonly [number, number] }
/** 每个时刻：内核在第几帧变的，声音和画面各晚几帧 */
function measure(items: readonly LogItem[], mirror: Mirror): Report {
  const { frames, presses } = align(items, mirror), at = (i: number): Aligned => frames[i] ?? assert.fail(`没有第 ${i} 帧`)
  const press = presses.find(({ code }) => code === 'KeyW') ?? assert.fail('没有按牵引'), brake = presses.find(({ code }) => code === 'KeyS') ?? assert.fail('没有按制动')
  // 重放和页面是同一趟车：每一帧的车速读数都一样
  const wrong = frames.filter(({ kernel, kmh }) => Number.isFinite(kmh) && Math.round(Math.abs(kernel.v) * 3.6) !== kmh)
  assert.equal(wrong.length, 0, `有 ${wrong.length} 帧车速对不上，重放的不是同一趟`)

  const force = indexWhere(frames, press.frame, ({ kernel }) => kernel.tractionRatio > 0, '有牵引力'), motor = indexWhere(frames, force, ({ given }) => given.motorLevel > 0, '电机声')
  const move = indexWhere(frames, press.frame, ({ kernel }) => kernel.v > 0, '车动'), roll = indexWhere(frames, move, ({ given }) => given.beatHz > 0, '滚动声')
  // 车停着、手柄不动时，交给显卡的矩阵翻来覆去就那几个；一动就有新的
  assert.ok(frames.slice(move - 2, move).every(({ fresh }) => fresh === 0), '车动之前画面应当是静的')
  const seen = indexWhere(frames, move, ({ fresh }) => fresh > 0, '画面动')
  const slow = indexWhere(frames, brake.frame, ({ kernel }) => kernel.brakeRatio > 0, '有制动力'), electric = indexWhere(frames, slow, ({ given }, before) => given.motorLevel > 0 && given.motorLevel !== before.given.motorLevel, '电制动声')
  const dark = at(slow - 1).light[0] ?? NaN, lamp = indexWhere(frames, slow, ({ light: [now = 0] }) => now > dark + 12, '制动灯亮'), lit = at(lamp).light[0] ?? NaN
  const stop = indexWhere(frames, slow, ({ kernel }) => kernel.v === 0, '停下'), hush = indexWhere(frames, stop, ({ given }) => given.beatHz === 0 && given.frictionLevel === 0, '声音停')
  let still = frames.length
  while (still > stop && at(still - 1).fresh === 0) still--
  return {
    frames, presses, keyToForceMs: at(force).now - press.timeMs, lampLight: [dark, lit],
    delays: [
      { what: '起动：有牵引力 → 电机声；车动 → 指针和镜头', sound: Math.max(motor - force, roll - move), picture: seen - move },
      { what: '制动：有制动力 → 电制动声、制动灯', sound: electric - slow, picture: lamp - slow },
      { what: '停车：车速为 0 → 滚动和摩擦声收掉、画面静止', sound: hush - stop, picture: still - stop },
    ],
  }
}
const late = ({ delays }: Report): Delay[] => delays.filter(({ sound, picture }) => sound > MOST || picture > MOST)
function tell(t: TestContext, name: string, { delays, frames, presses, keyToForceMs, lampLight: [dark, lit] }: Report): void {
  const gaps = frames.slice(1).map(({ now }, i) => now - (frames[i]?.now ?? now)).sort((a, b) => a - b), pick = (share: number) => (gaps[Math.floor(gaps.length * share)] ?? NaN).toFixed(1)
  t.diagnostic(`${name}：${frames.length} 帧，间隔中位 ${pick(0.5)}、95% ${pick(0.95)}、最大 ${pick(0.9999)} ms；按键 ${presses.length} 次；从按牵引到有牵引力 ${keyToForceMs.toFixed(0)} ms；制动灯亮度 ${dark.toFixed(0)} → ${lit.toFixed(0)}`)
  for (const { what, sound, picture } of delays) t.diagnostic(`  ${what}：声音 ${sound} 帧，画面 ${picture} 帧`)
  for (const key of ['motorLevel', 'motorHz', 'beatHz', 'frictionLevel'] as const) t.diagnostic(`  ${key} 全程差 ${soundLag(frames.slice(60), key)} 帧`)
}

for (const name of ['三站', '3', '14']) {
  test(`${name === '三站' ? '三站任务' : `${name} 号线`}：起动、制动、停车，声音和画面都不晚于内核 2 帧`, async (t) => {
    const report = measure(await record(name), name === '三站' ? mirrorTrip() : mirrorRide(ride(name)))
    tell(t, name, report)
    assert.deepEqual(late(report), [])
    for (const key of ['motorLevel', 'motorHz', 'beatHz', 'frictionLevel'] as const) assert.ok(soundLag(report.frames.slice(60), key) <= MOST, `${key} 和内核对不上`)
  })
}

test('负例：同一个页面，声音故意晚 4 帧给，这套量法要抓得住', async (t) => {
  const report = measure(await record('三站', 4), mirrorTrip())
  tell(t, '晚 4 帧', report)
  assert.equal(late(report).length, 3)
  assert.ok(report.delays.every(({ sound, picture }) => sound > MOST && picture <= MOST), '只有声音晚，画面不晚')
})
