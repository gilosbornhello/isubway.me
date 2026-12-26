import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { chromium, type CDPSession, type Page } from 'playwright'
import { look } from '../../e2e/metro.app.ts'
import { serveIsolated } from '../clock.ts'
import { megabytes, readAbout, readMemory, spreadOf, startSampling, stopSampling } from '../meter.ts'
import { depart, driveNet, heldNow, home, openNet, press, setQuality, toChooser, toRoam, until, wait, zoomOf, type Held } from '../net-ride.ts'
import { loadNow, machine } from '../ride.ts'
import { tellWeather, watchWeather, weatherNow, type Weather } from '../weather.ts'

// docs/05 第 5.1 节：全网连玩 20 分钟，同一页不刷新。单独跑：
//   browser-run --minutes 30 tests/perf/soak/network.test.ts
// 每一圈：1 号线开一站到终点、这趟再开一次；换另一条线开一段、拉到全城再回来、从头再开；回首页；进漫游，换线、跟车、看全城，再回首页。
// 每圈在三个固定的地方收垃圾、记一次：1 号线刚坐进驾驶室、漫游全城、首页。同一个地方前后比，不拿这条线比那条线。
// 头一圈是第一次读资料和编着色器，照记，不算在增长里。SOAK_MINUTES 可改短，只用来试脚本，不足 20 分钟不算通过。

const FULL_MINUTES = 20, MINUTES = Number(process.env.SOAK_MINUTES ?? FULL_MINUTES), MOST_GROWTH = 0.1, MOST_MB = 96
const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/net-soak` : null
const FIXED = { line: '1 号线', route: '莘庄 → 富锦路', from: '徐家汇', to: '衡山路' } as const
/** 轮着换的线：地面、高架、环线、单轨式的小车都有。各开一段就走 */
const OTHERS = ['3 号线', '4 号线', '9 号线', '5 号线', '浦江线', '11 号线', '16 号线', '2 号线'] as const
const ROAMED = ['2 号线', '8 号线', '17 号线', '10 号线'] as const

type Place = '驾驶室' | '漫游全城' | '首页'
interface Row extends Held { readonly minute: number; readonly loop: number; readonly place: Place; readonly heapMB: number; readonly gpuMB: number; readonly peakMB: number; readonly nodes: number; readonly listeners: number; readonly audioNodes: number; readonly p95Ms: number; readonly maxMs: number; readonly frames: number; readonly weather: Weather }
const JUDGED = ['heapMB', 'gpuMB', 'nodes', 'listeners', 'audioNodes', 'geometries', 'buffers', 'textures', 'programs'] as const

async function browserSide(cdp: CDPSession): Promise<Pick<Row, 'heapMB' | 'nodes' | 'listeners' | 'audioNodes'>> {
  // 声音节点要收两遍：头一遍断开，第二遍才还
  for (let i = 0; i < 2; i++) { await cdp.send('HeapProfiler.collectGarbage'); await wait(300) }
  const { metrics } = await cdp.send('Performance.getMetrics'), of = (name: string) => metrics.find((metric) => metric.name === name)?.value ?? NaN
  return { heapMB: megabytes(of('JSHeapUsedSize')), nodes: of('Nodes'), listeners: of('JSEventListeners'), audioNodes: of('AudioHandlers') }
}
async function pauseThen(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Escape')
  await until(page, async () => (await look(page)).dialog !== null, '暂停页')
  await page.locator('dialog[open]').getByRole('button', { name, exact: true }).click()
}

test(`全网连玩 ${MINUTES} 分钟：换线、重开、进出漫游，内存增长不超过一成`, async (t) => {
  const server = await serveIsolated(), browser = await chromium.launch({ channel: 'chrome' }), rows: Row[] = [], counts = { trips: 0, again: 0, lines: 0, whole: 0, roams: 0, homes: 0 }, report: Record<string, unknown> = { counts, rows, isPassed: false }
  try {
    if (OUT) mkdirSync(OUT, { recursive: true })
    const weatherBefore = await watchWeather(5), loadBefore = loadNow(), { page, context, problems } = await openNet(browser), cdp = await context.newCDPSession(page)
    t.diagnostic(`开跑前${tellWeather(weatherBefore)}`)
    await cdp.send('Performance.enable')
    await home(page)
    await setQuality(page, '中')
    Object.assign(report, { weatherBefore, loadBefore, problems, browser: browser.version(), isHeaded: false, machine: machine() })
    const startMs = Date.now(), minutesNow = () => (Date.now() - startMs) / 60_000
    let loop = 0
    const record = async (place: Place): Promise<void> => {
      const { frames, peakBytes } = await stopSampling(page), { textureBytes, targetBytes, bufferBytes } = await readMemory(page), { p95, max } = spreadOf(frames.map(({ workMs }) => workMs))
      const row: Row = { minute: minutesNow(), loop, place, ...await browserSide(cdp), ...await heldNow(page), gpuMB: megabytes(textureBytes + targetBytes + bufferBytes), peakMB: megabytes(peakBytes), p95Ms: p95, maxMs: max, frames: frames.length, weather: weatherNow() }
      rows.push(row)
      t.diagnostic(`${row.minute.toFixed(1)} 分，第 ${loop} 圈，${place}：脚本内存 ${row.heapMB.toFixed(1)} MB，显存 ${row.gpuMB.toFixed(1)} MB，节点 ${row.nodes}，监听 ${row.listeners}，声音节点 ${row.audioNodes}，几何 ${row.geometries}，缓冲 ${row.buffers}，贴图 ${row.textures}，程序 ${row.programs}，画布 ${row.contexts}；上一段整帧 95% ${p95.toFixed(1)} ms，显卡占用 ${row.weather.gpu ?? '读不到'}%`)
      await startSampling(page)
    }
    await startSampling(page)
    while (minutesNow() < MINUTES) {
      loop++
      await toChooser(page)
      await depart(page, FIXED)
      await wait(3000)
      await record('驾驶室')
      const done = await driveNet(page, () => false, { timeoutS: 240 })
      assert.ok(done.dialog !== null, '没有开到终点')
      counts.trips++
      await page.locator('dialog[open]').getByRole('button', { name: '这趟再开一次' }).click()
      await until(page, async () => (await look(page)).dialog === null, '再开一次')
      await driveNet(page, ({ kmh }) => kmh > 30)
      counts.again++
      await pauseThen(page, '选线')
      await page.locator('.metro-pick').waitFor()
      await depart(page, { line: OTHERS[(loop - 1) % OTHERS.length] ?? OTHERS[0] })
      await driveNet(page, ({ kmh }) => kmh > 45)
      counts.lines++
      // 开着车拉到全城，再回来
      await page.keyboard.press('KeyC')
      await until(page, async () => await zoomOf(page) > 10, '到车外')
      await page.getByRole('button', { name: '看全城' }).click()
      await until(page, async () => await zoomOf(page) === 100, '拉到全城')
      await wait(2000)
      await page.keyboard.press('Digit0')
      await until(page, async () => await zoomOf(page) === 0, '回驾驶室')
      counts.whole++
      await pauseThen(page, '从头再开')
      await until(page, async () => { const { dialog, kmh } = await look(page); return dialog === null && kmh === 0 }, '从头再开')
      await wait(1000)
      await pauseThen(page, '返回首页')
      await home(page)
      await toRoam(page)
      await until(page, async () => await zoomOf(page) === 100, '漫游全城')
      await wait(2000)
      await record('漫游全城')
      await page.locator('.atlas-lines').getByRole('button', { name: ROAMED[(loop - 1) % ROAMED.length] ?? ROAMED[0] }).first().click()
      await press(page, '回到车头')
      await until(page, async () => { const zoom = await zoomOf(page); return zoom > 0 && zoom < 30 }, '跟车视角')
      await press(page, '播放')
      await wait(8000)
      await page.keyboard.press('ArrowRight')
      await wait(3000)
      await page.getByRole('button', { name: '回开始页' }).first().click()
      await home(page)
      counts.roams++
      await wait(1000)
      await record('首页')
      counts.homes++
    }
    const minutes = minutesNow(), peakMB = megabytes((await readMemory(page)).peakBytes), of = (place: Place) => rows.filter((row) => row.place === place && row.loop > 1)
    // 每处取第二、三圈和最后两圈的平均来比
    const mean = (part: readonly Row[], key: (typeof JUDGED)[number]) => part.reduce((sum, row) => sum + row[key], 0) / part.length
    const growths = (['驾驶室', '漫游全城', '首页'] as const).flatMap((place) => JUDGED.map((key) => {
      const own = of(place), from = mean(own.slice(0, 2), key), to = mean(own.slice(-2), key)
      return { place, key, from, to, share: from === to ? 0 : to / from - 1 }
    }))
    Object.assign(report, { minutes, loops: loop, growths, peakMB, about: await readAbout(page), loadAfter: loadNow(), weatherAfter: await watchWeather(5) })
    t.diagnostic(`实际 ${minutes.toFixed(1)} 分钟，${loop} 圈：开到终点 ${counts.trips} 次，再开 ${counts.again} 次，换线 ${counts.lines} 次，全城往返 ${counts.whole} 次，进出漫游 ${counts.roams} 次；贴图和离屏最多 ${peakMB.toFixed(1)} MB`)
    for (const { place, key, from, to, share } of growths) t.diagnostic(`${place} ${key}：${from.toFixed(1)} → ${to.toFixed(1)}，${(share * 100).toFixed(1)}%`)
    assert.deepEqual(problems, [])
    assert.ok(minutes >= FULL_MINUTES && loop >= 5, `未完成：${minutes.toFixed(1)} 分钟、${loop} 圈`)
    assert.deepEqual(growths.filter(({ from, to, share }) => !(share <= MOST_GROWTH) || Number.isNaN(from + to)), [], '增长超过一成，或者没有读到')
    assert.ok(peakMB <= MOST_MB, `贴图和离屏最多时 ${peakMB.toFixed(1)} MB`)
    report['isPassed'] = true
  } finally {
    // 半路失败也留下已经记到的
    if (OUT) writeFileSync(`${OUT}/net-soak.json`, JSON.stringify(report, null, 2))
    await browser.close()
    await server.close()
  }
})
