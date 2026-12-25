import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium, type CDPSession } from 'playwright'
import { preview } from 'vite'
import { megabytes, readAbout, readMemory, spreadOf, startSampling, stopSampling } from './meter.ts'
import { begin, chooseQuality, loadNow, machine, openPage } from './ride.ts'
import { checkCounts, checkQuality, driveTrip, noCounts, tourCity } from './soak-trip.ts'
import { tellWeather, watchWeather, weatherNow, type Weather } from './weather.ts'

// 20 分钟耐久，单独跑，不在 npm run test:perf 里：
//   ~/.local/bin/ssd-run env OSSTACK_SCRATCH_ROOT=<证据目录> node --import tsx tests/perf/soak.ts
// 真的一趟趟开，中档：每趟到衡山路看一次左侧、去一次全上海再回来，到常熟路走到结算，再从头开。每一步怎么才算数见 soak-trip.ts。
// 每半分钟收一次垃圾、记一次内存。时间到了也把手上这一趟开完。
// SOAK_MINUTES 可以改短，只用来试脚本；不足 20 分钟时结论写明「未完成」，退出码不为 0。

const FULL_MINUTES = 20, MINUTES = Number(process.env.SOAK_MINUTES ?? FULL_MINUTES)
const EVERY_MS = 30_000
const MOST_GROWTH = 0.1, MOST_MB = 96
const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/soak` : null

interface Row { readonly minute: number; readonly heapMB: number; readonly gpuMB: number; /** 这半分钟里贴图和离屏最多时 */ readonly peakMB: number; readonly nodes: number; readonly listeners: number; readonly trips: number; readonly p95Ms: number; readonly maxMs: number; readonly frames: number; /** 当时的机况，显卡占用含自己 */ readonly weather: Weather; /** 记这一笔花了多久，期间没人动手柄 */ readonly tookMs?: number }

async function heap(cdp: CDPSession): Promise<{ readonly heapMB: number; readonly nodes: number; readonly listeners: number }> {
  await cdp.send('HeapProfiler.collectGarbage')
  const { metrics } = await cdp.send('Performance.getMetrics'), of = (name: string) => metrics.find((metric) => metric.name === name)?.value ?? NaN
  return { heapMB: megabytes(of('JSHeapUsedSize')), nodes: of('Nodes'), listeners: of('JSEventListeners') }
}

const server = await preview(), browser = await chromium.launch({ channel: 'chrome' })
const rows: Row[] = [], counts = noCounts(), report: Record<string, unknown> = { counts, rows }
let trips = 0
try {
  if (OUT) mkdirSync(OUT, { recursive: true })
  const weatherBefore = await watchWeather(5), loadBefore = loadNow(), { context, page, problems } = await openPage(browser), cdp = await context.newCDPSession(page)
  console.log(`开跑前${tellWeather(weatherBefore)}`)
  await cdp.send('Performance.enable')
  await begin(page)
  assert.equal(await chooseQuality(page, '中'), '中', '没有选到中档')
  // 城市第一次拉远才读进来，先读好，不算在增长里，也不算在次数里
  await tourCity(page, noCounts())
  const startMs = Date.now(), minutesNow = () => (Date.now() - startMs) / 60_000
  let nextMs = startMs + EVERY_MS
  Object.assign(report, { weatherBefore, loadBefore, problems, browser: browser.version(), isHeaded: false, machine: machine() })
  async function record(): Promise<void> {
    const fromMs = Date.now()
    const { frames, peakBytes } = await stopSampling(page), { textureBytes, targetBytes, bufferBytes } = await readMemory(page), { p95, max } = spreadOf(frames.map(({ workMs }) => workMs))
    const row: Row = { minute: minutesNow(), ...await heap(cdp), gpuMB: megabytes(textureBytes + targetBytes + bufferBytes), peakMB: megabytes(peakBytes), trips, p95Ms: p95, maxMs: max, frames: frames.length, weather: weatherNow() }
    rows.push({ ...row, tookMs: Date.now() - fromMs })
    console.log(`${row.minute.toFixed(1)} 分：脚本内存 ${row.heapMB.toFixed(1)} MB，显存 ${row.gpuMB.toFixed(1)} MB，贴图和离屏最多 ${row.peakMB.toFixed(1)} MB，节点 ${row.nodes}，监听 ${row.listeners}，${trips} 趟，整帧 95% ${p95.toFixed(1)} ms、最大 ${max.toFixed(1)} ms，显卡占用 ${row.weather.gpu ?? '读不到'}%`)
    nextMs = Date.now() + EVERY_MS
    await startSampling(page)
  }
  await startSampling(page)
  while (minutesNow() < MINUTES) {
    await driveTrip(page, counts, { every: { isDue: () => Date.now() >= nextMs, run: record } })
    trips++
    checkCounts(counts, trips)
  }
  await checkQuality(page, noCounts())
  await record()
  const minutes = minutesNow(), peakMB = megabytes((await readMemory(page)).peakBytes)
  // 单看首尾两次会碰上某一刻的起伏，所以前两分钟和最后两分钟各取平均
  const mean = (part: readonly Row[], key: 'heapMB' | 'gpuMB' | 'nodes') => part.reduce((sum, row) => sum + row[key], 0) / part.length
  const growth = (key: 'heapMB' | 'gpuMB' | 'nodes') => mean(rows.slice(-4), key) / mean(rows.slice(0, 4), key) - 1
  const growths = { heap: growth('heapMB'), gpu: growth('gpuMB'), nodes: growth('nodes') }, percent = (share: number) => `${(share * 100).toFixed(1)}%`
  Object.assign(report, { minutes, trips, growths, peakMB, about: await readAbout(page), loadAfter: loadNow() })
  console.log(`实际 ${minutes.toFixed(1)} 分钟，中档，开完 ${trips} 趟：到站 ${counts.arrivals} 次，看左侧 ${counts.sideViews} 次，全城往返 ${counts.cityTours} 次，结算 ${counts.finishes} 次`)
  console.log(`脚本内存增长 ${percent(growths.heap)}，显存 ${percent(growths.gpu)}，节点 ${percent(growths.nodes)}；贴图和离屏整场最多 ${peakMB.toFixed(1)} MB`)
  assert.deepEqual(problems, [])
  assert.ok(Object.values(growths).every((share) => share <= MOST_GROWTH), '增长超过一成')
  assert.ok(peakMB <= MOST_MB, `贴图和离屏最多时 ${peakMB.toFixed(1)} MB`)
  assert.ok(minutes >= FULL_MINUTES, `未完成：只跑了 ${minutes.toFixed(1)} 分钟，不足 ${FULL_MINUTES} 分钟`)
  report['isPassed'] = true
  console.log('通过')
} finally {
  // 半路失败也留下已经记到的
  if (OUT) writeFileSync(`${OUT}/soak.json`, JSON.stringify({ isPassed: false, trips, ...report }, null, 2))
  await browser.close()
  await server.close()
}
