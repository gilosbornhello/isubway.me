import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import type { Look, TrainLook, Usage } from './city.page.ts'

// 城市静态部分在本机 Chrome 里真画：江在哪里、楼有没有压上去、用量多少，并留下几处样张。

const EVIDENCE = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/city` : null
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

/** 陆家嘴、徐家汇、衡山路一带的看点 */
const LOOKS: Readonly<Record<string, Look>> = {
  全上海: { x: 1500, z: -1500, distanceM: 92_000, yawDeg: 0, pitchDeg: 62 },
  市区: { x: 3000, z: -2500, distanceM: 24_000, yawDeg: 0, pitchDeg: 48 },
  陆家嘴: { x: 5700, z: -3500, distanceM: 2600, yawDeg: 60, pitchDeg: 20 },
  徐家汇: { x: -900, z: 1500, distanceM: 1300, yawDeg: 25, pitchDeg: 30 },
  街区: { x: 0, z: 0, distanceM: 420, yawDeg: 30, pitchDeg: 32 },
}

test('分步搭好，每一步都短；各处样张和用量', async (t) => {
  const { totalMs, longestMs } = await call<{ totalMs: number; longestMs: number }>('open', 1920, 1080)
  t.diagnostic(`搭建 ${totalMs.toFixed(0)} ms，最长一步 ${longestMs.toFixed(0)} ms`)
  assert.ok(longestMs < 250, `最长一步 ${longestMs} ms`)
  for (const [name, look] of Object.entries(LOOKS)) {
    const { calls, triangles } = await call<Usage>('render', look)
    t.diagnostic(`${name}：${calls} 次绘制，${(triangles / 1000).toFixed(0)} 千个三角形`)
    assert.ok(calls <= 70, `${name} ${calls} 次绘制`)
    if (!EVIDENCE) continue
    const data = await call<string>('png', look)
    mkdirSync(EVIDENCE, { recursive: true })
    writeFileSync(`${EVIDENCE}/${name}.png`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
  }
})

/** 样板段地下、3 号线高架。里程取在两站之间 */
const TRAINS: Readonly<Record<string, TrainLook>> = {
  '列车-地下': { route: '1-xinzhuang-to-fujin-road', m: 12_000, distanceM: 95, yawDeg: -38, pitchDeg: 34 },
  '列车-高架': { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', m: 12_000, distanceM: 95, yawDeg: -38, pitchDeg: 14 },
  '列车-前脸': { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', m: 12_000, distanceM: 110, yawDeg: 160, pitchDeg: 9 },
}
test('整列车放进城市：地下剖开、高架在桥上', async () => {
  for (const [name, look] of Object.entries(TRAINS)) {
    const data = await call<string>('trainPng', look)
    assert.ok(data.length > 100_000, `${name} 几乎是空的`)
    if (EVIDENCE) writeFileSync(`${EVIDENCE}/${name}.png`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
  }
})

test('露天的列车仍是深灰底、青绿细线，靠受光和车窗、桥面分得开', async (t) => {
  const seen = await call<Record<'body' | 'pier' | 'line' | 'glass' | 'roof' | 'deck',[number, number, number]>>('trainColours', { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', m: 12_000, distanceM: 26, yawDeg: -60, pitchDeg: 16 })
  const light = ([r, g, b]: readonly number[]) => (r ?? 0) * 0.3 + (g ?? 0) * 0.6 + (b ?? 0) * 0.1, { body, pier, line, glass, roof, deck } = seen
  t.diagnostic(JSON.stringify(seen))
  const data = await page.evaluate<string>(`document.querySelector('canvas').toDataURL('image/png')`)
  if (EVIDENCE) writeFileSync(`${EVIDENCE}/列车-近看涂装.png`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
  assert.ok(light(body) > 70 && light(body) < 140, `车身 ${body}`)
  assert.ok(Math.max(...body) - Math.min(...body) < 24, `车身偏色 ${body}`)
  assert.ok(Math.abs(light(pier) - light(body)) < 25, `窗间墙 ${pier} 和车身 ${body} 不是一个颜色`)
  assert.ok(light(body) - light(glass) > 25, `车身 ${body} 和车窗 ${glass} 混在一起`)
  assert.ok(light(deck) - light(roof) > 40, `车顶 ${roof} 和桥面 ${deck} 混在一起`)
  assert.ok(line[1] - line[0] > 35, `细线不是青绿色 ${line}`)
})

test('外海是水、市区是陆地，全程没有错误和警告', async () => {
  const look = { x: 20_000, z: 0, distanceM: 90_000, yawDeg: 0, pitchDeg: 80 }
  const [seaR, , seaB] = await call<[number, number, number]>('colorAt', look, 60_000, 0), [landR, , landB] = await call<[number, number, number]>('colorAt', look, -30_000, 12_000)
  assert.ok(seaB - seaR > 15 && landB - landR < 15, `海 ${seaR}/${seaB}，陆 ${landR}/${landB}`)
  assert.deepEqual(problems, [])
})

test('拆掉以后显存清空', async () => {
  assert.deepEqual(await call('closeCity'), { geometries: 0, textures: 0 })
})
