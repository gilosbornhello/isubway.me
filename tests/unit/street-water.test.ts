import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { StreetIndex } from '../../src/line/street-tiles-load.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))

test('露天轨道经过的格子都有数据，跨湖没有楼和路的也有，不然水上会画示意的街道', () => {
  for (const city of ['nanjing', 'hangzhou', 'suzhou']) {
    const { tracks } = read(`${city}/network.json`) as ShanghaiNetwork, { tiles, tileM } = read(`${city}/streets/index.json`) as StreetIndex, have = new Set(tiles.map(([i, j]) => `${i},${j}`)), missing = new Set<string>()
    for (const { structure, points } of tracks) if (structure !== 'underground') pathPoints(points).forEach((b, i, all) => {
      const a = all[i - 1] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 50))
      for (let k = 0; k <= count; k++) { const key = `${Math.floor((a.x + (b.x - a.x) * k / count) / tileM)},${Math.floor((a.z + (b.z - a.z) * k / count) / tileM)}`; if (!have.has(key)) missing.add(key) }
    })
    assert.deepEqual([...missing], [], city)
  }
})
