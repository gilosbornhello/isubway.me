import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask, isInRows, isInside, isNearRing, isNearSegment, ringOf, rowedRing } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

// 地理遮罩：示意建筑哪里不能放。只回答「这里是什么」，不生成东西。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const mask = createCityMask(city, corridor, network)
const landmark = (id: string): [number, number] => { const [x, y] = city.landmarks.find((l) => l.id === id)?.at ?? assert.fail(id); return [x / 100, -y / 100] }

test('江面：中线两侧半个河宽以内是河，留出余量后更宽', () => {
  const [huangpu, creek] = city.rivers.map((r) => pathPoints(r.points))
  for (const line of [huangpu, creek]) for (const p of line?.filter((_, i) => i % 9 === 4) ?? []) assert.ok(['river', 'sea'].includes(mask.coverAt(p.x, p.z)), `${p.x} ${p.z}`)
  const middle = huangpu?.reduce((best, p) => (Math.hypot(p.x - 4900, p.z + 3300) < Math.hypot(best.x - 4900, best.z + 3300) ? p : best)) ?? assert.fail()
  assert.equal(mask.coverAt(middle.x, middle.z), 'river')
  // 陆家嘴三座塔都在岸上
  for (const id of ['shanghai-tower', 'swfc', 'jin-mao', 'oriental-pearl']) assert.notEqual(mask.coverAt(...landmark(id)), 'river', id)
})

test('海：上海市区在岸上，机场以东是海，长江里的岛是陆地', () => {
  assert.equal(mask.isSea(0, 0), false)
  assert.equal(mask.isSea(...landmark('hongqiao-airport')), false)
  assert.equal(mask.isSea(...landmark('pudong-airport')), false)
  assert.equal(mask.isSea(60_000, 7_000), true)
  // 每座闭合岛屿的重心在陆地上；凹形岛的重心可能在外，所以只要求多数
  const islands = city.coast.filter((c) => c.closed).map((c) => pathPoints(c.points))
  const onLand = islands.filter((line) => !mask.isSea(line.reduce((s, p) => s + p.x, 0) / line.length, line.reduce((s, p) => s + p.z, 0) / line.length))
  assert.ok(onLand.length >= islands.length - 1, `${onLand.length} / ${islands.length}`)
  for (const s of network.routes.flatMap((r) => r.stops.slice(0, 1).map(() => r.id))) assert.ok(s)
})

test('海面横条与逐点判断一致', () => {
  for (const z of [-30_000, -5_000, 7_000, 25_000]) {
    const spans = mask.seaSpans(z, -50_000, 80_000)
    for (let x = -49_950; x < 80_000; x += 1_730) assert.equal(spans.some(([from, to]) => x >= from && x < to), mask.isSea(x, z), `${x} ${z}`)
  }
})

test('公园算公园，内环里不算；快速路、地面和高架轨道要让开，地下的不用', () => {
  const luxun = city.parks.find((p) => p.name === '鲁迅公园') ?? assert.fail(), outer = pathPoints(luxun.points)
  const [hole] = luxun.holes ?? [], ring = pathPoints(hole ?? assert.fail())
  const centre = (line: { x: number; z: number }[]) => [line.reduce((s, p) => s + p.x, 0) / line.length, line.reduce((s, p) => s + p.z, 0) / line.length] as const
  assert.notEqual(mask.coverAt(...centre(ring)), 'park')
  const xs = outer.map((p) => p.x), zs = outer.map((p) => p.z), kinds = new Set<string>()
  for (let x = Math.min(...xs); x < Math.max(...xs); x += 20) for (let z = Math.min(...zs); z < Math.max(...zs); z += 20) kinds.add(mask.coverAt(x, z))
  assert.ok(kinds.has('park') && kinds.size > 1)

  const road = city.expressways.find((r) => r.source === 'osm-elevated' && r.structure === 'elevated' && r.points.length > 6) ?? assert.fail(), at = pathPoints(road.points)[1] ?? assert.fail()
  assert.ok(['road', 'river', 'track'].includes(mask.coverAt(at.x, at.z)), mask.coverAt(at.x, at.z)) // 高架底下可能正好有轨道或江
  let open = 0, elevated = 0
  for (const track of network.tracks) {
    const p = pathPoints(track.points)[1]
    if (!p) continue
    const cover = mask.coverAt(p.x, p.z)
    if (track.structure === 'elevated' || track.structure === 'surface') { elevated++; assert.notEqual(cover, 'open', `way/${track.way}`) }
    else if (cover === 'open') open++
  }
  assert.ok(elevated > 100 && open > 50, `${elevated} ${open}`)
})

test('余量随要放的东西变大；有真实外框的范围写 mapped，不再放示意楼', () => {
  const [x, z] = landmark('shanghai-tower')
  assert.equal(mask.coverAt(x, z), 'landmark')
  assert.equal(mask.coverAt(x + 120, z, 60), 'landmark')
  const { westM, southM, eastM, northM } = corridor.buildingBounds
  const seen = new Set<string>()
  for (let px = westM + 30; px < eastM; px += 90) for (let pz = -northM + 30; pz < -southM; pz += 90) seen.add(mask.coverAt(px, pz))
  assert.ok(seen.has('mapped') && !seen.has('open'), [...seen].join())
})

test('查询够快：一万次以内 100 ms 左右', () => {
  // 只算自己用掉的处理器时间：整批单元十几个进程抢核时，排队等核的时间能把 30 ms 拉到 500 ms 以上，那不是查询慢
  const from = process.cpuUsage()
  for (let i = 0; i < 10_000; i++) mask.coverAt((i * 7919) % 40_000 - 20_000, (i * 104_729) % 40_000 - 20_000, 20)
  const { user, system } = process.cpuUsage(from), spentMs = (user + system) / 1000
  assert.ok(spentMs < 400, `${spentMs} ms`)
})

test('点多的环分条存边：问里外、问离边多近，和从头扫一遍的答案都一样', () => {
  // 最大的一片湾有两千多个点。边只算相邻两点之间的，首尾之间不算
  const lakes = JSON.parse(readFileSync(new URL('../../data/shenzhen/city-sights.json', import.meta.url), 'utf8')).lakes as { outline: number[] }[]
  let seed = 7, inside = 0, near = 0
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (const { outline } of lakes) {
    const ring = ringOf(outline), rowed = rowedRing(ring)
    for (let i = 0; i < 400; i++) {
      const p = ring.points[Math.floor(random() * ring.points.length)] ?? assert.fail(), x = p.x + (random() - 0.5) * 150, z = p.z + (random() - 0.5) * 150, marginM = [0, 2, 8, 60][i % 4] ?? 0
      const isIn = isInside(ring, x, z), isNear = isIn || marginM > 0 && ring.points.some((b, k) => { const a = ring.points[k - 1]; return a !== undefined && isNearSegment(x, z, a.x, a.z, b.x, b.z, marginM) })
      assert.equal(isInRows(rowed, x, z), isIn, `${x} ${z}`)
      assert.equal(isNearRing(rowed, x, z, marginM), isNear, `${x} ${z} ${marginM}`)
      if (isIn) inside++
      else if (isNear) near++
    }
  }
  assert.ok(inside > 1000 && near > 500, `${inside} ${near}`)
})
