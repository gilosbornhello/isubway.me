import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { cityProjection } from '../../src/line/shanghai-geo.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { checkIndex, createStreetTiles } from '../../src/line/street-tiles-load.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { bareCells } from '../../tools/street-coverage.ts'
import type { DraftTile, Step } from '../../tools/street-encode.ts'

// 水面、水中的岛、广场和公园要算画全，不然游戏会在上面立示意楼。

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
/** 米换成步 */
const box = (x0: number, z0: number, x1: number, z1: number): Step[] => [[x0 * 4, z0 * 4], [x0 * 4, z1 * 4], [x1 * 4, z1 * 4], [x1 * 4, z0 * 4]]
const tileOf = (areas: DraftTile['areas']): DraftTile => ({ i: 0, j: 0, buildings: [], roads: [], junctions: [], spots: [], areas })

test('水面和公园占大半的小格算画全，只沾一角的不算', () => {
  const cells = bareCells([tileOf([{ kind: 'water', ring: box(0, 0, 125, 125) }, { kind: 'park', ring: box(125, 0, 160, 125) }, { kind: 'residential', ring: box(500, 500, 750, 750) }])], [])
  assert.deepEqual([...cells], ['0,0'])
})

test('水中的岛没有画地面也算画全', () => {
  const pool = [box(0, 0, 250, 40), box(0, 210, 250, 250), box(0, 40, 40, 210), box(210, 40, 250, 210)].map((ring) => ({ kind: 'water' as const, ring })), island = box(40, 40, 210, 210)
  assert.equal(bareCells([tileOf(pool)], []).size, 0)
  assert.deepEqual([...bareCells([tileOf(pool)], [island])].sort(), ['0,0', '0,1', '1,0', '1,1'])
})

test('北京：大剧院的水池、广场、太和殿前后和天坛都不放示意楼', () => {
  const { toLocal } = cityProjection((read('beijing/network.json') as ShanghaiNetwork).origin), tiles = createStreetTiles(checkIndex(read('beijing/streets/index.json')), { tile: () => Promise.reject(new Error('用不着')) })
  for (const [name, lat, lon] of [['大剧院', 39.9033, 116.3836], ['人民大会堂', 39.9035, 116.3876], ['广场', 39.9035, 116.3914], ['国家博物馆', 39.904, 116.3956], ['太和殿', 39.9159, 116.3908], ['琼华岛', 39.9241, 116.3829], ['天坛', 39.8822, 116.4066]] as const) {
    const { x, y } = toLocal({ lat, lon })
    assert.equal(tiles.covers(x, -y), true, name)
  }
})

test('广州：沙面岛不放示意楼，岛上有真实的楼', () => {
  const { toLocal } = cityProjection((read('guangzhou/network.json') as ShanghaiNetwork).origin), { x, y } = toLocal({ lat: 23.10914, lon: 113.2379 }), files = readStreetFiles(fileURLToPath(new URL('../../data/guangzhou/streets', import.meta.url)))
  assert.equal(createStreetTiles(files.index, { tile: () => Promise.reject(new Error('用不着')) }).covers(x, -y), true)
  const near = decodeAll(files, []).flatMap(({ buildings }) => buildings).filter(({ ring: [first] }) => first && Math.hypot(first.x - x, first.z + y) < 200)
  assert.ok(near.length > 40, `${near.length}`)
})
