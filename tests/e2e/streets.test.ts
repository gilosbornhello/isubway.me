import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { Seen, StreetLook } from './streets.page.ts'

// 真 Chrome 里的沿途街景：重点几段从驾驶室、车外、街区高度都看得见街和车；时间停了画面不动；拆掉不留东西。样张留给人看。

const PORT = 5187, shots = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/streets` : null
if (shots) mkdirSync(shots, { recursive: true })
const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: PORT } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
page.on('pageerror', (e) => problems.push(String(e)))
await page.goto(`http://127.0.0.1:${PORT}`, { waitUntil: 'networkidle' })
after(async () => { await browser.close(); await server.close() })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/streets.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)

const NORTH_3 = '3-shanghai-south-railway-station-to-north-jiangyang-road', FENGXIAN = '5-xinzhuang-to-fengxian-xincheng', XINZHUANG_5 = '5-fengxian-xincheng-to-xinzhuang', PUJIANG = 'pujiang-shendu-highway-to-huizhen-road'
const SPOTS = {
  '3-高架-驾驶室': { route: NORTH_3, station: '3/hongkou-football-stadium', byM: 420, distanceM: 0 },
  '3-高架-车外': { route: NORTH_3, station: '3/hongkou-football-stadium', byM: 420, distanceM: 60 },
  '5-过江-驾驶室': { route: FENGXIAN, station: '5/jiangchuan-road', byM: 700, distanceM: 0 },
  '5-过江-车外': { route: FENGXIAN, station: '5/jiangchuan-road', byM: 900, distanceM: 150 },
  '5-闵浦二桥-桥里': { route: FENGXIAN, station: '5/jiangchuan-road', byM: 860, distanceM: 0 },
  '5-闵浦二桥-反向驾驶室': { route: XINZHUANG_5, station: '5/xidu', byM: 730, distanceM: 0 },
  '5-闵浦二桥-跟车': { route: FENGXIAN, station: '5/jiangchuan-road', byM: 1080, distanceM: 50 },
  '5-闵浦二桥-全桥': { route: FENGXIAN, station: '5/jiangchuan-road', byM: 1050, distanceM: 420, turnRad: -0.6, riseRad: -0.35 },
  '5-闵浦二桥-落地': { route: FENGXIAN, station: '5/jiangchuan-road', byM: 1450, distanceM: 420, turnRad: 0.4 },
  '6-出洞-驾驶室': { route: '6-oriental-sports-center-to-gangcheng-road', station: '6/boxing-road', byM: 620, distanceM: 0 },
  '10-港区-车外': { route: '10-hongqiao-railway-station-to-jilong-road', station: '10/gangcheng-road', byM: 700, distanceM: 110 },
  '16-田野-驾驶室': { route: '16-longyang-road-to-dishui-lake', station: '16/east-zhoupu', byM: 1500, distanceM: 0 },
  '16-田野-车外': { route: '16-longyang-road-to-dishui-lake', station: '16/east-zhoupu', byM: 1500, distanceM: 90 },
  '17-水乡-车外': { route: '17-hongqiao-railway-station-to-xicen', station: '17/zhujiajiao', byM: 900, distanceM: 110 },
  '浦江-社区-驾驶室': { route: PUJIANG, station: 'pujiang/sanlu-highway', byM: 300, distanceM: 0 },
  '浦江-社区-车外': { route: PUJIANG, station: 'pujiang/sanlu-highway', byM: 300, distanceM: 70 },
  '2-陆家嘴-江岸': { route: '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', station: '2/lujiazui', byM: 500, distanceM: 900 },
  '9-地下-街区': { route: '9-shanghai-songjiang-railway-station-to-caolu', station: '9/dapuqiao', byM: 300, distanceM: 320 },
} as const satisfies Record<string, Omit<StreetLook, 'timeS'>>

test('搭得起来，每一步都短', async (t) => {
  const { totalMs, longestMs } = await call<{ totalMs: number; longestMs: number }>('open', 1440, 900)
  t.diagnostic(`共 ${totalMs.toFixed(0)} ms，最长一步 ${longestMs.toFixed(0)} ms`)
  const { lastFlat, firstSolid } = await call<{ lastFlat: number; firstSolid: number }>('layers')
  assert.ok(lastFlat < firstSolid, `贴地的层画到 ${lastFlat}，写深度的从 ${firstSolid} 开始`)
})

for (const [name, spot] of Object.entries(SPOTS)) test(`${name}：看得见街`, async (t) => {
  const seen = await call<Seen>('look', { ...spot, timeS: 40 })
  if (shots) writeFileSync(`${shots}/${name}.png`, Buffer.from(seen.png.split(',')[1] ?? '', 'base64'))
  t.diagnostic(`${seen.structure}，车 ${seen.cars}，小东西 ${seen.props}，楼 ${seen.blocks}，树 ${seen.trees}，这一帧 ${seen.drawMs.toFixed(0)} ms`)
  assert.ok(seen.cars > 0 && seen.props > 10 && seen.trees > 50, JSON.stringify({ ...seen, png: '' }))
})

test('时间不动画面不动，时间往前车就挪；没有报错，拆掉不留画布', async () => {
  const spot = SPOTS['3-高架-车外'], at = (timeS: number) => call<Seen>('look', { ...spot, timeS })
  const [a, b, c] = [await at(40), await at(40), await at(41.5)]
  // 只比是否相同，不把整张图写进报错
  assert.ok(a.png === b.png, '时间没动，画面变了')
  assert.ok(a.png !== c.png, '时间动了，车没动')
  assert.equal(await call<number>('close'), 0)
  assert.deepEqual(problems, [])
})
