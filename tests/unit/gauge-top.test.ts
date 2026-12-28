import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import type { CityEntry } from '../../src/line/city-entry.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { CITIES } from '../../src/line/cities.ts'
import { routesFor } from '../../src/line/joined-lines.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { limitsOf } from '../../src/line/metro-limits.ts'
import { dialMaxKmh, GAUGE, needleAngle, scaleOf } from '../../src/world/gauges.ts'

// 已开各城每条线的车和限速，速度表都指得到，没有顶到头的。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
after(() => resetCity())

for (const { id, name } of CITIES) test(`${name}：每条线的车速上限和限速，两根针都不顶到头`, async () => {
  resetCity()
  if (id !== 'shanghai') {
    const entries = Object.values(await import(`../../src/line/cities/${id}.ts`) as Record<string, unknown>), entry = entries.find((own): own is CityEntry => typeof own === 'object' && own !== null && 'files' in own)
    await openEntry(entry ?? assert.fail(`${id} 没有入口`), read)
  }
  const network = id === 'shanghai' ? JSON.parse(await readFile(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as Awaited<ReturnType<typeof loadNetwork>> : await loadNetwork(read), { lines, separateLines } = network
  // 上海磁浮的资料单独一份，另在 maglev-data.test.ts 查；八通线、大兴线查贯通过来的车
  assert.deepEqual(separateLines.map((own) => own.id), id === 'shanghai' ? ['maglev'] : [])
  for (const line of lines) assert.ok(routesFor(network, line.id).length > 0, `${line.id} 没有交路`)
  for (const { id: route } of lines.flatMap((line) => routesFor(network, line.id))) {
    const { topKmh } = fleetOf(route), { rows, through } = limitsOf(route), most = dialMaxKmh(topKmh)
    for (const kmh of [topKmh, ...[...rows, ...(through?.rows ?? [])].map(([, limit]) => limit)]) {
      assert.ok(kmh < most, `${route}：${kmh} 超出 ${most} 的表`)
      assert.ok(needleAngle(kmh, most) < needleAngle(most, most), route)
    }
  }
})

test('140 以下照旧，160 的车用 0 到 180，磁浮用 0 到 450；刻度分得匀，数字隔得开', () => {
  assert.deepEqual([60, 80, 90, 100, 110, 120, 135, 140, 160].map(dialMaxKmh), [90, 90, 120, 120, 140, 140, 140, 180, 180])
  assert.equal(dialMaxKmh(430), 450)
  for (const most of [180, 450]) assert.equal(scaleOf(most).at(-1), most)
  // 每 20 写一个数，相邻两个至少隔 22 度，三位数不会碰到
  assert.ok(GAUGE.sweepDeg / 180 * 20 > 22)
})
