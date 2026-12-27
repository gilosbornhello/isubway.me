import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AreaKind, StreetTile } from '../../src/line/street-tiles.ts'
import { createRealMap, REAL_MAP, toneOf } from '../../src/world/greenery.ts'

// 没有登记用地的空地：颜色照附近真实街区里的林、草、田和裸地调，慢慢淡出去，没有一刀切的边。

/** 一公里一格，几种地从北到南各占几成 */
const tile = (i: number, j: number, shares: readonly (readonly [AreaKind, number])[]): StreetTile => {
  let from = j * 1000
  const areas = shares.map(([kind, share], id) => { const z = from, to = from += share * 1000, x = i * 1000; return { id, kind, ring: [{ x, z }, { x, z: to }, { x: x + 1000, z: to }, { x: x + 1000, z }] } })
  return { box: [i * 1000, j * 1000, (i + 1) * 1000, (j + 1) * 1000], areas, buildings: [], roads: [], junctions: [], spots: [] } as unknown as StreetTile // 只用外框、用地和楼
}
const shadeAt = (map: ReturnType<typeof createRealMap>, i: number, j: number): number[] => { const at = ((j + REAL_MAP.px / 2) * REAL_MAP.px + i + REAL_MAP.px / 2) * 4; return [...(map.tone.image.data as Uint8Array).slice(at, at + 4)] }

test('林子多的偏深绿，工地多的偏土色，城区留着原来的底色，只有水的不作数', () => {
  const wood = toneOf(tile(0, 0, [['wood', 0.9]])), grass = toneOf(tile(0, 0, [['grass', 0.9]])), bare = toneOf(tile(0, 0, [['construction', 0.9]])), town = toneOf(tile(0, 0, [['residential', 0.9], ['park', 0.1]]))
  const [red = 0, green = 0, blue = 0] = wood.color
  assert.ok(green > red && red > blue && green < (grass.color[1] ?? 0))
  assert.ok((bare.color[0] ?? 0) > (bare.color[1] ?? 0))
  assert.ok(wood.nature === 1 && town.nature > 0.05 && town.nature < 0.15)
  assert.equal(toneOf(tile(0, 0, [['water', 1]])).weight, 0)
})

test('往外一格比一格淡，相邻两格差不到四成；先读哪一格结果都一样', () => {
  const tiles = [tile(0, 0, [['wood', 1]]), tile(1, 0, [['grass', 1]]), tile(0, 1, [['farmland', 0.5], ['residential', 0.5]])], a = createRealMap(), b = createRealMap()
  a.farm(tiles)
  for (const own of [...tiles].reverse()) b.farm([own])
  assert.deepEqual([...a.tone.image.data as Uint8Array], [...b.tone.image.data as Uint8Array])
  const row = Array.from({ length: 9 }, (_, i) => shadeAt(a, -i, 0)[3] ?? 0)
  assert.ok((row[0] ?? 0) > 150 && row.at(-1) === 0)
  row.slice(1).forEach((much, i) => { const last = row[i] ?? 0; assert.ok(much <= last && last - much < 255 * 0.4, `第 ${i} 格 ${row.join(' ')}`) })
  a.farm(tiles)
  assert.deepEqual([...a.tone.image.data as Uint8Array], [...b.tone.image.data as Uint8Array], '读过的不再算一遍')
})
