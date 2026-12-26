import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProjection, unpackLine } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import type { CityNetwork, CityPack } from '../../src/line/city-pack.ts'
import { readCity } from '../../tools/city-packs.ts'
import { fitOf } from '../../tools/city-stop-sides.ts'
import { isAlwaysDrawn, readYard, stationTracksOf, usersOf, withYard, YARD_SOURCE } from '../../tools/city-yard.ts'
import { decodeGeo } from '../../tools/shanghai-source.ts'

// 外城地面、高架站的其余股道：只收地图里有的，一律标推定。

const CITIES = ['shenzhen', 'guangzhou', 'beijing'].map((city) => ({ city, pack: readCity(city, 'pack') as CityPack, network: readCity(city, 'network') as CityNetwork, yard: readYard(city) ?? assert.fail(city) }))

test('三座城的站内股道逐点取自公开轨道，误差不超过 1 cm；节点、来源对得上，等级都是推定', () => {
  for (const { city, network, yard, pack } of CITIES) {
    const { toLocal } = cityProjection(pack.origin), ways = new Map(yard.elements.map((own) => [own.id, own])), own = network.stationTracks ?? assert.fail(city)
    assert.ok(own.length > 0, city)
    assert.deepEqual(own, JSON.parse(JSON.stringify(stationTracksOf(yard, network, pack.origin))), city)
    assert.equal(yard.snapshot.sha256, pack.extract.sha256)
    for (const { way, part: [from, to], nodes, points, level, source, note, structure } of own) {
      const { line, marks, tags } = ways.get(way) ?? assert.fail(String(way)), raw = unpackLine(line ?? []).slice(from, to + 1).map((p) => toLocal(decodeGeo(p))), drawn = unpackLine(points)
      assert.equal(drawn.length, raw.length)
      drawn.forEach(([x, y], i) => { const p = raw[i] ?? assert.fail(); assert.ok(Math.hypot(x / 100 - p.x, y / 100 - p.y) <= 0.01, `${way} ${i}`) })
      assert.deepEqual(nodes, [from, to].map((at) => marks?.find(([index]) => index === at)?.[1]))
      assert.deepEqual([level, source], ['inferred', YARD_SOURCE])
      assert.ok(note && network.sources[source])
      assert.ok(structure === 'elevated' || structure === 'surface')
      assert.ok(!tags['tunnel'] || tags['tunnel'] === 'no')
    }
  }
})

test('只在地面、高架站收；每一股都挨着这座站，不和正在画的本线、对向重合', () => {
  for (const { city, network } of CITIES) {
    const routes = createShanghaiRoutes(network as never), seen = new Set<string>() // 只用轨道和停靠点
    for (const { id, opposite, stops } of network.routes) {
      const own = routes.route(id), back = routes.route(opposite), beside = besideTracks(network as never, id)
      for (const { station, m } of stops) for (const { way, line } of beside.filter((track) => track.station === station)) {
        const at = own.poseAt(m), middle = line[line.length >> 1] ?? assert.fail()
        assert.notEqual(at.structure, 'underground', `${city} ${station}`)
        assert.ok(line.every(({ x, z }) => Math.hypot(x - at.x, z - at.z) < 1500), `${city} ${station} ${way}`)
        // 两头会在道岔上和本线碰头，中间不会整段压着
        const apart = line.slice(1).map((p, i) => { const q = line[i] ?? middle; return { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 } }).filter(({ x, z }) => Math.min(own.project(x, z).offsetM, back.project(x, z).offsetM) > 0.5)
        assert.ok(apart.length > 0, `${city} ${id} ${station} ${way}`)
        seen.add(`${station} ${way}`)
      }
    }
    // 收进来的每一股，至少有一条交路开过去时看得见
    assert.equal(seen.size, new Set(network.stationTracks?.map(({ station, way }) => `${station} ${way}`)).size, city)
  }
})

test('没有事实子集的城市线网不变；登记坏了就报出来', () => {
  const { network, yard, pack } = CITIES[0] ?? assert.fail(), [piece] = yard.pieces
  assert.equal(readYard('tokyo'), null)
  assert.equal(withYard(network, null, pack), network)
  const spoil = (own: object) => () => stationTracksOf({ ...yard, pieces: [{ ...piece ?? assert.fail(), ...own }] }, network, pack.origin)
  assert.throws(spoil({ way: 1 }), /没有 way\/1/)
  assert.throws(spoil({ station: '没有这座站' }), /不在线网里/)
  assert.throws(spoil({ part: [1, 1] }), /的第 1 到 1 点不对/)
})

test('谁走这一股：一多半的小段对得上才算；每对交路都走的不用再列', () => {
  const links = new Map([['a', new Set(['0,0|1,0', '1,0|2,0'])], ['b', new Set(['0,0|1,0'])]])
  assert.deepEqual(usersOf([[0, 0], [1, 0], [2, 0]], links), ['a'])
  assert.deepEqual(usersOf([[2, 0], [1, 0], [0, 0]], links), ['a'])
  const routes = [['a', 'b'], ['b', 'a'], ['c', 'd'], ['d', 'c']].map(([id, opposite]) => ({ id, opposite, stops: [{ station: 's' }] })) as unknown as CityNetwork['routes'] // 只看编号、对向和停站
  assert.deepEqual([isAlwaysDrawn('s', ['a'], routes), isAlwaysDrawn('s', ['a', 'd'], routes)], [false, true])
})

test('停靠股道和站台侧：挨着就对，站台在另一侧、隔着一股道都挑得出来，没画站台的不下结论', () => {
  const at = (offM: number, cuts = 13) => ({ id: 'x', offM, cuts })
  assert.equal(fitOf('left', [at(-1.7), at(1.7)], []), 'fits')
  assert.equal(fitOf('left', [at(1.7)], []), 'wrong-side')
  assert.equal(fitOf('left', [at(-7), at(1.7)], [at(-4)]), 'behind-track')
  assert.equal(fitOf('left', [at(-7)], []), 'unseen')
  assert.equal(fitOf('both', [at(-1.7)], []), 'wrong-side')
  assert.equal(fitOf('both', [at(-1.7), at(1.7)], []), 'fits')
  assert.equal(fitOf('right', [at(1.7, 3)], []), 'unseen')
  assert.equal(fitOf(null, [at(1.7)], []), 'unseen')
})
