import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, test } from 'node:test'
import { chromium, type Page } from 'playwright'
import { build, loadConfigFromFile, preview, type Plugin } from 'vite'
import type { SlimSeen, SlimShot } from './slim.page.ts'

// 构建时去掉了三维库里我们不用的着色器、压紧了留下的，还把画面用的表挪出了脚本。
// 开发时用的是原样的库，坏了看不出来，所以同一份测试页瘦着、不瘦各构建一次，同一处各拍一张，一个像素都不许差。
// 上海的大份资料构建时也重新编码过。以前两边都用编码过的，编码那一步坏了两边一起坏，图照样一样，所以不瘦的那边改读原样的，
// 另外查真实街道确实摆出来了，免得两张一样的示意街区也算过。
// 设 SLIM_OUT 时把两边的图都存下来。

const at1 = { route: '1-xinzhuang-to-fujin-road' }, at3 = { route: '3-shanghai-south-railway-station-to-north-jiangyang-road', station: '3/hongkou-football-stadium' }
const both = (route: string): Record<string, SlimShot> => ({ 驾驶室: { route, distanceM: 0 }, 车外: { route, distanceM: 60 } })
const CITY_SHOTS: Readonly<Record<string, Readonly<Record<string, SlimShot>>>> = {
  shanghai: {
    ...both(at3.route), 夜里驾驶室: { route: at3.route, distanceM: 0, isNight: true }, 夜里车外: { route: at3.route, distanceM: 60, isNight: true },
    雨天驾驶室: { route: at3.route, distanceM: 0, sky: 'rain' }, 雨天车外: { route: at3.route, distanceM: 60, sky: 'rain' }, 雨夜驾驶室: { route: at3.route, distanceM: 0, sky: 'rain', isNight: true }, 阴天远看: { route: at3.route, distanceM: 420, sky: 'cloudy' },
    隧道驾驶室: { ...at1, isUnder: true, distanceM: 0 }, 隧道车外: { ...at1, isUnder: true, distanceM: 60 },
    地下站: { ...at1, station: '1/xujiahui', isUnder: true, distanceM: 0, door: 'right' }, 高架站: { ...at3, distanceM: 0, door: 'right' }, 高架站车外: { ...at3, distanceM: 40, door: 'right' }, 看全网: { route: at3.route, distanceM: 20_000 },
  },
  shenzhen: both('6-science-museum-to-songgang'), guangzhou: both('4-huangcun-to-nansha-passenger-port'), beijing: both('fangshan-dongguantou-south-to-yancun-east'),
  tokyo: both('mita-meguro-to-nishi-takashimadaira'), moscow: both('4-kuntsevskaya-to-aleksandrovsky-sad'), newyork: both('7-flushing-main-st-to-34-st-hudson-yards'),
}
/** 三站示范段：站里、洞里、看左边的门 */
const DEMO_SHOTS = { 站前: { frontM: 12_404, timeS: 40 }, 隧道: { frontM: 11_800, timeS: 40 }, 起步站: { frontM: 11_051.21, timeS: 40, doorProgress: 1, gaze: { view: 'left' } } }

const root = fileURLToPath(new URL('../../', import.meta.url)), folder = mkdtempSync(join(tmpdir(), 'slim-')), { SLIM_OUT: out = '' } = process.env
const PORTS = { 不瘦: 4171, 瘦: 4172 } as const
type Side = keyof typeof PORTS
const SIDES = ['不瘦', '瘦'] as const
/** 重新编码资料的，和把属性名换短的 */
const MORE = ['itrain-tight-data', 'itrain-short-names']
/** 两边只差名字里带 slim 的几个插件，和上面两个。正式构建怎么分块是照首页排的，测试页的入口不同，照搬会互相等，所以不用；画面和分块无关 */
async function make(side: Side) {
  const { config } = await loadConfigFromFile({ command: 'build', mode: 'production' }, join(root, 'vite.config.ts')) ?? assert.fail('没有构建配置')
  const plugins = (config.plugins as Plugin[]).filter(({ name }) => side === '瘦' || !name.includes('slim')), outDir = join(folder, side === '瘦' ? 'slim' : 'plain') // 配置里只写了单个的插件
  assert.equal((config.plugins as Plugin[]).length - plugins.length, side === '瘦' ? 0 : 3)
  for (const own of MORE) assert.ok(plugins.some(({ name }) => name === own), `没有 ${own}，改名了？`)
  await build({ ...config, root, configFile: false, logLevel: 'error', plugins: side === '瘦' ? plugins : plugins.filter(({ name }) => !MORE.includes(name)), build: { ...config.build, outDir, emptyOutDir: true, manifest: false, rolldownOptions: { ...config.build?.rolldownOptions, input: { slim: join(root, 'tests/e2e/slim.entry.ts') }, output: { ...config.build?.rolldownOptions?.output as object, codeSplitting: true, entryFileNames: '[name].js' } } } })
  writeFileSync(join(outDir, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><script type="module" src="/slim.js"></script>')
  return preview({ root, configFile: false, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port: PORTS[side], strictPort: true } })
}
const servers = [await make('不瘦'), await make('瘦')], browser = await chromium.launch({ channel: 'chrome' })
after(async () => { await browser.close(); await Promise.all(servers.map((own) => own.close())); rmSync(folder, { recursive: true, force: true }) })

interface Opened { readonly page: Page; readonly problems: string[]; readonly asked: string[]; call<T>(name: string, ...args: unknown[]): Promise<T> }
async function enter(side: Side, city: string): Promise<Opened> {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } }), problems: string[] = [], asked: string[] = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text().slice(0, 1500)) })
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('request', (own) => asked.push(own.url()))
  await page.goto(`http://127.0.0.1:${PORTS[side]}/`)
  await page.waitForFunction('globalThis.openSlim')
  await page.evaluate(`openSlim(${JSON.stringify(city)}).then((own) => { globalThis.own = own })`)
  return { page, problems, asked, call: <T>(name: string, ...args: unknown[]) => page.evaluate<T>(`own.${name}(...${JSON.stringify(args)})`) }
}
function keep(name: string, side: string, png: string): void {
  if (!out) return
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, `${name}-${side}.png`), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'))
}
/** 有几个像素不一样，最多差多少；顺便数有几种颜色，免得两张都是一片黑 */
const compare = (page: Page, pair: readonly string[]): Promise<{ count: number; most: number; colours: number }> => page.evaluate(async (urls) => {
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
  if (!a || !b || a.length !== b.length) return { count: -1, most: -1, colours: 0 }
  let count = 0, most = 0
  const colours = new Set<number>()
  for (let i = 0; i < a.length; i += 4) {
    const gap = Math.max(...[0, 1, 2, 3].map((k) => Math.abs((a[i + k] ?? 0) - (b[i + k] ?? 0))))
    if (gap > 0) count++
    most = Math.max(most, gap)
    colours.add(((a[i] ?? 0) << 16) | ((a[i + 1] ?? 0) << 8) | (a[i + 2] ?? 0))
  }
  return { count, most, colours: colours.size }
}, pair)

async function same(page: Page, name: string, pair: readonly string[]): Promise<void> {
  pair.forEach((png, i) => keep(name, SIDES[i] ?? '', png))
  const { count, most, colours } = await compare(page, pair)
  assert.ok(colours > 200, `${name} 只有 ${colours} 种颜色，像是没画出来`)
  assert.equal(count, 0, `${name} 有 ${count} 个像素不一样，最多差 ${most}`)
}
/** 瘦的那边真的读了挪出去的表，不瘦的没有，才算比到了两样东西 */
function isReal([plain, slim]: readonly Opened[]): void {
  const reads = (own: Opened | undefined) => own?.asked.some((url) => url.includes('/world-tables-')) ?? false
  assert.deepEqual([reads(plain), reads(slim)], [false, true])
}

describe('瘦和不瘦，画面一个像素都不差', { concurrency: 3 }, () => {
  for (const [city, shots] of Object.entries(CITY_SHOTS)) test(city, async (t) => {
    const opened = await Promise.all(SIDES.map((side) => enter(side, city)))
    isReal(opened)
    await Promise.all(opened.map((own) => own.call('open', 960, 540)))
    for (const [name, shot] of Object.entries(shots)) await t.test(name, async (own) => {
      const seen = await Promise.all(opened.map(({ call }) => call<SlimSeen>('look', shot))), page = opened[0]?.page ?? assert.fail()
      own.diagnostic(`里程 ${seen.map(({ m }) => Math.round(m)).join('、')}`)
      assert.ok(seen.every(({ isSteady }) => isSteady), '停着画面在变，没法比')
      const [tiles = '', others] = seen.map((one) => one.tiles)
      own.diagnostic(`真实街道 ${tiles.split(' ').filter(Boolean).length} 格`)
      assert.equal(tiles, others, '两边摆出来的真实街道不是同几格')
      if (!seen.some(({ isBare }) => isBare)) assert.notEqual(tiles, '', '真实街道一格也没有摆出来，比的是示意街区')
      await same(page, `${city}-${name}`, seen.map(({ png }) => png))
    })
    for (const { page, problems } of opened) { assert.deepEqual(problems, []); await page.close() }
  })

  test('三站示范段', async (t) => {
    const opened = await Promise.all(SIDES.map((side) => enter(side, '三站')))
    isReal(opened)
    await Promise.all(opened.map((own) => own.call('openWorld', 960, 540)))
    for (const [name, shot] of Object.entries(DEMO_SHOTS)) await t.test(name, async () => {
      await same(opened[0]?.page ?? assert.fail(), `三站-${name}`, await Promise.all(opened.map(({ call }) => call<string>('picture', shot))))
    })
    for (const { page, problems } of opened) { assert.deepEqual(problems, []); await page.close() }
  })
})
