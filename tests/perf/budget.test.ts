import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import type { PreviewServer } from 'vite'
import { createSim } from '../../src/core/index.ts'
import { createDriver, line, options, vehicle } from '../helpers/autodriver.ts'
import { FINEST_STEP_MS, serveIsolated } from './clock.ts'
import { megabytes, readAbout, readMemory, spreadOf, type Spread } from './meter.ts'
import { begin, chooseQuality, loadNow, machine, openPage, rideThrough, SAMPLE_S, SIZE, WARM_UP_S } from './ride.ts'
import { faultsOf } from './scene.ts'
import { tellWeather, watchWeather, weatherNow, type Weather } from './weather.ts'

// docs/05 第 5 节的预算：生产构建、正式页面、中档、1920×1080、像素比 1。
// 每次都是真的开一整趟，途中取三段；开三趟。每一段每一次都单独判，不合并，不剔除。

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/perf` : null
const RUNS = 3
/** 每趟前后各看几秒机况，只写进报告，不影响判定 */
const WEATHER_S = 5
const LIMIT = { p95Ms: 16.7, p99Ms: 25, maxMs: 100, draws: 120, triangles: 350_000, textureMB: 96, operableMs: 3000, stepMs: 0.2 } as const

let server: PreviewServer | undefined
let browser: Browser | undefined
before(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true })
  server = await serveIsolated()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

const show = ({ p50, p95, p99, max }: Spread) => [p50, p95, p99, max].map((ms) => ms.toFixed(3)).join('/')

describe('性能预算', { concurrency: 1 }, () => {
  for (let run = 1; run <= RUNS; run++) {
    test(`第 ${run} 趟：三段各热身 ${WARM_UP_S} 秒、采 ${SAMPLE_S} 秒，中档`, async (t) => {
      assert.ok(browser)
      // 页面还没开，这时显卡忙就是别的程序在忙
      const weatherBefore = await watchWeather(WEATHER_S), loadBefore = loadNow(), { context, page, problems } = await openPage(browser)
      const start = await begin(page), quality = await chooseQuality(page, '中')
      // 每段采完当场再看一眼机况。这时的显卡占用含自己，别的程序占多少处理器不含
      const weatherDuring: (Weather & { readonly name: string })[] = []
      const clips = await rideThrough(page, async (name) => {
        weatherDuring.push({ name, ...weatherNow() })
        if (OUT) await page.screenshot({ path: `${OUT}/${run}-${name}.png` })
      })
      const memory = await readMemory(page), about = await readAbout(page), endMB = megabytes(memory.textureBytes + memory.targetBytes), peakMB = megabytes(memory.peakBytes)
      const loadAfter = loadNow()
      await context.close()
      const weatherAfter = await watchWeather(WEATHER_S), isCalm = weatherBefore.isCalm && weatherAfter.isCalm
      const rows = clips.map(({ frames, peakBytes, ...clip }) => ({
        ...clip, peakMB: megabytes(peakBytes), frames: frames.length, seconds: ((frames.at(-1)?.atMs ?? NaN) - (frames[0]?.atMs ?? NaN)) / 1000, faults: faultsOf(clip, frames.map(({ atMs }) => atMs), SAMPLE_S), workMs: spreadOf(frames.map(({ workMs }) => workMs)), scriptMs: spreadOf(frames.map(({ scriptMs }) => scriptMs)), gapMs: spreadOf(frames.map(({ gapMs }) => gapMs)),
        draws: Math.max(...frames.map(({ draws }) => draws)), triangles: Math.max(...frames.map(({ triangles }) => triangles)),
      }))
      const report = { run, quality, about, browser: browser.version(), isHeaded: false, machine: machine(), loadBefore, loadAfter, isCalm, weatherBefore, weatherDuring, weatherAfter, start, memory, endMB, peakMB, limit: LIMIT, rows }
      if (OUT) {
        writeFileSync(`${OUT}/run-${run}.json`, JSON.stringify(report, null, 2))
        writeFileSync(`${OUT}/run-${run}-samples.json`, JSON.stringify(clips))
      }
      t.diagnostic(`开跑前${tellWeather(weatherBefore)}`)
      t.diagnostic(`跑完后${tellWeather(weatherAfter)}`)
      t.diagnostic(`${about.gpu}，Chrome ${browser.version()} 无头，页面 ${about.pageWidth}×${about.pageHeight}、画布 ${about.width}×${about.height}，${quality ?? '无画质选择'}档，负载 ${loadBefore.load1?.toFixed(1)}`)
      t.diagnostic(`点开始到画出第一帧 ${start.firstFrameMs.toFixed(0)} ms，到能操作 ${start.operableMs.toFixed(0)} ms；贴图和离屏整趟最多 ${peakMB.toFixed(1)} MB（各段 ${rows.map((row) => row.peakMB.toFixed(1)).join('、')}），结束时 ${endMB.toFixed(1)} MB，画布自己 ${megabytes(memory.canvasBytes).toFixed(1)} MB`)
      t.diagnostic(`时间戳分辨率 ${about.clockStepMs.toFixed(4)} ms；每段刚采完时别的程序合计占处理器 ${weatherDuring.map(({ othersCpu }) => `${othersCpu ?? '?'}%`).join('、')}`)
      for (const { name, frames, workMs, scriptMs, gapMs, draws, triangles, fromM, toM, speedsKmh, seconds, people } of rows) {
        t.diagnostic(`${name}：${seconds.toFixed(2)} 秒 ${frames} 帧，里程 ${fromM.toFixed(0)}→${toM.toFixed(0)}，车速 ${Math.min(...speedsKmh)}–${Math.max(...speedsKmh)} km/h${people ? `，乘客 ${people.join('→')} 人` : ''}；整帧 ${show(workMs)}，脚本 ${show(scriptMs)}，间隔 ${show(gapMs)} ms（50/95/99/最大）；绘制 ${draws}，三角形 ${triangles}`)
      }
      assert.deepEqual(problems, [])
      assert.equal(quality, '中', '没有选到中档')
      // 页面是 1920×1080；上下两条仪表占掉一截，画布矮一些，但必须是一比一，没有偷偷缩小
      assert.deepEqual([about.pageWidth, about.pageHeight, about.pixelRatio], [SIZE.width, SIZE.height, 1])
      assert.deepEqual([about.width, about.height], [about.shownWidth, about.shownHeight])
      assert.equal(about.width, SIZE.width)
      assert.ok(about.isIsolated && about.clockStepMs <= FINEST_STEP_MS, `时间戳只到 ${about.clockStepMs} ms，分不出 16.67 和 16.7`)
      assert.deepEqual(rows.flatMap(({ faults }) => faults), [], '采到的不是该采的那一段')
      for (const { name, frames, workMs, gapMs, draws, triangles } of rows) {
        assert.ok(frames >= SAMPLE_S * 55, `${name} 只采到 ${frames} 帧`)
        assert.ok(workMs.p95 <= LIMIT.p95Ms && workMs.p99 <= LIMIT.p99Ms && workMs.max <= LIMIT.maxMs, `${name} 整帧 ${show(workMs)}`)
        assert.ok(gapMs.p95 <= LIMIT.p95Ms && gapMs.p99 <= LIMIT.p99Ms && gapMs.max <= LIMIT.maxMs, `${name} 间隔 ${show(gapMs)}`)
        assert.ok(draws <= LIMIT.draws, `${name} 绘制 ${draws}`)
        assert.ok(triangles <= LIMIT.triangles, `${name} 三角形 ${triangles}`)
      }
      // 按峰值判：中途要了又还掉的也得在预算里。整趟的峰值不会小于任何一段
      assert.ok(Math.max(...rows.map((row) => row.peakMB)) <= peakMB && endMB <= peakMB, '峰值没有记全')
      assert.ok(peakMB <= LIMIT.textureMB, `贴图和离屏最多时 ${peakMB.toFixed(1)} MB`)
      assert.ok(start.operableMs <= LIMIT.operableMs, `${start.operableMs} ms 才能操作`)
    })
  }

  test('内核每步平均不超过 0.2 ms：整趟开完', (t) => {
    const sim = createSim(line, vehicle, options), driver = createDriver()
    let steps = 0, totalMs = 0
    while (sim.snapshot().phase !== 'finished' && steps < 45_000) {
      const command = driver(sim.snapshot()), from = performance.now()
      sim.step(command)
      totalMs += performance.now() - from
      steps++
    }
    t.diagnostic(`${steps} 步，平均 ${(totalMs / steps).toFixed(4)} ms`)
    assert.equal(sim.snapshot().phase, 'finished')
    assert.ok(totalMs / steps <= LIMIT.stepMs)
  })
})
