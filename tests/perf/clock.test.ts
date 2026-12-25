import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { preview } from 'vite'
import { look } from '../e2e/loop.pilot.ts'
import { createRide } from '../e2e/drive.trip.ts'
import { createDriver } from '../helpers/autodriver.ts'
import { CLOCK_STEP, FINEST_STEP_MS, ISOLATED } from './clock.ts'
import { METER, spreadOf, startSampling, stopSampling } from './meter.ts'
import { ORIGIN, SIZE } from './ride.ts'
import { tellWeather, watchWeather } from './weather.ts'

// 尺子自己先要靠得住：时间戳有多细、真掉的帧看不看得见、换了响应头的页面和原来是不是同一个。

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/perf` : null
const KINDS = [['原样', {}], ['隔离', ISOLATED]] as const
let browser: Browser | undefined
before(async () => { browser = await chromium.launch({ channel: 'chrome' }) })
after(() => browser?.close())

async function visit<T>(headers: Record<string, string>, act: (page: Page) => Promise<T>, prepare?: (page: Page) => Promise<unknown>): Promise<T> {
  assert.ok(browser)
  const server = await preview({ preview: { headers } }), context = await browser.newContext({ viewport: SIZE, deviceScaleFactor: 1 })
  try {
    const page = await context.newPage()
    await prepare?.(page)
    await page.goto(ORIGIN)
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    return await act(page)
  } finally {
    await context.close()
    await server.close()
  }
}
const gapsOf = (ats: readonly number[]) => ats.slice(1).map((at, i) => at - (ats[i] ?? NaN))
/** 在 0.1 ms 的格子上 */
const isOnGrid = (ms: number) => Math.abs(ms * 10 - Math.round(ms * 10)) < 1e-4

test('空载：原样的时间戳都落在 0.1 ms 的格子上，隔离以后细到 0.005 ms。两种交替各量两次', async (t) => {
  const weather = await watchWeather(3), rounds: unknown[] = []
  t.diagnostic(tellWeather(weather))
  for (const round of [1, 2]) for (const [name, headers] of KINDS) {
    // 开始页不画三维，这里只有一个空的回调
    const { isIsolated, stepMs, ats } = await visit(headers, (page) => page.evaluate<{ isIsolated: boolean; stepMs: number; ats: number[] }>(`new Promise((resolve) => {
      const ats = [], tick = (at) => { ats.push(at); if (ats.length > 420) resolve({ isIsolated: crossOriginIsolated, stepMs: ${CLOCK_STEP}, ats: ats.slice(20) }); else requestAnimationFrame(tick) }
      requestAnimationFrame(tick)
    })`))
    const gaps = gapsOf(ats), { p50, p95, p99, max } = spreadOf(gaps), onGrid = ats.filter(isOnGrid).length / ats.length
    rounds.push({ round, name, isIsolated, stepMs, ats })
    t.diagnostic(`${name}第 ${round} 次：分辨率 ${stepMs.toFixed(4)} ms，${(onGrid * 100).toFixed(0)}% 的时间戳落在 0.1 ms 格上；间隔 ${[p50, p95, p99, max].map((ms) => ms.toFixed(4)).join('/')} ms（50/95/99/最大），共 ${gaps.length} 个`)
    assert.equal(isIsolated, headers === ISOLATED)
    if (isIsolated) assert.ok(stepMs <= FINEST_STEP_MS && onGrid < 0.5, '时间戳还是粗的')
    else assert.ok(stepMs > 0.09 && onGrid === 1, '原样的时间戳不粗，用不着隔离')
  }
  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(`${OUT}/clock.json`, JSON.stringify({ weather, rounds }))
  }
})

test('不抹平：记下的就是浏览器给的时间戳；故意卡住的每一帧都看得见，会让 P95 超标', async (t) => {
  const EVERY = 10, FRAMES = 200, STUCK_MS = 45
  const { frames, given } = await visit(ISOLATED, async (page) => {
    await page.evaluate(`(() => { const gl = document.createElement('canvas').getContext('webgl2'), program = gl.createProgram()
      for (const [kind, code] of [[gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(0.0); }'], [gl.FRAGMENT_SHADER, 'void main() {}']]) { const shader = gl.createShader(kind); gl.shaderSource(shader, code); gl.compileShader(shader); gl.attachShader(program, shader) }
      gl.linkProgram(program); gl.useProgram(program); window.ownGl = gl })()`)
    await startSampling(page)
    const given = await page.evaluate<number[]>(`new Promise((resolve) => {
      const given = [], tick = (at) => {
        given.push(at)
        window.ownGl.drawArrays(window.ownGl.POINTS, 0, 1)
        if (given.length % ${EVERY} === 0) for (const from = performance.now(); performance.now() - from < ${STUCK_MS};);
        if (given.length < ${FRAMES}) requestAnimationFrame(tick); else setTimeout(() => resolve(given), 0)
      }
      requestAnimationFrame(tick)
    })`)
    return { given, ...await stopSampling(page) }
  }, (page) => page.addInitScript({ content: METER }))
  assert.deepEqual(frames.map(({ atMs }) => atMs), given.slice(1))
  assert.deepEqual(frames.map(({ gapMs }) => gapMs), gapsOf(given))
  const long = frames.filter(({ gapMs }) => gapMs > 30).length, { p50, p95, max } = spreadOf(frames.map(({ gapMs }) => gapMs))
  t.diagnostic(`卡住 ${FRAMES / EVERY - 1} 次，量到 ${long} 个长间隔；间隔 ${p50.toFixed(3)}/${p95.toFixed(3)}/${max.toFixed(3)} ms（50/95/最大）`)
  assert.ok(long >= FRAMES / EVERY - 1 && p95 > 30)
})

test('隔离的页面就是原来的生产构建：每个文件逐字节一样，画布一样大，同样开一段，读数和画面都一样', async (t) => {
  const seen = []
  const files = new Set<string>()
  for (const [, headers] of KINDS) seen.push(await visit(headers, async (page) => {
    await page.clock.pauseAt(60_000)
    await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
    const ride = createRide(page)
    await ride.frame()
    await ride.drive(createDriver(), ({ phase, train }) => phase === 'running' && train.v > 15)
    // 画面在时间停住时取
    const shot = await page.locator('.hud canvas').screenshot(), readouts = await look(page), size = await page.evaluate(`(() => { const { width, height, clientWidth, clientHeight } = document.querySelector('.hud canvas'); return { width, height, clientWidth, clientHeight, innerWidth, innerHeight, devicePixelRatio } })()`)
    const hashes: Record<string, string> = {}
    for (const url of files) hashes[new URL(url).pathname] = createHash('sha256').update(await (await page.request.get(url)).body()).digest('hex')
    return { isIsolated: await page.evaluate<boolean>('crossOriginIsolated'), same: { shot: createHash('sha256').update(shot).digest('hex'), readouts, size, hashes } }
  }, (page) => {
    files.clear()
    page.on('request', (request) => files.add(request.url()))
    return page.clock.install({ time: 0 })
  }))
  const [plain, isolated] = seen
  assert.ok(plain && isolated)
  t.diagnostic(`${Object.keys(plain.same.hashes).length} 个文件，${plain.same.readouts.kmh} km/h，画布 ${JSON.stringify(plain.same.size)}`)
  assert.deepEqual([plain.isIsolated, isolated.isIsolated], [false, true])
  assert.ok(Object.keys(plain.same.hashes).length >= 3)
  assert.deepEqual(isolated.same, plain.same)
})
