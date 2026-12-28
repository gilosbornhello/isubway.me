import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, describe, test } from 'node:test'
import { chromium } from 'playwright'
import { build, loadConfigFromFile, preview, type Plugin } from 'vite'
import type { SlowPlace, SlowSeen } from './slow-cab.page.ts'

// 慢机器上，从进驾驶室到附近的街区、国铁、真楼齐全，不许比 6378698dc 那一版久。
// 分步备料让好机器不顿，可是每幅只做一点，慢机器一秒画不了几幅，站外就要空很久。
// 拿那一版源码当场另构建一份，处理器降速以后两边轮流量，各取最快的一遍：机器忙只会让人变慢，不会变快。

const BEFORE = '6378698dc', SLOWER = 5, TIMES = 2
/** 两边一样快时，差一两幅分不出来 */
const NOISE_MS = 250
const PLACES: Readonly<Record<string, SlowPlace>> = { '1 号线锦江乐园': { route: '1-fujin-road-to-xinzhuang', station: '1/jinjiang-park' }, '3 号线东宝兴路': { route: '3-north-jiangyang-road-to-shanghai-south-railway-station', station: '3/dongbaoxing-road' } }
const PAGE = 'tests/e2e/slow-cab.page.ts', PORTS = [4178, 4179] as const
const root = fileURLToPath(new URL('../../', import.meta.url)), folder = mkdtempSync(join(tmpdir(), 'slow-cab-'))
function checkOut(): string {
  const at = join(folder, 'before'), pack = join(folder, 'before.tar')
  mkdirSync(at)
  execFileSync('git', ['archive', '-o', pack, BEFORE, 'src', 'data', 'tools', 'tests/e2e', 'package.json', 'tsconfig.json', 'vite.config.ts'], { cwd: root })
  execFileSync('tar', ['-xf', pack, '-C', at])
  symlinkSync(join(root, 'node_modules'), join(at, 'node_modules'))
  copyFileSync(join(root, PAGE), join(at, PAGE))
  return at
}
async function serve(from: string, name: string, port: number) {
  const { config } = await loadConfigFromFile({ command: 'build', mode: 'production' }, join(from, 'vite.config.ts')) ?? assert.fail('没有构建配置')
  const outDir = join(folder, name), output = { ...config.build?.rolldownOptions?.output as object, codeSplitting: true, entryFileNames: '[name].js' }
  await build({ ...config, root: from, configFile: false, logLevel: 'error', plugins: (config.plugins as Plugin[]).filter((own) => !own.name.includes('slim')), build: { ...config.build, outDir, emptyOutDir: true, manifest: false, rolldownOptions: { ...config.build?.rolldownOptions, input: { slow: join(from, PAGE) }, output } } })
  writeFileSync(join(outDir, 'index.html'), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><script type="module" src="/slow.js"></script>')
  return preview({ root: from, configFile: false, logLevel: 'error', build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } })
}
const servers = [await serve(checkOut(), 'a', PORTS[0]), await serve(root, 'b', PORTS[1])], browser = await chromium.launch({ channel: 'chrome' })
after(async () => { await browser.close(); await Promise.all(servers.map((own) => own.close())); rmSync(folder, { recursive: true, force: true }) })

async function enter(port: number, place: SlowPlace): Promise<SlowSeen> {
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } }), problems: string[] = []
  page.on('pageerror', (own) => problems.push(String(own)))
  await page.goto(`http://127.0.0.1:${port}/`)
  await page.waitForFunction('globalThis.enterSlow')
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: SLOWER })
  const seen = await page.evaluate<SlowSeen>(`enterSlow(${JSON.stringify(place)})`)
  assert.deepEqual(problems, [])
  await page.context().close()
  return seen
}

describe(`处理器降速 ${SLOWER} 倍，进驾驶室到附近补齐不比 ${BEFORE} 久`, { concurrency: 1 }, () => {
  for (const [name, place] of Object.entries(PLACES)) test(name, async (t) => {
    const seen: [SlowSeen[], SlowSeen[]] = [[], []]
    for (let i = 0; i < TIMES; i++) for (const side of i % 2 ? [1, 0] as const : [0, 1] as const) seen[side].push(await enter(PORTS[side], place))
    for (const [side, runs] of seen.entries()) for (const run of runs) t.diagnostic(`${side ? '现在' : BEFORE} ${JSON.stringify(run, (_, value: unknown) => (typeof value === 'number' ? Math.round(value) : value))}`)
    for (const run of seen.flat()) { assert.ok(run.tiles > 5 && run.tiles === run.wanted, `该有 ${run.wanted} 格，只摆出 ${run.tiles} 格`); assert.equal(run.railPoints, seen[0][0]?.railPoints, '两边的国铁不一样多') }
    for (const [key, what] of [['streets', '街区'], ['rail', '国铁'], ['homes', '真楼']] as const) {
      const [before = 0, now = 0] = seen.map((runs) => Math.min(...runs.map((run) => run[key])))
      assert.ok(now <= before + NOISE_MS, `${what}原来 ${Math.round(before)} 毫秒齐，现在要 ${Math.round(now)} 毫秒`)
    }
  })
})
