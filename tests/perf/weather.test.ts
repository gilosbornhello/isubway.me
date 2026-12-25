import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync } from 'node:fs'
import { test } from 'node:test'
import { gpuOf, othersOf, tellWeather, watchWeather } from './weather.ts'

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/weather` : null

test('机况只留数字：认得出显卡占用，不算浏览器和自己，不留程序名', () => {
  assert.equal(gpuOf('"PerformanceStatistics" = {"Tiler Utilization %"=12,"Device Utilization %"=97}'), 97)
  assert.equal(gpuOf('没有'), null)
  const others = othersOf(' 99.5 Some App\n 60.0 node\n 80.1 Google Chrome He\n 50.0 other\n  3.2 small\n')
  assert.deepEqual(others, { busyOthers: 2, othersCpu: 153 })
})

/** 只记录，不判断：机器忙不忙不是代码的对错 */
test('现在的机况，记 10 秒', async (t) => {
  const calm = await watchWeather(10)
  t.diagnostic(tellWeather(calm))
  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    appendFileSync(`${OUT}/weather.jsonl`, `${JSON.stringify(calm)}\n`)
  }
  assert.equal(calm.samples.length, 10)
})
