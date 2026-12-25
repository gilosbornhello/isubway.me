import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPace } from '../../src/world/quality.ts'

// 「自动」量的是什么：只量真在动的帧；没有计时扩展时用栅栏估显卡用了多久，不拿两帧的间隔充数。
// 显卡和时钟都是假的，一帧花多少由测试定。只要碰了读回像素就报错。

const FRAME_MS = 1000 / 60
const DONE = 0x9119, NOT_YET = 0x9118

function bench({ hasTimer = false } = {}) {
  let nowMs = 0, gpuMs = 5, freeAtMs = 0, isLost = false
  let calls: { readonly atMs: number; readonly run: () => void }[] = []
  const alive = new Set<object>(), doneAt = new Map<object, number>()
  const issue = (): object => {
    const item = {}
    freeAtMs = Math.max(nowMs, freeAtMs) + gpuMs // 显卡一件件做
    alive.add(item)
    doneAt.set(item, freeAtMs)
    return item
  }
  const isDone = (item: object) => (doneAt.get(item) ?? Infinity) <= nowMs
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_STATUS: 0x9114, SIGNALED: DONE, QUERY_RESULT: 0x8866, QUERY_RESULT_AVAILABLE: 0x8867,
    getExtension: () => (hasTimer ? {} : null), isContextLost: () => isLost, flush() {}, getParameter: () => false,
    fenceSync: issue, getSyncParameter: (item: object) => (isDone(item) ? DONE : NOT_YET), deleteSync: (item: object) => { alive.delete(item) },
    createQuery: issue, beginQuery() {}, endQuery() {}, deleteQuery: (item: object) => { alive.delete(item) },
    getQueryParameter: (item: object, name: number) => (name === 0x8867 ? isDone(item) : gpuMs * 1e6),
    readPixels() { throw new Error('不许读回像素') }, finish() { throw new Error('不许干等显卡') },
  }
  const clock = {
    now: () => nowMs,
    later(run: () => void, ms: number) {
      const call = { atMs: nowMs + ms, run }
      calls.push(call)
      return () => { calls = calls.filter((other) => other !== call) }
    },
  }
  const pace = createPace(gl as unknown as WebGL2RenderingContext, clock) // 只实现用到的那几个
  const advance = (ms: number): void => {
    const until = nowMs + ms
    for (;;) {
      const next = calls.filter(({ atMs }) => atMs <= until).sort((a, b) => a.atMs - b.atMs)[0]
      if (!next) break
      calls = calls.filter((call) => call !== next)
      nowMs = Math.max(nowMs, next.atMs)
      next.run()
    }
    nowMs = until
  }
  return {
    pace, alive,
    get pending() { return calls.length },
    set gpuMs(ms: number) { gpuMs = ms },
    lose() { isLost = true },
    advance,
    /** 画这么多秒，返回每次变化在第几秒、变成多少 */
    roll(seconds: number, { isIdle = false, everyMs = FRAME_MS } = {}): [number, number][] {
      const changes: [number, number][] = [], fromMs = nowMs
      let last = pace.scale
      while (nowMs - fromMs < seconds * 1000) {
        pace.run(() => undefined, isIdle)
        advance(everyMs)
        if (pace.scale !== last) changes.push([(nowMs - fromMs) / 1000, pace.scale])
        last = pace.scale
      }
      return changes
    },
  }
}

for (const hasTimer of [false, true]) {
  const name = hasTimer ? '有计时扩展' : '没有计时扩展'
  test(`${name}：画面不动、每 0.1 秒才画一次，过 15 秒一格不降，也不留东西`, () => {
    const own = bench({ hasTimer })
    own.gpuMs = 40 // 闲着的显卡会降频，量出来反而慢，更不能算
    assert.deepEqual(own.roll(15, { isIdle: true, everyMs: 100 }), [])
    assert.equal(own.pace.scale, 1)
    assert.deepEqual([own.alive.size, own.pending], [0, 0])
  })

  test(`${name}：播放时显卡慢，每满 3 秒降一格；快了以后每满 10 秒升一格，回到 1`, () => {
    const own = bench({ hasTimer })
    own.gpuMs = 25
    const down = own.roll(6.5)
    assert.deepEqual(down.map(([, scale]) => scale), [0.9, 0.8])
    assert.ok((down[0]?.[0] ?? 0) >= 3 && (down[0]?.[0] ?? 9) < 3.4, `${down[0]?.[0]}`)
    own.gpuMs = 5
    own.pace.interrupt()
    const up = own.roll(24)
    assert.deepEqual(up.map(([, scale]) => scale), [0.9, 1])
    assert.ok((up[0]?.[0] ?? 0) >= 10 && (up[0]?.[0] ?? 99) < 10.6, `${up[0]?.[0]}`)
  })

  test(`${name}：暂停一下再接着放，前后凑不成连续 3 秒、10 秒`, () => {
    for (const restS of [0.3, 20]) {
      const own = bench({ hasTimer })
      own.gpuMs = 25
      assert.deepEqual(own.roll(2.5), [])
      assert.deepEqual(own.roll(restS, { isIdle: true, everyMs: 100 }), [])
      assert.deepEqual(own.roll(2.5), [], `停了 ${restS} 秒`)
      assert.equal(own.roll(1)[0]?.[1], 0.9, '连续满 3 秒照样降')
      own.gpuMs = 5
      own.pace.interrupt()
      own.roll(9)
      own.roll(restS, { isIdle: true, everyMs: 100 })
      assert.deepEqual(own.roll(9), [])
      assert.equal(own.roll(2)[0]?.[1], 1)
    }
  })
}

test('没有计时扩展：60 Hz 下 5 ms 的帧量得出是快的，15 ms 的帧不升也不降', () => {
  const own = bench()
  own.gpuMs = 25
  own.roll(3.3)
  assert.equal(own.pace.scale, 0.9)
  own.gpuMs = 15
  own.pace.interrupt()
  assert.deepEqual(own.roll(30), [])
})

test('没有计时扩展：等着的栅栏有上限，用完就删；关掉或丢了画面时一个不剩', () => {
  const own = bench()
  own.gpuMs = 200
  own.roll(2)
  assert.ok(own.alive.size > 0 && own.alive.size <= 4, `${own.alive.size}`)
  own.pace.dispose()
  assert.deepEqual([own.alive.size, own.pending], [0, 0])
  const lost = bench()
  lost.gpuMs = 200
  lost.roll(0.1)
  lost.lose()
  lost.advance(1000)
  lost.roll(1)
  assert.equal(lost.pending, 0, '丢了画面还在一直问')
  assert.equal(lost.pace.scale, 1)
})
