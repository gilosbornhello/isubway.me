import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { Look, PictureStats } from './city.page.ts'

// 城市好不好看里能量出来的几样：有绿有暖、不闪、最远处不是一片白点、桥下有暗部和纹理。样张另由 city.test.ts 留下。

const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: 5183 } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
const problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto('http://127.0.0.1:5183', { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/city.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
await call('open', 1920, 1080)

const LOOKS = {
  全上海: { x: 1500, z: -1500, distanceM: 92_000, yawDeg: 0, pitchDeg: 62 },
  市区: { x: 3000, z: -2500, distanceM: 24_000, yawDeg: 0, pitchDeg: 48 },
  陆家嘴: { x: 5700, z: -3500, distanceM: 2600, yawDeg: 60, pitchDeg: 20 },
  街区: { x: 0, z: 0, distanceM: 420, yawDeg: 30, pitchDeg: 32 },
} as const satisfies Record<string, Look>
const stats: Partial<Record<keyof typeof LOOKS, PictureStats>> = {}
const of = async (name: keyof typeof LOOKS) => (stats[name] ??= await call<PictureStats>('pictureStats', LOOKS[name]))
const show = (s: PictureStats) => `绿 ${(s.green * 100).toFixed(1)}%，暖 ${(s.warm * 100).toFixed(1)}%，相邻差 ${s.speckle.toFixed(2)}，微动差 ${s.shimmer.toFixed(2)}`

test('近景和中景有绿地、有暖色，不是一片冷灰', async (t) => {
  for (const name of ['陆家嘴', '街区'] as const) {
    const s = await of(name)
    t.diagnostic(`${name}：${show(s)}`)
    assert.ok(s.green > 0.05, `${name} 绿 ${s.green}`)
    assert.ok(s.warm > 0.2, `${name} 暖 ${s.warm}`)
  }
})

test('镜头微动时画面稳定，窗格不闪', async (t) => {
  for (const name of ['市区', '陆家嘴', '街区'] as const) {
    const s = await of(name)
    t.diagnostic(`${name}：${show(s)}`)
    assert.ok(s.shimmer < 0.6, `${name} 微动差 ${s.shimmer}`)
  }
})

test('最远处城市化成底色，不留满屏白点', async (t) => {
  const dots = await call<number>('dotsAt', LOOKS.全上海)
  t.diagnostic(`每万像素 ${dots.toFixed(2)} 个孤立亮点`)
  assert.ok(dots < 2, `${dots}`) // 改之前的样张是 31.6
})

test('高架边的地面有纹理，桥下是暗的', async (t) => {
  const [under = [], beside = []] = await call<number[][]>('groundBeside', { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', m: 11_000, offsetsM: [7, 26] })
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length, spread = (list: number[]) => Math.sqrt(mean(list.map((v) => (v - mean(list)) ** 2)))
  t.diagnostic(`桥影 ${mean(under).toFixed(1)}，旁边 ${mean(beside).toFixed(1)}，旁边起伏 ${spread(beside).toFixed(1)}`)
  assert.ok(spread(beside) > 2, '地面是一块纯色')
  assert.ok(mean(under) < mean(beside) - 10, '桥下没有影子')
})

test('全程没有错误和警告', () => assert.deepEqual(problems, []))
