import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { GreenLook, GreenSeen } from './green.page.ts'

// 真 Chrome 里的树、地面和水：几段沿线近看、跟车、看街区，再看一遍夜里；数一遍画了多少。样张留给人看。
// GREEN_SHOTS 换目录，GREEN_ONLY 只看名字以此开头的几处，GREEN_LIGHT 换天色，GREEN_SKETCH 不给真实街道。

const PORT = 5188, { OSSTACK_SCRATCH_ROOT: root, GREEN_SHOTS, GREEN_ONLY = '', GREEN_LIGHT = '{}', GREEN_SKETCH } = process.env, shots = GREEN_SHOTS ?? (root ? `${root}/green` : null)
if (shots) mkdirSync(shots, { recursive: true })
const server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] }, server: { port: PORT } })
await server.listen()
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: 1440, height: 810 } }), problems: string[] = []
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text().slice(0, 1500)) })
page.on('pageerror', (e) => problems.push(String(e)))
after(async () => { await browser.close(); await server.close() })
await page.goto(`http://127.0.0.1:${PORT}`, { waitUntil: 'networkidle' })
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => page.evaluate<T>(`import('/tests/e2e/green.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)

const spot3 = { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', station: '3/hongkou-football-stadium', byM: 420 }, spot16 = { route: '16-longyang-road-to-dishui-lake', station: '16/east-zhoupu', byM: 1500 }
const spot5 = { route: '5-xinzhuang-to-fengxian-xincheng', station: '5/jiangchuan-road' }, spotP = { route: 'pujiang-shendu-highway-to-huizhen-road', station: 'pujiang/sanlu-highway', byM: 300 }
const SPOTS: Readonly<Record<string, GreenLook>> = {
  '3-驾驶室': { ...spot3, distanceM: 0 }, '3-车外': { ...spot3, distanceM: 60 }, '3-街区': { ...spot3, distanceM: 320 },
  '5-驾驶室': { ...spot5, byM: 700, distanceM: 0 }, '5-江上': { ...spot5, byM: 900, distanceM: 150 }, '5-全桥': { ...spot5, byM: 1050, distanceM: 420, turnRad: -0.6, riseRad: -0.35 },
  '16-驾驶室': { ...spot16, distanceM: 0 }, '16-车外': { ...spot16, distanceM: 90 }, '16-街区': { ...spot16, distanceM: 320 },
  '浦江-驾驶室': { ...spotP, distanceM: 0 }, '浦江-车外': { ...spotP, distanceM: 70 },
  '2-陆家嘴': { route: '2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute', station: '2/lujiazui', byM: 500, distanceM: 900 },
  '9-地上街区': { route: '9-shanghai-songjiang-railway-station-to-caolu', station: '9/dapuqiao', byM: 300, distanceM: 320 },
  '17-水乡': { route: '17-hongqiao-railway-station-to-xicen', station: '17/zhujiajiao', byM: 900, distanceM: 110 },
  '站着-3-路边': { ...spot3, distanceM: 60, stand: { asideM: 28, upM: 1.6, yawRad: 0.5, pitchRad: 0.12 } }, '站着-3-低头': { ...spot3, distanceM: 60, stand: { asideM: 28, upM: 1, yawRad: 0.5, pitchRad: 0.75 } },
  '站着-5-江边': { ...spot5, byM: 700, distanceM: 60, stand: { asideM: 40, upM: 1.6, yawRad: 0.2, pitchRad: 0.08 } }, '站着-16-桥下': { ...spot16, distanceM: 60, stand: { asideM: 7, upM: 1.6, yawRad: 0.1, pitchRad: 0.1 } },
  '站着-浦江-路边': { ...spotP, distanceM: 60, stand: { asideM: -34, upM: 1.6, yawRad: -0.6, pitchRad: 0.05 } }, '冬天-3': { ...spot3, distanceM: 60, season: 'winter' }, '冬天-浦江': { ...spotP, distanceM: 70, season: 'winter' }, '雨天-3': { ...spot3, distanceM: 60, cloud: 1, wet: 1 },
}
/** 树、地面和水自己最多画这么多 */
const MOST = { draws: 8, triangles: 40_000 } as const

test('搭得起来', async (t) => {
  const { totalMs, longestMs } = await call<{ totalMs: number; longestMs: number }>('open', 1440, 810, !GREEN_SKETCH)
  t.diagnostic(`共 ${totalMs.toFixed(0)} ms，最长一步 ${longestMs.toFixed(0)} ms`)
  assert.deepEqual(problems, [])
})
const light = JSON.parse(GREEN_LIGHT) as Partial<GreenLook>, only = GREEN_ONLY.split(',')
for (const [name, spot] of Object.entries(SPOTS)) if (only.some((head) => name.startsWith(head))) test(`${name}：有树有地有小件，不超预算`, async (t) => {
  const { png, ...seen } = await call<GreenSeen>('look', { ...spot, ...light })
  if (shots) writeFileSync(`${shots}/${name}.png`, Buffer.from(png.split(',')[1] ?? '', 'base64'))
  t.diagnostic(JSON.stringify(seen))
  assert.ok(seen.trees > 200, `${seen.trees} 棵树`)
  assert.ok(seen.ownDraws <= MOST.draws && seen.ownTriangles <= MOST.triangles, `${seen.ownDraws} 次绘制，${seen.ownTriangles} 个三角形`)
})
test('暂停时一动不动；往前走时远近换级不跳', async (t) => {
  const spot = SPOTS['浦江-车外']
  assert.ok(spot)
  assert.deepEqual(await call<number[]>('glide', spot, 0, 3), [0, 0, 0])
  const wind = await call<number[]>('glide', spot, 0, 3, 0.5), moves = (await call<number[]>('glide', spot, 0.5, 60)).slice(2), middle = [...moves].sort((a, b) => a - b)[moves.length >> 1] ?? 0
  t.diagnostic(`风吹 ${wind.map((v) => v.toFixed(2)).join(' ')}；走一步的差：中间值 ${middle.toFixed(2)}，最大 ${Math.max(...moves).toFixed(2)}`)
  assert.ok(wind.every((v) => v > 0), '时间走了，叶子和水要动')
  assert.ok(Math.max(...moves) < middle * 1.6, `有一步跳得厉害：${moves.map((v) => v.toFixed(2)).join(' ')}`)
})
test('没有报错，拆掉不留画布', async () => {
  assert.equal(await call<number>('close'), 0)
  assert.deepEqual(problems, [])
})
