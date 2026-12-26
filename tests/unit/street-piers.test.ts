import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { Block } from '../../src/world/city-blocks.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { bridgeRuns, levelled, openTracks, piersAlong } from '../../src/world/city-viaducts.ts'
import { createGround, piersOffRoads, type Ground } from '../../src/world/street-piers.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { readRise } from '../../tools/city-rise.ts'

const pier = (x: number, z: number): Block => ({ x, z, eastWestM: 1.8, northSouthM: 2.4, heightM: 8, baseM: 0, turnRad: 0, kind: 'mapped', tone: 0 })
const road = (z: number, widthM: number, own: Partial<Ground['roads'][number]> = {}): Ground['roads'][number] => ({ class: 'primary', points: [{ x: -200, z }, { x: 200, z }], widthM, bridge: false, tunnel: false, ...own })
const feet = (list: readonly Block[]) => list.filter(({ baseM }) => baseM === 0)

test('桥墩：两边是车道、中间有隔离带的，留在中间不动', () => {
  const ground = createGround({ roads: [road(-8, 10), road(8, 10)], junctions: [] })
  assert.deepEqual(piersOffRoads([pier(0, 0)], ground), [pier(0, 0)])
})
test('桥墩：桥偏到车行道上面，两边各立一根，横梁跨过去，顶面不高过原来', () => {
  const ground = createGround({ roads: [road(3, 12)], junctions: [] }), out = piersOffRoads([pier(0, 0)], ground)
  assert.equal(feet(out).length, 2)
  for (const { x, z } of feet(out)) assert.ok(ground.clearOf({ x, z }, 5) >= 0.6)
  assert.equal(Math.max(...out.map(({ baseM, heightM }) => baseM + heightM)), 8)
})
test('桥墩：路口里不立，顺着桥挪开；挪不开就空过去', () => {
  const at = { at: { x: 0, z: 0 } }, out = piersOffRoads([pier(0, 0)], createGround({ roads: [road(0, 9)], junctions: [at] }))
  assert.equal(feet(out).length, 2)
  for (const { x, z } of feet(out)) assert.ok(Math.hypot(x, z) > 9)
  assert.deepEqual(piersOffRoads([pier(0, 0)], createGround({ roads: [road(0, 60)], junctions: [] })), [])
})
test('桥墩：桥上、地下的路和人行道不用让', () => {
  const roads = [road(0, 12, { bridge: true }), road(0, 12, { tunnel: true }), road(0, 4, { class: 'footway' })]
  assert.equal(piersOffRoads([pier(0, 0)], createGround({ roads, junctions: [] })).length, 1)
})

test('纽约：全部高架的桥墩让完以后，没有一根在车行道里，也没有压路口；轨道不动', () => {
  const network = JSON.parse(readFileSync(new URL('../../data/newyork/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork, problems: string[] = []
  const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('../../data/newyork/streets', import.meta.url))), problems), ground = createGround({ roads: tiles.flatMap(({ roads }) => roads), junctions: tiles.flatMap(({ junctions }) => junctions) })
  const tracks = levelled(openTracks(network, createTrackHeights(network, readRise('shanghai')))), piers = piersAlong(bridgeRuns(tracks), { topM: 2, wideM: 2.4, thickM: 1.8 }), after = piersOffRoads(piers, ground)
  const inRoad = (list: readonly Block[]) => feet(list).filter((own) => ground.clearOf(own, own.northSouthM / 2) < own.northSouthM / 2).length
  assert.deepEqual(problems, [])
  assert.ok(inRoad(piers) > 0)
  assert.equal(inRoad(after), 0)
  // 空过去的不能多，不然桥像悬着
  const isLost = piers.map((pier) => piersOffRoads([pier], ground).length === 0), lost = isLost.filter(Boolean).length
  assert.ok(lost < piers.length * 0.03, `空了 ${lost} / ${piers.length}`)
})
