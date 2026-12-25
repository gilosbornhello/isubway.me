import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser } from 'playwright'
import { createServer, type ViteDevServer } from 'vite'
import type { Replay } from '../../src/core/replay.ts'
import { line, vehicle } from '../helpers/autodriver.ts'
import { TRIP_NAMES, tripUrl } from '../reference/replays/trips.ts'
import { PACES, type Played } from '../unit/replay-frames.ts'
import { playAll, traceAll, type Trace } from './determinism.page.ts'

// 内核还没有接进正式页面，所以由开发服务器把同一份源码交给本机 Chrome

let server: ViteDevServer | undefined
let browser: Browser | undefined

before(async () => {
  server = await createServer({ logLevel: 'warn' })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  await browser?.close()
  await server?.close()
})

const replays = TRIP_NAMES.map((name) => JSON.parse(readFileSync(tripUrl(name), 'utf8')) as Replay)
const input = JSON.stringify({ line, vehicle, replays })

async function runInChrome(name: 'traceAll' | 'playAll'): Promise<string> {
  assert.ok(browser)
  const page = await browser.newPage()
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183', { waitUntil: 'networkidle' })
  // 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码
  const output = await page.evaluate<string>(`import('/tests/e2e/determinism.page.ts').then((m) => m.${name}(${JSON.stringify(input)}))`)
  assert.deepEqual(problems, [])
  assert.match(await page.evaluate<string>('navigator.userAgent'), /Chrome\//)
  await page.close()
  return output
}

test('六份标准行程：本机 Chrome 按 30、60、120 帧和随机卡顿播放，结果与记录相同', async () => {
  const inChrome = JSON.parse(await runInChrome('playAll')) as Played[][]
  assert.deepEqual(inChrome.map((list) => list.length), replays.map(() => PACES.length))
  for (const [i, list] of inChrome.entries()) {
    for (const { recorded } of list) assert.deepEqual(recorded, replays[i])
  }
  assert.deepEqual(inChrome, JSON.parse(playAll(input)))
})

test('六份标准行程：Node 与本机 Chrome 每一步的哈希、事件和最终状态都相同', async () => {
  assert.ok(browser)
  const inNode = JSON.parse(traceAll(input)) as Trace[]
  const inChrome = JSON.parse(await runInChrome('traceAll')) as Trace[]

  assert.equal(inChrome.length, 6)
  console.log(`  Chrome ${browser.version()}，Node ${process.version}`)
  for (const [i, name] of TRIP_NAMES.entries()) {
    const chrome = inChrome[i], node = inNode[i], replay = replays[i]
    assert.ok(chrome && node && replay)
    const firstDifference = node.hashes.findIndex((hash, step) => hash !== chrome.hashes[step])
    assert.equal(firstDifference, -1, `${name}：第 ${firstDifference} 步起不同`)
    assert.equal(chrome.hashes.length, replay.finalTick)
    assert.deepEqual(chrome.events, node.events)
    assert.deepEqual(chrome.finalState, node.finalState)
    assert.deepEqual(chrome.result, { isSame: true, finalTick: replay.finalTick, finalHash: replay.finalHash })
    assert.deepEqual(node.result, chrome.result)
    console.log(`  ${name}：${chrome.result.finalHash} ${chrome.finalState.phase} ${chrome.result.finalTick} 步`)
  }
})
