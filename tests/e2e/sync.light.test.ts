import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview, type PreviewServer } from 'vite'
import { ride } from './metro-rides.app.ts'
import { align, mirrorRide, probe, takeLog, type Aligned, type Patch } from './sync.probe.ts'
import { TUNNEL_LAMPS } from '../../src/world/ride-light.ts'

// T14 验收：扫过台面和洞壁的灯光跟着里程走，不晚。灯每 10 米一盏，亮度按里程折叠就是一个波。
// 光要是晚了 t 秒，波就往前错 v·t 米：快慢两段车速各量一次，错开的米数除以车速差就是晚的时间。

const PORT = 4203, MOST_FRAMES = 2, FRAME_S = 1 / 60
let server: PreviewServer | undefined, browser: Browser | undefined
before(async () => { server = await preview({ preview: { port: PORT } }); browser = await chromium.launch({ channel: 'chrome' }) })
after(async () => { await browser?.close(); await server?.close() })

/** 1280×720 窗口里的位置，从 14 号线的截图上量的 */
const PATCHES: readonly Patch[] = [{ name: '台面左翼', x: 60, y: 600, w: 90, h: 40 }, { name: '挡风玻璃外的洞壁', x: 300, y: 330, w: 60, h: 60 }]
const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms) })
async function reach(page: Page, kmh: number): Promise<void> {
  for (let i = 0; i < 20; i++) await page.keyboard.press('KeyW')
  for (let i = 0; i < 900; i++) { if (await page.evaluate(`Number.parseFloat(document.querySelector('.gauge-kmh').textContent)`) as number >= kmh) { await page.keyboard.press('KeyX'); return } await wait(40) }
  assert.fail(`到不了 ${kmh} km/h`)
}

interface Wave { readonly speedMs: number; readonly atM: number; readonly depth: number }
/** 亮度按里程折叠后的基波：波峰在灯距里的位置和起伏。lateBy 是破坏用的：拿早这么多帧的光配现在的里程 */
function waveOf(frames: readonly Aligned[], patch: number, lateBy = 0): Wave {
  const every = TUNNEL_LAMPS.everyM, rows = frames.slice(lateBy).map(({ kernel }, i) => ({ x: kernel.x, light: frames[i]?.light[patch] ?? NaN }))
  const mean = rows.reduce((sum, { light }) => sum + light, 0) / rows.length
  let re = 0, im = 0
  for (const { x, light } of rows) { const turn = 2 * Math.PI * x / every; re += (light - mean) * Math.cos(turn); im += (light - mean) * Math.sin(turn) }
  return { speedMs: frames.reduce((sum, { kernel }) => sum + kernel.v, 0) / frames.length, atM: Math.atan2(im, re) / 2 / Math.PI * every, depth: 2 * Math.hypot(re, im) / rows.length / mean }
}
function lateFrames(slow: Wave, fast: Wave): number {
  const every = TUNNEL_LAMPS.everyM, apart = fast.atM - slow.atM, metres = apart - Math.round(apart / every) * every
  return metres / (fast.speedMs - slow.speedMs) / FRAME_S
}

test('14 号线隧道：台面和洞壁的灯光按里程走，晚不过 2 帧；故意晚 4 帧量得出来', async (t) => {
  assert.ok(browser)
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  await page.addInitScript({ content: probe('.metro canvas', PATCHES) })
  await page.goto(`http://127.0.0.1:${PORT}/?ride=14`)
  await page.locator('.metro canvas').waitFor({ timeout: 20_000 })
  await wait(1200)
  await page.keyboard.press('KeyR')
  await page.locator('.hud-message', { hasText: /^门关好/ }).first().waitFor({ state: 'attached' })
  await reach(page, 34)
  await wait(8000)
  await reach(page, 62)
  await wait(6500)
  const { frames } = align(await takeLog(page), mirrorRide(ride('14')))
  await page.close()

  // 只取出了站、手柄收回以后的匀速段；整数个灯距，免得半个波带偏
  const start = frames[0]?.kernel.x ?? NaN, coasting = frames.filter(({ kernel }) => kernel.tractionRatio === 0 && kernel.brakeRatio === 0 && kernel.x > start + 25)
  const whole = (from: number, to: number): Aligned[] => {
    const own = coasting.filter(({ kernel }) => kernel.v * 3.6 > from && kernel.v * 3.6 < to), first = own[0]?.kernel.x ?? NaN, last = own.at(-1)?.kernel.x ?? NaN
    return own.filter(({ kernel }) => kernel.x < first + Math.floor((last - first) / TUNNEL_LAMPS.everyM) * TUNNEL_LAMPS.everyM)
  }
  const slow = whole(25, 45), fast = whole(55, 80)
  assert.ok(slow.length > 200 && fast.length > 200, `两段各 ${slow.length}、${fast.length} 帧`)
  PATCHES.forEach(({ name }, i) => {
    const a = waveOf(slow, i), b = waveOf(fast, i), late = lateFrames(a, b), broken = lateFrames(waveOf(slow, i, 4), waveOf(fast, i, 4))
    t.diagnostic(`${name}：${(a.speedMs * 3.6).toFixed(0)} km/h 波峰在 ${a.atM.toFixed(2)} m、起伏 ${(a.depth * 100).toFixed(0)}%；${(b.speedMs * 3.6).toFixed(0)} km/h 在 ${b.atM.toFixed(2)} m、起伏 ${(b.depth * 100).toFixed(0)}%；光晚 ${late.toFixed(1)} 帧；故意晚 4 帧量出 ${broken.toFixed(1)}`)
    assert.ok(a.depth > 0.02 && b.depth > 0.02, `${name} 没有灯光扫过`)
    assert.ok(Math.abs(late) <= MOST_FRAMES, `${name} 的灯光晚 ${late.toFixed(1)} 帧`)
    assert.ok(broken > MOST_FRAMES, `${name}：晚 4 帧没量出来`)
  })
})
