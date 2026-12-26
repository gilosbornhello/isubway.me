import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { VIEWS } from '../unit/city-sight.shared.ts'
import type { Same } from './city-sight.page.ts'

// 看不见的不画，画面一个像素也不能变：开着车、转着头，每一帧都和「全画」的对一遍。

const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: 5183 } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1920, height: 1080 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto('http://127.0.0.1:5183', { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/city-sight.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
await call('open')

for (const name of Object.keys(VIEWS)) test(`只画看得见的，画面不变：${name}`, async (t) => {
  const { frames, differing, worst, culled, whole, colours } = await call<Same>('compare', name, name === '全城' ? [0] : [0, 7, 18, 31, 45, 80, 240, 900])
  t.diagnostic(`${frames} 帧，差 ${differing} 个像素，最多差 ${worst} 级；三角形 ${Math.round(whole / 1000)} → ${Math.round(culled / 1000)} 千，${colours} 种颜色`)
  assert.equal(differing, 0)
  assert.ok(culled <= whole)
  assert.ok(colours > 500, `只有 ${colours} 种颜色`)
})
test('没有报错', () => { assert.deepEqual(problems, []) })
