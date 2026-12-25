import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { StationShot } from './stations.page.ts'

// 真 Chrome 里的车站：19 条线各一座登记过的站，从驾驶室和车外都看一眼。没有报错，拆掉不留画布。样张留给人看。

const PORT = 5188, shots = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/stations` : null
if (shots) mkdirSync(shots, { recursive: true })
const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: PORT } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1200, height: 750 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto(`http://127.0.0.1:${PORT}`, { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/stations.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)

/** 每条线一座：交路开头几个字，站 */
const LINES = [['1-', '1/shanghai-circus-world'], ['2-', '2/lujiazui'], ['3-', '3/dabaishu'], ['4-inner', '4/baoshan-road'], ['5-', '5/xidu'], ['6-', '6/gangcheng-road'], ['7-', '7/jingan-temple'], ['8-', '8/jiangyue-road'], ['9-', '9/sijing'], ['10-', '10/gaoqiao'],
  ['11-', '11/disney-resort'], ['12-', '12/fuxing-island'], ['13-', '13/shanghai-natural-history-museum'], ['14-', '14/yuyuan-garden'], ['15-', '15/guilin-park'], ['16-', '16/luoshan-road'], ['17-', '17/xicen'], ['18-', '18/fudan-university'], ['pujiang-', 'pujiang/minrui-road']] as const
const VIEWS = { 驾驶室: { byM: -95, distanceM: 0, yaw: 0, pitch: 0 }, 停稳: { byM: 0, distanceM: 50 }, 站外: { byM: -30, distanceM: 130, turnRad: 0.5, riseRad: -0.1 } } as const

test('搭得起来', async () => { await call('open', 1200, 750) })
for (const [prefix, station] of LINES) test(`${station}：三个角度画得出来，彼此不同`, async () => {
  const { default: network } = await import('../../data/shanghai/network.json', { with: { type: 'json' } }), route = network.routes.find(({ id, stops }) => id.startsWith(prefix) && stops.some((stop) => stop.station === station))
  assert.ok(route, `没有经过 ${station} 的交路`)
  const seen = new Set<string>()
  for (const [name, view] of Object.entries(VIEWS)) {
    const png = await call<string>('shoot', { route: route.id, station, ...view } satisfies StationShot)
    seen.add(png)
    if (shots) writeFileSync(`${shots}/${station.replace('/', '-')}-${name}.png`, Buffer.from(png.split(',')[1] ?? '', 'base64'))
  }
  assert.equal(seen.size, 3)
})
/** 从开门的一侧看上下车：地下岛式、露天岛式开左门，浦江线开右门 */
const DOORS = { 地下左侧: { route: '2-', station: '2/east-nanjing-road', side: 'left', turnRad: 1.25, riseRad: 0.25 }, 高架左侧: { route: '16-', station: '16/luoshan-road', side: 'left', turnRad: 1.4, riseRad: -0.3 }, 浦江右侧: { route: 'pujiang-', station: 'pujiang/minrui-road', side: 'right', turnRad: 0, riseRad: 0 } } as const
for (const [name, { route: prefix, station, side, turnRad, riseRad }] of Object.entries(DOORS)) test(`${name}：先下和后上画面不同`, async () => {
  const { default: network } = await import('../../data/shanghai/network.json', { with: { type: 'json' } }), route = network.routes.find(({ id, stops }) => id.startsWith(prefix) && stops.some((stop) => stop.station === station))
  assert.ok(route, `没有经过 ${station} 的交路`)
  const seen = new Set<string>()
  for (const [phase, sinceS] of [['先下', 0.9], ['后上', 4.2]] as const) {
    const png = await call<string>('shoot', { route: route.id, station, byM: 0, distanceM: 48, turnRad, riseRad, door: { side, sinceS } } satisfies StationShot)
    seen.add(png)
    if (shots) writeFileSync(`${shots}/上下车-${name}-${phase}.png`, Buffer.from(png.split(',')[1] ?? '', 'base64'))
  }
  assert.equal(seen.size, 2)
})
test('没有报错，拆掉不留画布', async () => {
  assert.equal(await call<number>('close'), 0)
  assert.deepEqual(problems, [])
})
