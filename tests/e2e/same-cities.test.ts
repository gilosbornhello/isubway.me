import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, test } from 'node:test'
import { chromium, type Page } from 'playwright'
import { build, loadConfigFromFile, preview, type Plugin } from 'vite'
import type { SlimSeen, SlimShot } from './slim.page.ts'

// 上海以外六座城的画面不许走样。拿定下的那一版源码当场另构建一份，同一处各拍一张比。
// 草地和天空「看不见的先问再算」以后，显卡取贴图的粗细在边上会差一点点，所以不要求一个像素都不差，只管看得出的。
// 有意改了这六座城的画面，就把 BEFORE 换成改完的那一版。
// 设 SAME_OUT 时把两边的图都存下来。

const BEFORE = 'ed2fdfd82'
/** 差过几级算看得出，一幅里最多几个 */
const SEEN_LEVEL = 8, MOST_PIXELS = 2, SIZE = { width: 1920, height: 1080 }
const ROUTES: Readonly<Record<string, string>> = {
  shenzhen: '6-science-museum-to-songgang', guangzhou: '4-huangcun-to-nansha-passenger-port', beijing: 'fangshan-dongguantou-south-to-yancun-east',
  tokyo: 'mita-meguro-to-nishi-takashimadaira', moscow: '4-kuntsevskaya-to-aleksandrovsky-sad', newyork: '7-flushing-main-st-to-34-st-hudson-yards',
}
const shotsOf = (route: string): Readonly<Record<string, SlimShot>> => ({ 驾驶室: { route, distanceM: 0 }, 雨夜驾驶室: { route, distanceM: 0, sky: 'rain', isNight: true }, 车外: { route, distanceM: 60 }, 远看: { route, distanceM: 420 } })

const root = fileURLToPath(new URL('../../', import.meta.url)), folder = mkdtempSync(join(tmpdir(), 'same-')), { SAME_OUT: out = '' } = process.env
/** 定下的那一版，只取构建用得到的几样 */
function checkOut(): string {
  const at = join(folder, 'before'), pack = join(folder, 'before.tar')
  mkdirSync(at)
  execFileSync('git', ['archive', '-o', pack, BEFORE, 'src', 'data', 'tools', 'tests/e2e', 'package.json', 'tsconfig.json', 'vite.config.ts'], { cwd: root })
  execFileSync('tar', ['-xf', pack, '-C', at])
  symlinkSync(join(root, 'node_modules'), join(at, 'node_modules'))
  return at
}
async function serve(from: string, name: string, port: number) {
  const { config } = await loadConfigFromFile({ command: 'build', mode: 'production' }, join(from, 'vite.config.ts')) ?? assert.fail('没有构建配置')
  const outDir = join(folder, name), output = { ...config.build?.rolldownOptions?.output as object, codeSplitting: true, entryFileNames: '[name].js' }
  // 瘦不瘦画面一样，由 slim.test.ts 管；这里不瘦，快一点
  await build({ ...config, root: from, configFile: false, logLevel: 'error', plugins: (config.plugins as Plugin[]).filter((own) => !own.name.includes('slim')), build: { ...config.build, outDir, emptyOutDir: true, manifest: false, rolldownOptions: { ...config.build?.rolldownOptions, input: { slim: join(from, 'tests/e2e/slim.entry.ts') }, output } } })
  writeFileSync(join(outDir, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><script type="module" src="/slim.js"></script>')
  return preview({ root: from, configFile: false, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } })
}
const PORTS = [4176, 4177] as const, NAMES = ['定下的', '现在'] as const
const servers = [await serve(checkOut(), 'a', PORTS[0]), await serve(root, 'b', PORTS[1])], browser = await chromium.launch({ channel: 'chrome' })
after(async () => { await browser.close(); await Promise.all(servers.map((own) => own.close())); rmSync(folder, { recursive: true, force: true }) })

async function enter(port: number, city: string) {
  const page = await browser.newPage({ viewport: SIZE }), problems: string[] = []
  page.on('console', (own) => { if (own.type() === 'error' || own.type() === 'warning') problems.push(own.text().slice(0, 1500)) })
  page.on('pageerror', (own) => problems.push(String(own)))
  await page.goto(`http://127.0.0.1:${port}/`)
  await page.waitForFunction('globalThis.openSlim')
  await page.evaluate(`openSlim(${JSON.stringify(city)}).then(async (own) => { globalThis.own = own; await own.open(${SIZE.width}, ${SIZE.height}) })`)
  return { page, problems, look: (shot: SlimShot) => page.evaluate<SlimSeen>(`own.look(${JSON.stringify(shot)})`) }
}
/** 差过 SEEN_LEVEL 级的有几个像素，最多差几级，一共几种颜色 */
const compare = (page: Page, pair: readonly string[]): Promise<{ far: number; any: number; most: number; colours: number }> => page.evaluate(async ({ urls, level }) => {
  const [a, b] = await Promise.all(urls.map(async (url) => {
    const image = new Image(), canvas = document.createElement('canvas')
    image.src = url
    await image.decode()
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')
    context?.drawImage(image, 0, 0)
    return context?.getImageData(0, 0, image.width, image.height).data ?? new Uint8ClampedArray()
  }))
  if (!a || !b || a.length !== b.length) return { far: -1, any: -1, most: -1, colours: 0 }
  let far = 0, any = 0, most = 0
  const colours = new Set<number>()
  for (let i = 0; i < a.length; i += 4) {
    const gap = Math.max(...[0, 1, 2, 3].map((k) => Math.abs((a[i + k] ?? 0) - (b[i + k] ?? 0))))
    if (gap > 0) any++
    if (gap > level) far++
    most = Math.max(most, gap)
    colours.add(((a[i] ?? 0) << 16) | ((a[i + 1] ?? 0) << 8) | (a[i + 2] ?? 0))
  }
  return { far, any, most, colours: colours.size }
}, { urls: pair, level: SEEN_LEVEL })

describe(`上海以外六座城和 ${BEFORE} 看着一样`, { concurrency: 1 }, () => {
  for (const [city, route] of Object.entries(ROUTES)) test(city, async (t) => {
    const opened = [await enter(PORTS[0], city), await enter(PORTS[1], city)], page = opened[0]?.page ?? assert.fail()
    for (const [name, shot] of Object.entries(shotsOf(route))) await t.test(name, async (own) => {
      const seen: SlimSeen[] = []
      for (const { page: at, look } of opened) { await at.bringToFront(); seen.push(await look(shot)) }
      seen.forEach(({ png }, i) => { if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, `${city}-${name}-${NAMES[i]}.png`), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64')) } })
      assert.ok(seen.every(({ isSteady }) => isSteady), '停着画面在变，没法比')
      assert.equal(seen[0]?.m, seen[1]?.m, '两边停的不是同一处')
      assert.equal(seen[0]?.tiles, seen[1]?.tiles, '两边摆出来的真实街道不是同几格')
      const { far, any, most, colours } = await compare(page, seen.map(({ png }) => png))
      own.diagnostic(`不同 ${any} 个，差过 ${SEEN_LEVEL} 级的 ${far} 个，最多差 ${most} 级`)
      assert.ok(colours > 200, `只有 ${colours} 种颜色，像是没画出来`)
      assert.ok(far >= 0 && far <= MOST_PIXELS, `${city} ${name} 有 ${far} 个像素差过 ${SEEN_LEVEL} 级，最多差 ${most}`)
    })
    for (const { page: at, problems } of opened) { assert.deepEqual(problems, []); await at.close() }
  })
})
