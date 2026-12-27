import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cities, EVERY_M, look } from './rail-bore.shared.ts'

// 全部城市按次序分成四份，几份一起跑，快一些。怎么量见 rail-bore.shared.ts。

for (const city of cities.filter((_, i) => i % 4 === 3)) test(`${city}：自己洞里没有别的洞的墙`, (t) => {
  const { spots, wrong } = look(city, EVERY_M)
  t.diagnostic(`${spots} 处`)
  assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length} 处`)
})
