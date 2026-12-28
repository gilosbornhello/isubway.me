import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { resetCity } from '../../src/line/city-facts.ts'
import type { StreetKind } from '../../src/line/street-scenes.ts'
import { decodeTile } from '../../src/line/street-tiles-codec.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { strayStops } from '../../src/world/city-streets.ts'
import { createNet, isEntering, waysOfTiles, type Net } from '../../src/world/street-net.ts'
import { guidesOf, isWaitOnZebra, roadGeometry } from '../../src/world/street-paint.ts'

// 大路口的左转导向线：一臂一条，相对的两条不相交，缠在一起的路口不画；待转区不压斑马线。都只在上海，别的城照原来的。

afterEach(() => { resetCity() })

const kind = { id: 'avenue', lampM: 40 } as unknown as StreetKind // 路网只用到这两项
const fileOf = (i: number, j: number) => new URL(`../../data/shanghai/streets/tiles/t${i}_${j}.bin`, import.meta.url)
const tileOf = (i: number, j: number) => {
  const work = decodeTile(inflateRawSync(readFileSync(fileOf(i, j))), i, j)
  for (;;) { const step = work.next(); if (step.done) return step.value }
}
/** 接到路口的路可能记在邻格，和游戏里一样连邻格一起读 */
const netAt = (i: number, j: number): Net => {
  const tiles = [-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => [i + a, j + b] as const)).filter(([a, b]) => existsSync(fileOf(a, b))).map(([a, b]) => tileOf(a, b))
  return createNet(waysOfTiles(tiles, () => kind), { signals: new Set(tiles.flatMap(({ junctions }) => junctions.filter(({ signals }) => signals).map(({ id }) => id))) })
}
/** 这一格里每个有灯的路口和它的导向线 */
const drawnIn = (i: number, j: number) => {
  return [...netAt(i, j).nodes.values()].filter(({ at }) => Math.floor(at.x / 1000) === i && Math.floor(at.z / 1000) === j).map((node) => ({ node, lines: guidesOf(node) })).filter(({ lines }) => lines.length > 0)
}
const headOf = ([a, b]: readonly Flat[]): number => (a && b ? Math.atan2(b.z - a.z, b.x - a.x) : 0)
const side = (a: Flat, b: Flat, p: Flat) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)
const crosses = (one: readonly Flat[], two: readonly Flat[]): boolean => one.some((b, i) => { const a = one[i - 1]; return a !== undefined && two.some((d, k) => { const c = two[k - 1]; return c !== undefined && side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0 }) })

test('17 号线盈港东路口：两条单幅路算一臂，一臂一条左转线；北边待转区压着斑马线，那一臂不画', () => {
  assert.equal(drawnIn(-25, 4).find(({ node }) => node.id === 447350328255)?.lines.length, 3)
})
test('一臂最多一条，都往左弯，相对的两条不相交', () => {
  let pairs = 0
  for (const { node, lines } of [[-25, 4], [-27, 4], [2, -5], [14, -15], [15, 5]].flatMap(([i = 0, j = 0]) => drawnIn(i, j))) {
    assert.ok(node.kind === 'cross' && lines.length <= node.arms.length)
    for (const [k, line] of lines.entries()) {
      assert.ok(Math.sin(headOf(line.slice(-2)) - headOf(line)) < 0, `${node.id} 不是左转`)
      for (const other of lines.slice(k + 1)) if (Math.cos(headOf(line) - headOf(other)) < -0.8) { pairs++; assert.ok(!crosses(line, other), `${node.id} 相对的两条交叉`) }
    }
  }
  assert.ok(pairs >= 4, `只有 ${pairs} 对`)
})
test('线会绕出路口铺面、压到别的臂斑马线的 Y 形路口不画', () => {
  assert.equal(drawnIn(5, -8).some(({ node }) => node.id === 573758213513), false)
})
/** 一个路口里压着斑马线的待转区有几处 */
const waitsOnZebra = (net: Net, id: number): number => { const node = net.nodes.get(id); return node ? node.arms.filter(({ enter }) => enter && isWaitOnZebra(node.legs, enter.road, isEntering(enter), 9)).length : -1 }
const Y_FORK = 573758213513, YINGGANG = 447350328255
test('Y 形路口压着斑马线的那块待转区不画，盈港东路口只去掉北边一块', () => {
  assert.equal(waitsOnZebra(netAt(5, -8), Y_FORK), 1)
  assert.equal(waitsOnZebra(netAt(-25, 4), YINGGANG), 1)
})
test('只有上海这样画：别的城没有导向线，待转区和示意候车亭照原来的留着', () => {
  const net = netAt(5, -8), sizeOf = (): number => { const work = roadGeometry(net, ({ ends }) => ends.includes(Y_FORK), () => true); for (;;) { const step = work.next(); if (step.done) return step.value.geometry.getAttribute('position').count } }
  const stop = { kind: 'busStop', x: 0, z: 0 } as const, own = sizeOf()
  assert.equal(strayStops([])(stop), true)
  for (const id of ['hangzhou', 'nanjing', 'suzhou', 'beijing']) {
    resetCity({ id, files: {} })
    assert.equal(drawnIn(-25, 4).length, 0, id)
    assert.equal(waitsOnZebra(net, Y_FORK), 0, id)
    // 待转区五排、每排两点
    assert.equal(sizeOf(), own + 10, id)
    assert.equal(strayStops([])(stop), false, id)
  }
})
