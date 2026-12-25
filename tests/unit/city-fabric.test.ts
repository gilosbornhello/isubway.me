import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createBlocks, mappedBlocks, type Block } from '../../src/world/city-blocks.ts'
import { createDirections } from '../../src/world/city-districts.ts'

// 街区的层次：片区朝向不同、沿江平行于江岸、地标周围是写字楼和绿地、江边留出滨水带。全部是示意，但要排得合理。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const mask = createCityMask(city, corridor, network), routes = createShanghaiRoutes(network)
const stops = network.routes.flatMap((r) => { const route = routes.route(r.id); return r.stops.map(({ m }) => { const { x, z } = route.poseAt(m); return { x, z } }) })
const huangpu = pathPoints(city.rivers.find(({ id }) => id === 'huangpu')?.points ?? assert.fail())
const LUJIAZUI = { x: 5900, z: -3500 }
const blocks = createBlocks({ mask, stops, guides: [huangpu], cores: [LUJIAZUI] })

interface Box { readonly x: number; readonly z: number; readonly eastWestM: number; readonly northSouthM: number; readonly turnRad: number }
const cornersOf = ({ x, z, eastWestM, northSouthM, turnRad: t }: Box) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a = 0, b = 0]) => {
  const right = a * eastWestM / 2, down = b * northSouthM / 2
  return { x: x + right * Math.cos(t) - down * Math.sin(t), z: z + right * Math.sin(t) + down * Math.cos(t) }
})
/** 斜放的两个矩形叠了多深，不叠为 0 或负 */
function overlapM(a: Box, b: Box): number {
  let least = Infinity
  for (const { turnRad } of [a, b]) for (const angle of [turnRad, turnRad + Math.PI / 2]) {
    const along = (box: Box) => cornersOf(box).map((p) => p.x * Math.cos(angle) + p.z * Math.sin(angle)), p = along(a), q = along(b)
    least = Math.min(least, Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q)))
  }
  return least
}
const fold = (a: number) => a - Math.round(a / (Math.PI / 2)) * Math.PI / 2

test('走向：取附近线段的方向，折到正负 45 度以内；够不着为 null', () => {
  const lines = createDirections([[{ x: 0, z: 0 }, { x: 1000, z: 200 }], [{ x: 5000, z: 0 }, { x: 5000, z: 900 }]])
  assert.ok(Math.abs((lines.near(500, 160, 300) ?? 9) - Math.atan2(200, 1000)) < 1e-9)
  assert.ok(Math.abs(lines.near(5100, 400, 300) ?? 9) < 1e-9)
  assert.equal(lines.near(2500, 3000, 300), null)
})

test('各片街区朝向有明显差别，不是一整片平行的板楼', () => {
  const turns = [...new Set(blocks.nearCells(1500, -3000, 6000).flatMap((c) => c.blocks.map((b) => b.turnRad)))]
  assert.ok(turns.length >= 12, `${turns.length} 种朝向`)
  assert.ok(Math.max(...turns) - Math.min(...turns) > 0.5)
})

test('沿江的街区平行于江岸', () => {
  const lines = createDirections([huangpu])
  let near = 0, along = 0
  for (const cell of blocks.nearCells(4500, -2500, 5000)) {
    const [first] = cell.blocks, river = lines.near(cell.x, cell.z, 700)
    if (!first || river === null) continue
    near++
    if (Math.abs(fold(first.turnRad - river)) < 0.4) along++
  }
  assert.ok(near > 20 && along / near > 0.6, `${along}/${near}`)
})

test('片区之间也互不相叠；地块盖住自己的楼，地块之间留出街道', () => {
  const cells = blocks.nearCells(1500, -4500, 1500)
  const flat = cells.flatMap((c) => c.blocks.filter((b) => b.baseM === 0))
  flat.forEach((a, i) => flat.slice(i + 1).forEach((b) => { if (Math.hypot(a.x - b.x, a.z - b.z) < 200) assert.ok(overlapM(a, b) < 0.01, `${a.kind} ${b.kind}`) }))
  const parcels = cells.flatMap((c) => (c.parcel ? [c.parcel] : []))
  assert.ok(parcels.length > cells.length * 0.9)
  parcels.forEach((a, i) => parcels.slice(i + 1).forEach((b) => { if (Math.hypot(a.x - b.x, a.z - b.z) < 500) assert.ok(overlapM(a, b) < 0.01) }))
  for (const { blocks: own, parcel } of cells) if (parcel) for (const b of own) for (const p of cornersOf(b)) {
    const dx: number = p.x - parcel.x, dz: number = p.z - parcel.z, c = Math.cos(parcel.turnRad), s = Math.sin(parcel.turnRad)
    assert.ok(Math.abs(dx * c + dz * s) <= parcel.eastWestM / 2 + 0.1 && Math.abs(dz * c - dx * s) <= parcel.northSouthM / 2 + 0.1, `${b.kind} 伸出地块`)
  }
})

test('地标周围是写字楼、高楼和绿地，没有里弄和厂房；全市也有一些绿地', () => {
  const uses = blocks.nearCells(LUJIAZUI.x, LUJIAZUI.z, 800).map((c) => c.parcel?.use)
  assert.ok(uses.length > 8 && uses.every((use) => use !== 'lane' && use !== 'shed' && use !== 'slab'), uses.join())
  assert.ok(uses.includes('green') && uses.filter((use) => use === 'office').length >= uses.length * 0.35, uses.join())
  const all = blocks.nearCells(0, -6000, 5000).map((c) => c.parcel?.use), share = all.filter((use) => use === 'green').length / all.length
  assert.ok(share > 0.04 && share < 0.25, `${share}`)
  assert.ok(new Set(all).size >= 5)
})

test('江边让出滨水带，不把楼盖到岸线上', () => {
  let seen = 0
  for (const cell of blocks.nearCells(5700, -3500, 2500)) for (const b of cell.blocks) {
    seen++
    for (const p of cornersOf(b)) assert.notEqual(mask.coverAt(p.x, p.z, 38), 'river')
  }
  assert.ok(seen > 100)
})

test('楼有高低和收顶：屋顶小间站在自己的楼上，里弄是坡顶的一类', () => {
  const cells = blocks.nearCells(4000, -5500, 3000), all = cells.flatMap((c) => c.blocks), crowns = all.filter((b) => b.kind === 'crown')
  assert.ok(crowns.length > 40)
  for (const { blocks: own } of cells) for (const top of own.filter((b) => b.kind === 'crown')) {
    const host = own.find((b) => Math.abs(b.baseM + b.heightM - top.baseM) < 0.01 && Math.hypot(b.x - top.x, b.z - top.z) < 12)
    assert.ok(host && top.eastWestM < host.eastWestM && top.northSouthM < host.northSouthM)
  }
  const slabs = all.filter((b) => b.kind === 'slab')
  assert.ok(new Set(slabs.map((b) => Math.round(b.eastWestM))).size > 8, '板楼一样长')
})

test('树：不在楼里，不在水里、路上和轨道上；固定不变', () => {
  const cells = blocks.nearCells(1500, -4500, 700), trees = blocks.nearTrees(1500, -4500, 700), own = cells.flatMap((c) => c.blocks)
  assert.ok(trees.length > 200 && trees.length < 6000, `${trees.length}`)
  assert.deepEqual(blocks.nearTrees(1500, -4500, 700), trees)
  for (const tree of trees) {
    assert.ok(['open', 'park'].includes(mask.coverAt(tree.x, tree.z)))
    assert.ok(own.every((b) => Math.hypot(b.x - tree.x, b.z - tree.z) > 120 || overlapM(b, { ...tree, eastWestM: 1, northSouthM: 1 }) < 0), '树长在楼里')
  }
})

test('有资料的楼：按最近的街道摆正，外接矩形仍与资料相符；挨着的屋顶不在同一平面', () => {
  const streets = corridor.roads.filter((r) => r.structure !== 'underground').map((r) => pathPoints(r.points)), real = mappedBlocks(corridor, mask, streets)
  assert.ok(real.length > 3000)
  assert.ok(real.filter((b) => Math.abs(b.turnRad) > 0.05).length > real.length * 0.4)
  const rows = new Map(corridor.buildings.rows.map((r) => [`${r[1] / 100},${-r[2] / 100}`, r]))
  for (const b of real) {
    const row = rows.get(`${b.x},${b.z}`) ?? assert.fail('位置动了'), corners = cornersOf(b)
    const wide = Math.max(...corners.map((p) => p.x)) - Math.min(...corners.map((p) => p.x)), deep = Math.max(...corners.map((p) => p.z)) - Math.min(...corners.map((p) => p.z))
    assert.ok(wide <= Math.max(5, row[3] / 100 + 0.5) && deep <= Math.max(5, row[4] / 100 + 0.5), `${row[0]} 比资料大`)
  }
  const low = (b: Block) => real.filter((o) => o !== b && Math.abs(o.x - b.x) < 60 && Math.abs(o.z - b.z) < 60 && o.heightM === b.heightM && overlapM(o, b) > 0)
  assert.equal(real.filter((_, i) => i % 9 === 0).filter((b) => low(b).length > 0).length, 0)
})
