import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AUTO, createAutoScale, pixelRatioFor, TIERS, tierOf } from '../../src/world/quality.ts'

// T12 画质档和「自动」的规则，照 docs/02 第 11.6 节。只算数，不碰显卡。

test('三档的参数和技术设计的表一字不差；自动从中档开始', () => {
  const rows = (['low', 'medium', 'high'] as const).map((name) => {
    const { scale, aheadM, lamps, hasPost, hasShadow, crowd } = TIERS[name]
    return [scale, aheadM, lamps, hasPost, hasShadow, crowd]
  })
  assert.deepEqual(rows, [[0.7, 240, 2, false, false, 12], [1, 360, 4, true, false, 24], [1, 360, 4, true, true, 40]])
  assert.deepEqual([TIERS.low.isSmoother, TIERS.medium.isSmoother, TIERS.high.isSmoother], [false, false, true], '只有高档抗锯齿更高')
  assert.equal(tierOf('auto'), TIERS.medium)
  assert.equal(tierOf('low'), TIERS.low)
})

/** 一直喂同样的帧耗时，返回每次变化发生在第几秒、变成多少 */
function feed(auto: ReturnType<typeof createAutoScale>, costMs: number | ((i: number) => number), seconds: number, fromMs = 0, everyMs = 1000 / 60) {
  const changes: [number, number][] = []
  let last = auto.scale
  for (let i = 0; i * everyMs < seconds * 1000; i++) {
    const nowMs = fromMs + i * everyMs
    auto.note(typeof costMs === 'number' ? costMs : costMs(i), nowMs)
    if (auto.scale !== last) changes.push([(nowMs - fromMs) / 1000, auto.scale])
    last = auto.scale
  }
  return changes
}

test('自动：连续 3 秒的 95% 分位超过 18 ms 才降 0.1，一次只降一格，最低 0.6', () => {
  const auto = createAutoScale(), changes = feed(auto, 19, 30)
  assert.deepEqual(changes.map(([, scale]) => scale), [0.9, 0.8, 0.7, 0.6])
  changes.forEach(([atS], i) => assert.ok(Math.abs(atS - 3 * (i + 1)) < 0.15, `第 ${i + 1} 次在 ${atS} 秒`))
  assert.equal(auto.scale, AUTO.least)
  assert.deepEqual(feed(createAutoScale(), 19, 2.9), [], '不到 3 秒不动')
  assert.deepEqual(feed(createAutoScale(), 18, 30), [], '正好 18 不算超过')
})

test('自动：偶尔慢几帧不降，超过 5% 才算', () => {
  assert.deepEqual(feed(createAutoScale(), (i) => (i % 25 === 0 ? 40 : 14), 30), [], '4% 的慢帧')
  assert.equal(feed(createAutoScale(), (i) => (i % 14 === 0 ? 40 : 14), 4)[0]?.[1], 0.9, '7% 的慢帧')
})

test('自动：低于 12 ms 持续 10 秒才升 0.1，最高 1.0；中间一打断就重新算', () => {
  const auto = createAutoScale()
  feed(auto, 25, 6.5)
  assert.equal(auto.scale, 0.8)
  const changes = feed(auto, 11, 40, 10_000)
  assert.deepEqual(changes.map(([, scale]) => scale), [0.9, 1])
  assert.ok((changes[0]?.[0] ?? 0) >= 10, `${changes[0]?.[0]} 秒就升了`)
  assert.ok((changes[1]?.[0] ?? 0) - (changes[0]?.[0] ?? 0) >= 10)
  const interrupted = createAutoScale()
  feed(interrupted, 25, 3.2)
  feed(interrupted, 11, 9, 10_000)
  feed(interrupted, 15, 1, 19_000) // 中间有一秒不到 12
  assert.deepEqual(feed(interrupted, 11, 9, 20_000), [], '断过以后不满 10 秒')
  assert.deepEqual(feed(createAutoScale(), 13, 60), [], '12 和 18 之间不动')
})

test('自动：暂停、切走再回来，之前的帧不算数；换档时从 1.0 重来', () => {
  const auto = createAutoScale()
  feed(auto, 25, 2.5)
  assert.deepEqual(feed(auto, 25, 2.5, 60_000), [], '隔了一分钟，前后凑不成连续 3 秒')
  feed(auto, 25, 10, 70_000)
  assert.ok(auto.scale < 1)
  auto.reset()
  assert.equal(auto.scale, 1)
})

test('画布像素：屏幕像素比不超过 2，再乘档位和自动的比例；大窗口总像素有上限', () => {
  assert.equal(pixelRatioFor({ width: 1920, height: 1080, devicePixelRatio: 1, scale: 1 }), 1)
  assert.equal(pixelRatioFor({ width: 1920, height: 1080, devicePixelRatio: 1, scale: 0.7 }), 0.7)
  assert.equal(pixelRatioFor({ width: 800, height: 600, devicePixelRatio: 3, scale: 1 }), 2)
  const ratio = pixelRatioFor({ width: 1920, height: 1080, devicePixelRatio: 2, scale: 1 })
  assert.ok(ratio > 1 && ratio < 2 && 1920 * 1080 * ratio * ratio <= AUTO.mostPixels + 1, `${ratio}`)
  assert.equal(pixelRatioFor({ width: 3840, height: 2160, devicePixelRatio: 1, scale: 1 }), 1, '像素比 1 的大屏不缩')
  // 高档一个像素两个样点：上限低一些，样点总数仍比中档多
  const smoother = pixelRatioFor({ width: 1600, height: 900, devicePixelRatio: 2, scale: 1, isSmoother: true }), plain = pixelRatioFor({ width: 1600, height: 900, devicePixelRatio: 2, scale: 1 })
  assert.ok(smoother < plain && 2 * smoother ** 2 > plain ** 2, `${smoother} ${plain}`)
  assert.equal(pixelRatioFor({ width: 1920, height: 1080, devicePixelRatio: 1, scale: 1, isSmoother: true }), 1)
})
