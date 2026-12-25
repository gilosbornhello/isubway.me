import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { createServer, preview } from 'vite'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import { createRide } from './drive.trip.ts'

// T09 正式页面：生产构建、默认入口，用真的键盘开进隧道，看到的必须是新隧道而不是灰盒。

const ORIGIN = 'http://127.0.0.1:4183'
const SIZE = { width: 1920, height: 1080 }
/** T09 交出的那张不改写：现在画面里有驾驶台，图归 T11 */
const ROOT = process.env.OSSTACK_SCRATCH_ROOT
const EVIDENCE = ROOT ? `${ROOT.includes('/evidence/T11') ? ROOT : `${ROOT}/itrain/evidence/T11`}/tunnel-app-shots` : null

test('点「开始驾驶」开进隧道，页面上就是正式隧道', async (t) => {
  const [built, source] = [await preview(), await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] } })]
  await source.listen()
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: SIZE })
    const problems: string[] = []
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
    page.on('pageerror', (e) => problems.push(String(e)))
    page.on('request', (r) => { if (!r.url().startsWith(`${ORIGIN}/`)) problems.push(`外部请求 ${r.url()}`) })
    await page.clock.install({ time: 0 })
    await page.goto(ORIGIN)
    await page.getByRole('heading', { name: '徐家汇 → 常熟路' }).waitFor()
    await page.clock.pauseAt(60_000)
    await page.getByRole('button', { name: '开始驾驶', exact: true }).click()
    const ride = createRide(page)
    await ride.frame()
    await ride.key('close')
    await ride.drive(() => IDLE, ({ doors }) => doors.locked)
    await ride.drive(createDriver(), ({ train }) => train.x > 11300)
    const { train: { x, v } } = ride.now()
    const canvas = page.locator('.hud canvas'), box = await canvas.boundingBox() ?? assert.fail('没有画布')
    const shot = await canvas.screenshot()
    if (EVIDENCE) {
      mkdirSync(EVIDENCE, { recursive: true })
      writeFileSync(`${EVIDENCE}/正式页面-隧道.png`, await page.screenshot())
    }

    // 同一里程、同一尺寸，分别用两种外观各画一张来比
    const bench = await browser.newPage({ viewport: SIZE })
    await bench.goto(source.resolvedUrls?.local[0] ?? assert.fail('开发服务没起来'), { waitUntil: 'networkidle' })
    const call = <T>(name: string, ...args: unknown[]) => bench.evaluate<T>(`import('/tests/e2e/visual-tunnel.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
    // T11 起正式页面前面有驾驶台，挡住四边。只比挡风玻璃里看得见隧道的这一块，判据不变
    const glass = { left: 0.17, top: 0.05, right: 0.98, bottom: 0.62 }
    const differenceAt = (m: number) => bench.evaluate<number>(`(async ({ left, top, right, bottom }) => {
      const read = async (data) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))], { type: 'image/png' })), { width, height } = image
        const context = new OffscreenCanvas(width, height).getContext('2d')
        context.drawImage(image, 0, 0)
        return context.getImageData(left * width, top * height, (right - left) * width, (bottom - top) * height).data
      }
      const { png } = await import('/tests/e2e/visual-tunnel.page.ts')
      const theirs = await read(${JSON.stringify(shot.toString('base64'))}), ours = await read(png(${m}).split(',')[1])
      if (theirs.length !== ours.length) throw new Error('两张图大小不同')
      return ours.reduce((sum, value, i) => sum + Math.abs(value - theirs[i]), 0) / ours.length
    })(${JSON.stringify(glass)})`)
    const compare = async (look: 'tunnel' | 'graybox') => {
      await call('open', Math.round(box.width), Math.round(box.height), { look })
      // 画面落后内核不到一步，两头都比，取近的
      const both = [await differenceAt(x), await differenceAt(x - v / 50)]
      await call('close')
      return Math.min(...both)
    }
    const tunnel = await compare('tunnel'), graybox = await compare('graybox')
    t.diagnostic(`车头 ${x.toFixed(2)} m，${(v * 3.6).toFixed(1)} km/h；与正式隧道平均差 ${tunnel.toFixed(2)}，与灰盒 ${graybox.toFixed(2)}`)
    assert.ok(tunnel < 4 && graybox > 4 * tunnel, '正式页面上不是新隧道')
    assert.deepEqual(problems, [])
  } finally {
    await browser.close()
    await source.close()
    await built.close()
  }
})
