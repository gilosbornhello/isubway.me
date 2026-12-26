import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import type { PreviewServer } from 'vite'
import { FINEST_STEP_MS, serveIsolated } from './clock.ts'
import { megabytes, readAbout, readMemory, spreadOf, type Spread } from './meter.ts'
import { NAMES, REACH } from './net-clips.ts'
import { home, openNet, setQuality, type NetSeen } from './net-ride.ts'
import { drawsFor, NET_LIMIT as LIMIT, netFaultsOf, peopleIn } from './net-scene.ts'
import { loadNow, machine, SAMPLE_S, SIZE, WARM_UP_S } from './ride.ts'
import { tellWeather, watchWeather, weatherNow, type Weather } from './weather.ts'

// docs/05 第 5.1 节：全网的六个片段，生产构建、正式页面、中档、1920×1080、像素比 1。
// 每段每次都从首页重新进，各自判，不合并，不剔除。大站停车在驾驶室里和车外各采一次。
// 一趟约 8 分钟，三趟要给 browser-run 加 --minutes 30。NET_RUN=2 只写第 2 趟的名字，用来分开排队。

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/net` : null
const RUNS = process.env.NET_RUN ? [Number(process.env.NET_RUN)] : [1, 2, 3], WEATHER_S = 5

let server: PreviewServer | undefined
before(async () => {
  if (OUT) mkdirSync(OUT, { recursive: true })
  server = await serveIsolated()
})
after(() => server?.close())
const show = ({ p50, p95, p99, max }: Spread) => [p50, p95, p99, max].map((ms) => ms.toFixed(3)).join('/')
const tell = ({ station, kmh, distanceM, structure, areDoorsOpen, zoom }: NetSeen) => `${station} ${distanceM ?? ''} ${kmh} km/h ${structure}${areDoorsOpen ? ' 门开着' : ''} 镜头 ${zoom}`

describe('全网性能预算', { concurrency: 1 }, () => {
  for (const run of RUNS) for (const name of NAMES) {
    test(`第 ${run} 趟 ${name}：热身 ${WARM_UP_S} 秒、采 ${SAMPLE_S} 秒，中档`, async (t) => {
      const weatherBefore = await watchWeather(WEATHER_S), loadBefore = loadNow(), browser: Browser = await chromium.launch({ channel: 'chrome' })
      try {
        const { page, problems } = await openNet(browser)
        await home(page)
        await setQuality(page, '中')
        const shoot = async (own: string) => { if (OUT) await page.screenshot({ path: `${OUT}/${run}-${own}.png` }) }
        const clips = await REACH[name]?.(page, shoot) ?? assert.fail(name), weatherDuring: Weather = weatherNow(), last = clips.at(-1) ?? assert.fail(name)
        await shoot(last.name)
        const memory = await readMemory(page), about = await readAbout(page), peakMB = megabytes(memory.peakBytes)
        await browser.close()
        const weatherAfter = await watchWeather(WEATHER_S), isCalm = weatherBefore.isCalm && weatherAfter.isCalm
        const rows = clips.map((clip) => {
          const { frames } = clip, most = (key: 'draws' | 'triangles') => Math.max(...frames.map((frame) => frame[key]))
          return {
            name: clip.name, frames: frames.length, seconds: ((frames.at(-1)?.atMs ?? NaN) - (frames[0]?.atMs ?? NaN)) / 1000, seen: clip.seen, people: clip.drawn.map(peopleIn), faults: netFaultsOf(clip, SAMPLE_S), peakMB: megabytes(clip.peakBytes),
            workMs: spreadOf(frames.map(({ workMs }) => workMs)), scriptMs: spreadOf(frames.map(({ scriptMs }) => scriptMs)), gapMs: spreadOf(frames.map(({ gapMs }) => gapMs)), draws: most('draws'), triangles: most('triangles'),
          }
        })
        if (OUT) {
          writeFileSync(`${OUT}/${run}-${name}.json`, JSON.stringify({ run, name, quality: '中', isHeaded: false, browser: browser.version(), about, machine: machine(), loadBefore, loadAfter: loadNow(), isCalm, weatherBefore, weatherDuring, weatherAfter, memory, peakMB, limit: LIMIT, rows }, null, 2))
          writeFileSync(`${OUT}/${run}-${name}-samples.json`, JSON.stringify(clips))
        }
        t.diagnostic(`${isCalm ? '' : '这一轮作废。'}开跑前${tellWeather(weatherBefore)}`)
        t.diagnostic(`跑完后${tellWeather(weatherAfter)}`)
        t.diagnostic(`${about.gpu}，Chrome ${browser.version()} 无头，页面 ${about.pageWidth}×${about.pageHeight}、画布 ${about.width}×${about.height}，中档；贴图和离屏最多 ${peakMB.toFixed(1)} MB`)
        for (const { name: own, seen, people, frames, seconds, workMs, scriptMs, gapMs, draws, triangles } of rows) {
          t.diagnostic(`${own}：${seconds.toFixed(2)} 秒 ${frames} 帧，${seen.map(tell).join('；')}，乘客 ${people.join('→')}；整帧 ${show(workMs)}，脚本 ${show(scriptMs)}，间隔 ${show(gapMs)} ms（50/95/99/最大）；绘制 ${draws}，三角形 ${triangles}`)
        }
        assert.deepEqual(problems, [])
        assert.deepEqual([about.pageWidth, about.pageHeight, about.pixelRatio], [SIZE.width, SIZE.height, 1])
        // 中档不许偷偷缩小
        assert.deepEqual([about.width, about.height], [about.shownWidth, about.shownHeight])
        assert.ok(about.isIsolated && about.clockStepMs <= FINEST_STEP_MS, `时间戳只到 ${about.clockStepMs} ms`)
        assert.deepEqual(rows.flatMap(({ faults }) => faults), [], '采到的不是该采的那一段')
        // 超了的一次说全
        const over = rows.flatMap(({ name: own, frames, workMs, gapMs, draws, triangles }) => [
          frames < SAMPLE_S * 55 && `${own} 只采到 ${frames} 帧`,
          ...([['整帧', workMs], ['间隔', gapMs]] as const).map(([kind, ms]) => (ms.p95 > LIMIT.p95Ms || ms.p99 > LIMIT.p99Ms || ms.max > LIMIT.maxMs) && `${own} ${kind} ${show(ms)}`),
          draws > drawsFor(own) && `${own} 绘制 ${draws}，上限 ${drawsFor(own)}`,
          triangles > LIMIT.triangles && `${own} 三角形 ${triangles}`,
        ]).concat(peakMB > LIMIT.textureMB && `贴图和离屏最多时 ${peakMB.toFixed(1)} MB`).filter((words) => words !== false)
        assert.deepEqual(over, [])
      } finally {
        await browser.close()
      }
    })
  }
})
