import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import type { abandoned, Region, Usage } from './visual-cab.page.ts'

// T11 驾驶台单独一遍：在本机 Chrome 里真画，量指针、字、开口、玻璃和用量。

const ROOT = process.env.OSSTACK_SCRATCH_ROOT
const SHOTS = ROOT ? `${ROOT.includes('/evidence/T11') ? ROOT : `${ROOT}/itrain/evidence/T11`}/cab-shots` : null
/** 驾驶窗的大小：两种窗口各减去顶栏和提示栏 */
const SIZES = [{ name: '1920x1080', width: 1920, height: 988 }, { name: '1024x640', width: 1024, height: 555 }] as const
const DEG = Math.PI / 180

let server: ViteDevServer | undefined
let browser: Browser | undefined
let page: Page | undefined
const problems: string[] = []

before(async () => {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true })
  server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three', 'three/addons/geometries/RoundedBoxGeometry.js', 'three/addons/utils/BufferGeometryUtils.js'] } })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183/?debug=1', { waitUntil: 'networkidle' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})
function call<T = void>(name: string, ...args: unknown[]): Promise<T> {
  assert.ok(page)
  return page.evaluate<T>(`import('/tests/e2e/visual-cab.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
}
async function shoot(name: string): Promise<void> {
  if (!SHOTS) return
  const data = await call<string>('picture')
  writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
}
const lamps = { overspeed: false, aligned: false, locked: true, braking: false, emergency: false }

test('隔着镜头看，0、45、65、80 时两根针和刻度仍对得上，误差不超过 0.5°', async (t) => {
  for (const { name, width, height } of SIZES) {
    await call('open', width, height)
    let worst = 0
    for (const kmh of [0, 20, 30, 45, 55, 65, 80]) {
      const { speed, limit, atSpeed, atLimit } = await call<Record<'speed' | 'limit' | 'atSpeed' | 'atLimit', number>>('needlesOnScreen', kmh, kmh)
      worst = Math.max(worst, Math.abs(speed - atSpeed), Math.abs(limit - atLimit))
    }
    t.diagnostic(`${name}：最大 ${worst.toFixed(3)}°`)
    assert.ok(worst <= 0.5, `${name} ${worst}`)
  }
})

test('两种尺寸：每个可点的地方都在画面里，高宽至少 44 像素，互不相叠', async (t) => {
  for (const { name, width, height } of SIZES) {
    await call('open', width, height)
    await call('draw')
    const areas = Object.entries(await call<Record<string, { left: number; top: number; width: number; height: number }>>('controls'))
    assert.equal(areas.length, 10)
    const boxes = areas.map(([key, box]) => ({ key, left: box.left * width, top: box.top * height, right: (box.left + box.width) * width, bottom: (box.top + box.height) * height }))
    t.diagnostic(`${name}：最矮 ${Math.min(...boxes.map(({ top, bottom }) => bottom - top)).toFixed(1)}，最窄 ${Math.min(...boxes.map(({ left, right }) => right - left)).toFixed(1)}`)
    for (const { key, left, top, right, bottom } of boxes) {
      assert.ok(left >= 0 && top >= height * 0.6 && right <= width && bottom <= height, `${name} ${key} 出画面`)
      assert.ok(right - left >= 44 && bottom - top >= 44, `${name} ${key} 太小 ${right - left}×${bottom - top}`)
    }
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => assert.ok(a.right <= b.left + 3 || b.right <= a.left + 3 || a.bottom <= b.top + 3 || b.bottom <= a.top + 3, `${a.key} ${b.key}`)))
  }
})

test('驾驶窗大半让给隧道：开口占 55% 以上，正前方 58% 以上；转头看得到侧窗', async (t) => {
  for (const { name, width, height } of SIZES) {
    await call('open', width, height)
    await call('draw')
    const all = await call<number>('openShare'), ahead = await call<number>('openShare', [0.3, 0.7])
    t.diagnostic(`${name}：开口 ${(all * 100).toFixed(1)}%，正前方 ${(ahead * 100).toFixed(1)}%`)
    assert.ok(all > 0.55 && ahead > 0.58, `${name} ${all} ${ahead}`)
  }
  for (const [name, yaw, pitch] of [['左', -60, 0], ['右', 60, 0], ['下', 0, -25], ['上', 0, 25], ['左下', -60, -25]] as const) {
    await call('draw', { lamps }, { yaw: yaw * DEG, pitch: pitch * DEG })
    const share = await call<number>('openShare')
    t.diagnostic(`转头看${name}：开口 ${(share * 100).toFixed(1)}%`)
    await shoot(`转头-${name}`)
    if (yaw !== 0 && pitch === 0) assert.ok(share > 0.1 && share < 0.7, `${name} ${share}`)
  }
})

test('墙、顶、地接得严：没有窗的方向一点外面都看不到', async () => {
  await call('open', 1024, 555)
  for (const yaw of [-140, 140, 180]) {
    for (const pitch of [-50, 0, 50]) {
      await call('draw', { lamps }, { yaw: yaw * DEG, pitch: pitch * DEG })
      assert.equal(await call<number>('leakPixels'), 0, `转 ${yaw}°、俯仰 ${pitch}°`)
    }
  }
})

test('夜里读得清：灯名、按钮、刻度都有反差；亮和灭一眼分得出；按下去画面有变化', async () => {
  for (const { name, width, height } of SIZES) {
    await call('open', width, height, 0x050708)
    await call('draw', { speedKmh: 62, limitKmh: 80, handle: -450, lamps, next: { aheadM: 188, codeKmh: 65 } })
    await shoot(`驾驶台-${name}`)
    const areas = await call<Record<string, { left: number; top: number; width: number; height: number }>>('controls')
    const look = (key: string) => {
      const { left, top, width: w, height: h } = areas[key] ?? assert.fail(key)
      return call<Region>('region', left + w * 0.1, top + h * 0.15, left + w * 0.9, top + h * 0.85)
    }
    for (const key of ['openLeft', 'close', 'openRight', 'requestOverride', 'creep', 'releaseEmergency']) {
      const { brightest, darkest } = await look(key)
      assert.ok(brightest - darkest > 90, `${name} ${key} 反差 ${brightest - darkest}`)
    }
    const dark = await look('close')
    await call('draw', { ready: ['close'], lamps })
    const lit = await look('close')
    assert.ok(lit.g > dark.g + 70, `亮起来只差 ${lit.g - dark.g}`)
    await call('draw', { pressed: ['close'], lamps })
    const pressed = await look('close')
    assert.ok(Math.abs(pressed.g - dark.g) > 12, '按下看不出来')
  }
})

test('手柄推到哪一档，都不挡住旁边印的字', async () => {
  for (const { name, width, height } of SIZES) {
    await call('open', width, height, 0x050708)
    // 字在每一段最右边的四分之一
    for (const [key, here, away] of [['traction', 1000, -1000], ['neutral', 0, -1000], ['brake', -1000, 1000]] as const) {
      const lookAt = async (handle: number) => {
        await call('draw', { handle })
        const { left, top, width: w, height: h } = (await call<Record<string, { left: number; top: number; width: number; height: number }>>('controls'))[key] ?? assert.fail(key)
        return call<Region>('region', left + w * 0.76, top, left + w, top + h)
      }
      const covered = await lookAt(here), clear = await lookAt(away)
      assert.ok(clear.brightest - clear.darkest > 90, '没有量到字')
      for (const channel of ['r', 'g', 'b'] as const) assert.ok(Math.abs(covered[channel] - clear[channel]) < 0.5, `${name} ${key} 被挡住了 ${JSON.stringify({ covered, clear })}`)
    }
  }
})

test('四个灯各亮各的颜色，挡风玻璃上有很淡的倒影和灰，不碍看路', async (t) => {
  await call('open', 1280, 660, 0x000000)
  const glass = [0.3, 0.12, 0.7, 0.6] as const
  await call('draw', { lamps: { ...lamps, locked: false } })
  const quiet = await call<{ mean: number; most: number }>('glassEffect', glass)
  await call('draw', { speedKmh: 80, lamps: { overspeed: true, aligned: true, locked: true, braking: true, emergency: false }, ready: ['close'] })
  const busy = await call<{ mean: number; most: number }>('glassEffect', glass)
  t.diagnostic(`玻璃：灯灭时平均加 ${quiet.mean.toFixed(2)}、最多 ${quiet.most}；全亮时平均加 ${busy.mean.toFixed(2)}、最多 ${busy.most}（满刻度 255）`)
  assert.ok(quiet.mean > 0.05 && quiet.mean < 6, `${quiet.mean}`)
  assert.ok(busy.mean > quiet.mean && busy.most <= 45, JSON.stringify(busy))
  await shoot('四灯全亮')
})

test('用量：贴图不超过 1024；绘制次数、三角形、显存在预算里；建了又拆不留东西', async (t) => {
  await call('open', 1920, 988)
  await call('draw', { lamps, next: { aheadM: 100, codeKmh: 65 } })
  const used = await call<Usage>('usage')
  t.diagnostic(JSON.stringify(used))
  assert.ok(used.largestTexturePx <= 1024 && used.textureMB < 16, JSON.stringify(used))
  assert.ok(used.calls <= 42 && used.triangles < 60_000, JSON.stringify(used))
  assert.deepEqual(await call('leftover', 5), { textures: 0, buffers: 0, framebuffers: 0 })
})

test('分步搭到一半就不要了：每一步都当场拆干净，显存里不留东西', async (t) => {
  await call('open', 960, 494)
  const steps = await call<ReturnType<typeof abandoned>>('abandoned', 5)
  t.diagnostic(steps.map(({ kept }) => kept).join(' '))
  assert.ok(steps.length >= 4 && steps.slice(1).every(({ kept }) => kept > 0), '丢之前本来就没东西，量不出漏没漏')
  steps.forEach(({ left }, i) => assert.deepEqual(left, { textures: 0, buffers: 0, framebuffers: 0 }, `搭了 ${i} 步`))
})

test('同样的读数画出来逐像素相同；全程没有错误和警告', async () => {
  await call('open', 1024, 555, 0x050708)
  const reading = { speedKmh: 41.3, limitKmh: 65, handle: 300, lamps }
  const other = { speedKmh: 80, limitKmh: 20, handle: -1000, ready: ['creep'], lamps: { ...lamps, overspeed: true } }
  assert.deepEqual(await call('repeatDifference', reading, other), { channels: 0, most: 0, box: [Infinity, Infinity, 0, 0] }, '刚打开的第一张也算')
  const first = await call<string>('picture')
  await call('draw', other)
  assert.notEqual(await call<string>('picture'), first)
  await call('draw', reading)
  assert.ok(await call<string>('picture') === first)
  await call('close')
  assert.deepEqual(problems, [])
})
