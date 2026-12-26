import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { HomeLook, HomeSeen } from './buildings.page.ts'

// 楼：在三条地面线旁边各看几眼。用量在额度内，着色器不报错，停着不动画面不变，夜里有灯。
// 设 HOMES_OUT 时把看到的存成图；设 HOMES_ONLY 时只看名字里带这几个字的。

const L3 = '3-shanghai-south-railway-station-to-north-jiangyang-road', L5 = '5-xinzhuang-to-fengxian-xincheng', L16 = '16-longyang-road-to-dishui-lake', L1 = '1-xinzhuang-to-fujin-road'
const at3 = { route: L3, station: '3/hongkou-football-stadium' }, at5 = { route: L5, station: '5/dongchuan-road' }, at16 = { route: L16, station: '16/xinchang' }
const street = { asideM: 38, highM: 5, aheadM: 0, yawDeg: 35, pitchDeg: 7 }
const LOOKS: Record<string, HomeLook> = {
  '3-cab': { ...at3, byM: 0, distanceM: 0 }, '3-out': { ...at3, byM: 0, distanceM: 60 }, '3-far': { ...at3, byM: 0, distanceM: 420 },
  '3-street': { ...at3, byM: 1100, distanceM: 60, free: street }, '3-night': { ...at3, byM: 1100, distanceM: 60, night: 1, free: street },
  '3-roofs': { ...at3, byM: 700, distanceM: 60, free: { asideM: -30, highM: 45, aheadM: 0, yawDeg: -60, pitchDeg: -28 } },
  '5-cab': { ...at5, byM: 200, distanceM: 0 }, '5-out': { ...at5, byM: 0, distanceM: 60 }, '5-far': { ...at5, byM: 0, distanceM: 420 },
  '5-street': { ...at5, byM: 300, distanceM: 60, free: { asideM: 45, highM: 3, aheadM: 0, yawDeg: 40, pitchDeg: 5 } },
  '3-shops': { ...at3, byM: 0, distanceM: 60, free: { asideM: -14, highM: 5, aheadM: 0, yawDeg: -50, pitchDeg: 2 } }, '3-shops-night': { ...at3, byM: 0, distanceM: 60, night: 1, free: { asideM: -14, highM: 5, aheadM: 0, yawDeg: -50, pitchDeg: 2 } },
  '16-cab': { ...at16, byM: 200, distanceM: 0 }, '16-out': { ...at16, byM: 0, distanceM: 60 }, '16-far': { ...at16, byM: 0, distanceM: 420 },
  '1-block': { route: L1, station: '1/xujiahui', byM: 0, distanceM: 420 },
}
/** 几段有铺面的街：站在对面，斜着看过去 */
const ROWS: Readonly<Record<string, HomeLook>> = {
  '3-row': { ...at3, byM: 0, distanceM: 60, spot: { from: [3262, -7776], to: [3236, -7752], highM: 1.8, pitchDeg: 6 } },
  '5-row': { ...at5, byM: 300, distanceM: 60, spot: { from: [-2722, 20352], to: [-2696, 20321], highM: 1.8, pitchDeg: 6 } },
  '1-row': { route: L1, station: '1/xujiahui', byM: 0, distanceM: 60, spot: { from: [-644, 934], to: [-672, 921], highM: 1.8, pitchDeg: 9 } },
  '3-corner': { ...at3, byM: 1100, distanceM: 60, spot: { from: [3452, -8936], to: [3436, -8915], highM: 1.8, pitchDeg: 9 } },
  '16-row': { ...at16, byM: 300, distanceM: 60, spot: { from: [19738, 17724], to: [19712, 17702], highM: 1.8, pitchDeg: 5 } },
}
for (const [name, view] of Object.entries(ROWS)) { LOOKS[name] = view; LOOKS[`${name}-night`] = { ...view, night: 1 } }
const { HOMES_OUT: out = '', HOMES_ONLY: only = '' } = process.env, names = Object.keys(LOOKS).filter((name) => only.split(',').some((part) => name.includes(part)))

const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: 5183 } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1440, height: 810 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text().slice(0, 1500)) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto('http://127.0.0.1:5183', { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/buildings.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
await call('open', 1440, 810)

for (const name of names) test(`楼的用量在额度内，停着不变：${name}`, async (t) => {
  const { png, isSteady, ...seen } = await call<HomeSeen>('look', LOOKS[name])
  if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${name}.png`), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64')) }
  t.diagnostic(JSON.stringify(seen))
  assert.ok(isSteady, '停着画面在变')
  assert.ok(seen.own.calls <= 12, `${seen.own.calls} 次绘制`)
  assert.ok(seen.own.triangles <= 80_000, `${seen.own.triangles} 个三角形`)
})
test('着色器和页面没有报错', () => { assert.deepEqual(problems, []) })
