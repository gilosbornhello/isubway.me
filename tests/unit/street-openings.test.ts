import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { dressCity } from '../../src/world/city-style.ts'
import { createNet, waysOfTiles } from '../../src/world/street-net.ts'
import type { StreetKind } from '../../src/line/street-scenes.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

const problems: string[] = [], AT = { x: -12476, z: 7583 }
const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('../../data/shanghai/streets', import.meta.url))), problems).filter(({ box: [west, north, east, south] }) => AT.x > west - 300 && AT.x < east + 300 && AT.z > north - 300 && AT.z < south + 300)
/** 九新公路在沪松公路两幅车道当中的 41 米，和它路口外面接着的一段 */
const OPENING = 33521336431, STREET = 33521336606
const kind = { lampM: 30 } as StreetKind // 这里只看宽窄，别的用不到

test('大路两幅车道当中的开口没有人行道，两头的路口几乎接上；路口外面的街照旧', () => {
  assert.deepEqual(problems, [])
  const ways = waysOfTiles(tiles, () => kind), byId = new Map(ways.map((way) => [way.id, way])), opening = byId.get(OPENING) ?? assert.fail(), street = byId.get(STREET) ?? assert.fail()
  assert.deepEqual([opening.isOpening, opening.walkL, opening.walkR], [true, 0, 0])
  assert.ok(street.isOpening === undefined && street.walkL > 0 && street.walkR > 0)
  const road = createNet(ways).roads.find(({ id }) => id === OPENING) ?? assert.fail()
  assert.ok(road.lengthM - road.cut[0] - road.cut[1] < road.lengthM * 0.1, `还剩 ${road.lengthM - road.cut[0] - road.cut[1]} 米`)
})
test('有自己楼样子的城不走这一条', () => {
  dressCity({ buildings: {} } as unknown as Parameters<typeof dressCity>[0]) // 只看有没有给
  try { assert.equal(waysOfTiles(tiles, () => kind).filter(({ isOpening }) => isOpening).length, 0) } finally { dressCity(null) }
})
