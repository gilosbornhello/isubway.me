import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { LightShot, Measured, mouths, Patch } from './metro-light.page.ts'

// 驾驶室里的雨天和夜里：进洞出洞不闪，表看得清，前窗没有一整块反光。

const PORT = 5197, server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: PORT } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1200, height: 750 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto(`http://127.0.0.1:${PORT}`, { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/metro-light.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)

/** 同 metro-light.test.ts：台面没有字的一块、表盘刻度、车窗正中 */
const DESK: Patch = { x: 0.365, y: 0.72, w: 0.03, h: 0.22 }, DIAL: Patch = { x: 0.425, y: 0.8, w: 0.035, h: 0.07 }, SKY: Patch = { x: 0.3, y: 0.1, w: 0.15, h: 0.2 }
const LINE_1 = '1-xinzhuang-to-fujin-road', OPEN: LightShot = { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', station: '3/hongkou-football-stadium', byM: -300, distanceM: 0, kmh: 40 }

test('雨天和雨夜进洞、出洞：台面每 3 米变得很小，不闪', async () => {
  await call('open', 1200, 750)
  await call('setSteady', true) // 只看日光和背光，不掺隧道灯的起伏
  const { into: [into = assert.fail()], out: [out = assert.fail()] } = await call<ReturnType<typeof mouths>>('mouths', LINE_1)
  for (const isNight of [false, true]) {
    await call('setWeather', 'rain', isNight)
    for (const [at, sign] of [[into, 1], [out, -1]] as const) {
      const levels: number[] = []
      for (let by = -24; by <= 48; by += 3) levels.push((await call<Measured[]>('measure', { route: LINE_1, station: '', byM: 0, atM: at + by * sign, distanceM: 0, kmh: 60 }, [DESK]))[0]?.mean ?? NaN)
      const most = Math.max(...levels.slice(1).map((own, i) => Math.abs(own - (levels[i] ?? NaN))))
      assert.ok(most < 0.03, `${isNight ? '夜' : '昼'} ${at} 一步变了 ${most}`)
    }
  }
  await call('setSteady', false)
})

test('夜里表盘和白天一样亮，台面不发白，前窗没有一整块反光', async () => {
  await call('setWeather', 'clear', false)
  const [, dayDial] = await call<Measured[]>('measure', OPEN, [DESK, DIAL])
  for (const kind of ['clear', 'rain'] as const) {
    await call('setWeather', kind, true)
    const [desk, dial, sky] = await call<Measured[]>('measure', OPEN, [DESK, DIAL, SKY])
    assert.ok((dial?.top ?? 0) > (dayDial?.top ?? 1) * 0.92, `${kind} 表盘 ${dial?.top}`)
    assert.ok((desk?.mean ?? 1) < 0.3, `${kind} 台面 ${desk?.mean}`)
    assert.ok((sky?.mean ?? 1) < 0.35 && (sky?.white ?? 1) === 0, `${kind} 前窗 ${JSON.stringify(sky)}`)
  }
})

test('没有报错，拆掉不留画布', async () => {
  assert.equal(await call<number>('close'), 0)
  assert.deepEqual(problems, [])
})
