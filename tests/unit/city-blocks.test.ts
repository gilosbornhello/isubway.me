import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createBlocks, mappedBlocks, type Block } from '../../src/world/city-blocks.ts'
import { createTrackHeights, HEIGHT_M } from '../../src/world/city-heights.ts'
import { readRise } from '../../tools/city-rise.ts'

// 示意街区和轨道高低。两样都没有资料，只要求：固定、合地形、连续、不压江河和轨道。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const mask = createCityMask(city, corridor, network), routes = createShanghaiRoutes(network)
const stops = network.routes.flatMap((r) => { const route = routes.route(r.id); return r.stops.map(({ m }) => { const { x, z } = route.poseAt(m); return { x, z } }) })
const blocks = createBlocks({ mask, stops })
const cornersOf = ({ x, z, eastWestM, northSouthM, turnRad }: Block) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a = 0, b = 0]) => {
  const right = a * eastWestM / 2, down = b * northSouthM / 2
  return [x + right * Math.cos(turnRad) - down * Math.sin(turnRad), z + right * Math.sin(turnRad) + down * Math.cos(turnRad)] as const
})
const far = Array.from({ length: blocks.rowCount }, (_, i) => blocks.farRow(i)).flat()

test('远处的示意体块：固定不变，数量有数，不压江、海、公园、道路、地面轨道和地标', () => {
  assert.deepEqual(createBlocks({ mask, stops }).farRow(Math.floor(blocks.rowCount / 2)), blocks.farRow(Math.floor(blocks.rowCount / 2)))
  assert.ok(far.length > 8_000 && far.length < 24_000, `${far.length}`)
  for (const block of far.filter((_, i) => i % 7 === 0)) {
    assert.equal(mask.coverAt(block.x, block.z), 'open')
    for (const [x, z] of cornersOf(block)) assert.ok(!['river', 'sea', 'track'].includes(mask.coverAt(x, z)), `${x} ${z}`)
    assert.ok(block.heightM >= 6 && block.heightM < 260)
  }
})

test('市中心密而高，远郊疏而矮', () => {
  const around = (x: number, z: number, radiusM: number) => far.filter((b) => Math.hypot(b.x - x, b.z - z) < radiusM)
  const mean = (list: Block[]) => list.reduce((s, b) => s + b.heightM, 0) / list.length
  const centre = around(2500, -2900, 5000), suburb = around(-20_000, 12_000, 8000)
  assert.ok(centre.length / 25 > 3 * suburb.length / 64, `${centre.length} ${suburb.length}`)
  assert.ok(suburb.length > 0 && mean(centre) > mean(suburb) * 1.3, `${mean(centre)} ${mean(suburb)}`)
})

test('近处的街区：成排、朝向一致、种类分明；同一格从哪边看都一样', () => {
  const cell = blocks.nearCells(6500, 2500, 1500), all = cell.flatMap((c) => c.blocks)
  assert.ok(all.length > 150 && all.length < 6000, `${all.length}`)
  assert.ok(new Set(all.map((b) => b.kind)).size >= 3)
  for (const { blocks: own } of cell) assert.ok(new Set(own.map((b) => b.turnRad)).size <= 1, '一个街区里朝向不一')
  const slabs = cell.map((c) => c.blocks.filter((b) => b.kind === 'slab')).filter((l) => l.length > 3)
  assert.ok(slabs.length > 3 && slabs.every((l) => l.every((b) => b.eastWestM > b.northSouthM * 1.8)), '行列式住宅应当长边朝南')
  const again = new Map(blocks.nearCells(7300, 2900, 1500).map((c) => [c.key, c.blocks]))
  const shared = cell.filter((c) => again.has(c.key))
  assert.ok(shared.length > 10)
  for (const c of shared) assert.deepEqual(again.get(c.key), c.blocks)
  for (const b of all) for (const [x, z] of cornersOf(b)) assert.ok(!['river', 'sea', 'track', 'road'].includes(mask.coverAt(x, z)), `${b.kind} ${x} ${z}`)
})

test('同一格里的楼互不相叠', () => {
  for (const { blocks: own } of blocks.nearCells(2500, -4200, 1500)) {
    own.forEach((a, i) => own.slice(i + 1).forEach((b) => {
      if (a.baseM !== b.baseM) return // 塔楼站在裙房上
      const dx = b.x - a.x, dz = b.z - a.z, right = dx * Math.cos(a.turnRad) + dz * Math.sin(a.turnRad), down = dz * Math.cos(a.turnRad) - dx * Math.sin(a.turnRad)
      assert.ok(Math.abs(right) >= (a.eastWestM + b.eastWestM) / 2 - 0.01 || Math.abs(down) >= (a.northSouthM + b.northSouthM) / 2 - 0.01, `${a.kind} ${b.kind}`)
    }))
  }
})

test('有资料的楼照资料：位置不动，高度用公开值，外框压到路上的收小', () => {
  const real = mappedBlocks(corridor, mask)
  assert.ok(real.length > 3000 && real.length <= corridor.buildings.rows.length)
  const [first] = real, row = corridor.buildings.rows.find((r) => r[1] / 100 === first?.x && -r[2] / 100 === first.z)
  assert.ok(first && row)
  for (const b of real) assert.ok(b.kind === 'mapped' && b.heightM > 0 && b.eastWestM > 1 && b.northSouthM > 1)
  const onRoad = real.filter((b) => mask.coverAt(b.x, b.z) === 'road').length
  assert.ok(onRoad / real.length < 0.02, `${onRoad}`)
})

test('轨道高低：地下低于地面，高架高于路面，过渡平顺，首尾和岔口接得上', () => {
  const rise = readRise('shanghai'), heights = createTrackHeights(network, rise), SAG_M = 0.06
  for (const info of [...network.routes].filter((r) => r.line !== 'maglev')) {
    const route = routes.route(info.id), at = heights.along(info.id)
    // 正线从正线上面过的几处可以高过平常的高架，只到 source/supplements/track-levels.json 里写的数；画面前后取平均，两头 45 m 以内坡脚多出几厘米
    const raised = (rise?.levels ?? []).flatMap(([track, line]) => { const startM = info.tracks.includes(track) ? heights.startOf(info.id, track) : NaN, ys = line.map(([, y]) => y); return startM >= 0 ? [{ fromM: startM + (line[0]?.[0] ?? 0) - 45, toM: startM + (line.at(-1)?.[0] ?? 0) + 45, topM: Math.max(HEIGHT_M.elevated, ...ys) + SAG_M }] : [] })
    const capAt = (m: number): number => raised.reduce((most, own) => (m >= own.fromM && m <= own.toM ? Math.max(most, own.topM) : most), HEIGHT_M.elevated + 0.01)
    let last = at(0)
    for (let m = 10; m <= route.lengthM; m += 10) {
      const y = at(m)
      assert.ok(Math.abs(y - last) <= 0.55, `${info.id} ${m}：10 m 里差 ${Math.abs(y - last)} m`)
      assert.ok(y >= HEIGHT_M.underground - 0.01 && y <= capAt(m), `${info.id} ${m}：${y} m`)
      last = y
    }
    // 同一种结构连续够长时，中间就是那种高度
    for (const { fromM, toM, structure } of route.structures) {
      if (toM - fromM < 4000 || structure === 'unknown') continue
      assert.ok(Math.abs(at((fromM + toM) / 2) - HEIGHT_M[structure]) < 0.5, `${info.id} ${structure}`)
    }
    if (route.loop) assert.ok(Math.abs(at(0) - at(route.lengthM - 0.01)) < 0.1)
  }
  // 共用同一段轨道的两条交路，高度相同
  const three = network.routes.filter((r) => r.line === '3'), four = network.routes.filter((r) => r.line === '4')
  const shared = three.flatMap((a) => four.flatMap((b) => a.tracks.filter((t) => b.tracks.includes(t)).map((t) => [a.id, b.id, t] as const)))
  assert.ok(shared.length > 0)
  for (const [a, b, track] of shared) assert.ok(Math.abs(heights.along(a)(heights.startOf(a, track) + 5) - heights.along(b)(heights.startOf(b, track) + 5)) < 1e-6)
})
