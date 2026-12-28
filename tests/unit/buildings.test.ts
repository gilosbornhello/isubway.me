import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { InstancedBufferGeometry, Vector3 } from 'three'
import { dice, realBody, schematicBody, shopFront, type Body } from '../../src/world/building-body.ts'
import { frontsOf } from '../../src/world/building-fronts.ts'
import type { RealRoad } from '../../src/line/street-tiles.ts'
import { createBuildings } from '../../src/world/building-herd.ts'
import { PART_FLOATS, roofGroups, wallGroups, type Group } from '../../src/world/building-parts.ts'
import { areaM2, frameOf, isWithin, tidied, toEdgeM } from '../../src/world/building-shape.ts'
import { takenBy } from '../../src/world/building-yield.ts'
import type { Block, BlockKind } from '../../src/world/city-blocks.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { checkIndex, createStreetTiles } from '../../src/line/street-tiles-load.ts'

// 楼的形状和部件：示意的不超出给它的长方形，真的照资料的外圈；部件贴着墙、立在屋面里；挑着画和全画，留下的东西一样。

const KINDS: readonly BlockKind[] = ['lane', 'slab', 'tower', 'podium', 'office', 'shed', 'mapped', 'crown', 'shop', 'house']
const SIZE: Readonly<Partial<Record<BlockKind, readonly [number, number, number]>>> = { slab: [52, 12.5, 18], tower: [30, 20, 66], podium: [70, 55, 17], office: [40, 36, 90], crown: [11, 8, 4.5], house: [12, 9, 6.5], lane: [28, 11, 9], shed: [60, 30, 10] }
const blockOf = (kind: BlockKind, i: number): Block => { const [eastWestM, northSouthM, heightM] = SIZE[kind] ?? [40, 13, 12]; return { x: i * 137, z: i * 61, eastWestM, northSouthM, heightM, baseM: 0, turnRad: i * 0.7, kind, tone: (i * 0.37) % 1 } }
const blocks = KINDS.flatMap((kind, k) => Array.from({ length: 24 }, (_, i) => blockOf(kind, k * 24 + i))), bodies = blocks.map((block) => schematicBody(block) ?? assert.fail(block.kind))
const partsOf = (groups: readonly Group[]) => groups.flatMap((group) => Array.from({ length: group.count }, (_, i) => ({ group, data: [...group.data.subarray(i * PART_FLOATS, (i + 1) * PART_FLOATS)] })))

test('示意楼的轮廓：都在给它的长方形里，不再只有矩形，也有带院子的；同一栋永远一样', () => {
  bodies.forEach((body, i) => {
    const { x, z, eastWestM, northSouthM, turnRad } = blocks[i] ?? assert.fail(), c = Math.cos(turnRad), s = Math.sin(turnRad)
    for (const p of body.outer) { const dx = p.x - x, dz = p.z - z; assert.ok(Math.abs(dx * c + dz * s) <= eastWestM / 2 + 0.01 && Math.abs(dz * c - dx * s) <= northSouthM / 2 + 0.01) }
  })
  assert.ok(bodies.filter(({ outer }) => outer.length > 4).length > bodies.length * 0.35)
  assert.ok(bodies.some(({ holes }) => holes.length > 0))
  assert.deepEqual(schematicBody(blocks[30] ?? assert.fail()), bodies[30])
})

test('墙首尾相接围成一圈，都朝外；屋面正好盖住平面', () => {
  for (const { outer, holes, walls, roof, look } of bodies) {
    for (const { a, b, outX, outZ } of walls) { const p = { x: (a.x + b.x) / 2 + outX * 0.05, z: (a.z + b.z) / 2 + outZ * 0.05 }; assert.ok(!isWithin(outer, p) || holes.some((hole) => isWithin(hole, p)), '墙朝里') }
    if (look.roofKind !== 'flat') continue
    const covered = roof.reduce((sum, { at: [a, b, c, d] }) => sum + areaM2([a, b, c]) + areaM2([a, c, d]), 0), own = areaM2(outer) - holes.reduce((sum, hole) => sum + areaM2(hole), 0)
    assert.ok(Math.abs(covered - own) < own * 0.01, `${covered} ${own}`)
  }
})

test('凹形的真楼照资料画：外圈一个点不挪，高度照给的', () => {
  const ring = [{ x: 0, z: 0 }, { x: 0, z: 40 }, { x: 14, z: 40 }, { x: 14, z: 14 }, { x: 50, z: 14 }, { x: 50, z: 0 }]
  for (const own of [ring, [...ring].reverse()]) {
    const body = realBody({ id: 71, ring: own, heightM: 21, use: 'slab' }) ?? assert.fail()
    assert.deepEqual(new Set(body.outer.map(({ x, z }) => `${x},${z}`)), new Set(ring.map(({ x, z }) => `${x},${z}`)))
    assert.equal(body.topM, 21)
    assert.equal(body.walls.length, 6)
  }
  assert.equal(realBody({ id: 1, ring: [{ x: 0, z: 0 }, { x: 1, z: 0 }], heightM: 9, use: 'other' }), null)
  assert.deepEqual(tidied([{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 }]).length, 4)
  const { wideM, deepM } = frameOf(ring)
  assert.deepEqual([wideM, deepM], [50, 40])
})

test('部件：墙上的贴着墙面、不高过女儿墙；屋顶上的在屋面以内', () => {
  let count = 0
  for (const body of bodies) {
    for (const { group, data: [x = 0, z = 0, y = 0, , w = 0, h = 0, d = 0, seenM = 0] } of partsOf(wallGroups(body, 0))) {
      count++
      assert.ok(toEdgeM(body.outer, { x, z }) < 0.02 || body.holes.some((hole) => toEdgeM(hole, { x, z }) < 0.02), '没贴着墙')
      assert.ok(y >= -0.2 && y + h <= body.topM + body.look.parapetM + 1.3 && w > 0 && d > 0 && seenM <= 440, `${body.look.style} ${y} ${h}`)
      assert.ok(Math.hypot(x - group.x, y - group.y, z - group.z) <= group.radiusM + Math.max(h, 0))
    }
    if (body.look.style === 'crown') continue // 构架罩在机房外面
    for (const { data: [x = 0, z = 0] } of partsOf(roofGroups(body, 0))) { count++; assert.ok(isWithin(body.outer, { x, z }) || toEdgeM(body.outer, { x, z }) < 0.6, `${body.look.style} 的屋顶件在外面`) }
  }
  assert.ok(count > bodies.length * 60, `${count}`)
})

test('不重样：同类楼的颜色、阳台、开间有好多种；同一小区的墙色相近', () => {
  const kinds = (pick: (body: Body) => unknown) => new Set(bodies.filter(({ look: { style } }) => style === 'slab').map((body) => JSON.stringify(pick(body)))).size
  assert.ok(kinds(({ look }) => look.wall) > 12)
  assert.ok(kinds(({ look: { period, phase, closed } }) => [period, phase, closed]) > 8)
  const estate = Array.from({ length: 6 }, (_, i) => schematicBody({ ...blockOf('slab', i), estate: 77 })?.look ?? assert.fail())
  for (const { wall, period, trim } of estate) { assert.equal(period, estate[0]?.period); assert.deepEqual(trim, estate[0]?.trim); wall.forEach((v, k) => { assert.ok(Math.abs(v - (estate[0]?.wall[k] ?? 0)) < 0.16) }) }
  const mean = Array.from({ length: 4000 }, (_, i) => dice(i % 63, Math.floor(i / 63), 901)).reduce((a, b) => a + b, 0) / 4000
  assert.ok(Math.abs(mean - 0.5) < 0.02)
})

const uniforms = createCityUniforms(), sun = uniforms.sun?.value as Vector3
const herdWith = (list: readonly Block[]) => { const herd = createBuildings(uniforms, sun, { shadow: 1, contact: 2 }), lot = herd.add(list); return { herd, lot } }
const counts = (herd: ReturnType<typeof createBuildings>) => herd.meshes.map((mesh) => (mesh.visible ? (mesh.geometry as InstancedBufferGeometry).instanceCount : 0))
const street = Array.from({ length: 60 }, (_, i): Block => ({ ...blockOf(KINDS[i % 5] ?? 'slab', i), x: (i % 12) * 62, z: Math.floor(i / 12) * 70, turnRad: 0 }))

test('每帧只抄一次：不动就不重抄，走近了部件变多，走远了收掉；撤下以后一样不剩', () => {
  const { herd, lot } = herdWith(street), view = (x: number, y: number) => ({ focus: { x, z: 130 }, eye: { x, y, z: 165 }, reachM: 2000, realM: 0, sight: null })
  herd.crop(view(300, 15))
  const near = counts(herd)
  herd.crop(view(301, 15))
  assert.deepEqual(counts(herd), near)
  assert.ok((near[5] ?? 0) > 500, near.join())
  herd.crop(view(300, 1500))
  assert.deepEqual(counts(herd).slice(5), [0, 0, 0])
  assert.ok(herd.partScale > 0.2 && herd.partScale <= 1)
  herd.crop(view(6000, 15))
  assert.deepEqual(counts(herd).filter((n) => n > 0), [])
  herd.drop(lot)
  herd.crop(view(300, 15))
  assert.deepEqual(counts(herd).filter((n) => n > 0), [])
  herd.dispose()
})

test('让位先判好再换，和当场判一样；判的时候画面不动，换的时候不再问', () => {
  const box = [0, 0, 400, 400] as const, view = { focus: { x: 300, z: 130 }, eye: { x: 300, y: 15, z: 165 }, reachM: 2000, realM: 1500, sight: null }, left = (x: number) => x < 330
  const shown = (isAhead: boolean) => {
    const { herd } = herdWith(street)
    herd.crop(view)
    const before = counts(herd)
    let asked = 0
    const isTaken = ({ x }: Body) => { asked++; return left(x) }
    if (isAhead) { for (const _ of herd.weigh(isTaken, box)); herd.crop(view); assert.deepEqual(counts(herd), before); assert.ok(asked > 0); asked = 0 }
    herd.yieldTo(isTaken, box)
    assert.equal(asked === 0, isAhead)
    herd.crop(view)
    const after = counts(herd)
    assert.notDeepEqual(after, before)
    herd.dispose()
    return after
  }
  assert.deepEqual(shown(true), shown(false))
})

test('真实街道：楼画全了的片区示意楼全让开，其余只让压着真楼、真路的', async () => {
  const root = new URL('../../data/shanghai/streets/', import.meta.url), index = checkIndex(JSON.parse(readFileSync(new URL('index.json', root), 'utf8')))
  const tiles = createStreetTiles(index, { tile: async (key) => { const file = readFileSync(new URL(`tiles/${key}.bin`, root)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer } }, { nextFrame: async () => {} })
  // 画全了的格子里有的大半是公园和水面，没几栋楼。固定取楼密的一格
  const [i = 0, j = 0] = index.tiles.find(([col, row, , , cover]) => col === -15 && row === 1 && /^f+$/.test(cover)) ?? assert.fail('没有画全的格子'), x = i * 1000 + 500, z = j * 1000 + 500
  await tiles.want(x, z, 10)
  const loaded = tiles.near(x, z, 10), isTaken = takenBy(tiles, loaded), at = (px: number, pz: number) => schematicBody({ ...blockOf('slab', 1), x: px, z: pz }) ?? assert.fail()
  assert.ok(isTaken(at(x, z)) && !isTaken(at(x + 3000, z)))
  const buildings = loaded.flatMap((tile) => tile.buildings), real = buildings.flatMap((b) => realBody(b) ?? [])
  assert.ok(real.length > 50 && real.length > buildings.length * 0.98, `${real.length} / ${buildings.length}`)
  const open = takenBy({ ...tiles, covers: () => false }, loaded), first = loaded[0]?.buildings[0]?.ring[0] ?? assert.fail()
  assert.ok(open(at(first.x, first.z)))
  tiles.dispose()
})

test('沿街的墙底下才开店：朝着街、够近、不在路上', () => {
  const roads: RealRoad[] = [{ id: 1, points: [{ x: -200, z: 0 }, { x: 200, z: 0 }], class: 'pedestrian', lanes: 0, lanesLevel: 'inferred', widthM: 8, oneway: false, bridge: false, tunnel: false, layer: 0, ends: [-1, -1] }]
  // 一排排挨着街放，隔得远近不同；北边的楼南墙朝街
  const shopsAt = (gapM: number, list = roads) => Array.from({ length: 12 }, (_, i) => { const x = -190 + i * 32, south = -4 - gapM; return realBody({ id: 900 + i, ring: [{ x, z: south - 12 }, { x, z: south }, { x: x + 24, z: south }, { x: x + 24, z: south - 12 }], heightM: 17, use: 'slab' }, frontsOf(list)) ?? assert.fail() })
  const walls = shopsAt(5).flatMap((body) => body.walls.filter((wall) => wall.hasShops))
  assert.ok(walls.length >= 6, `只有 ${walls.length} 面`)
  for (const { outZ, role } of walls) { assert.ok(outZ > 0.9, '店开在了背街的墙上'); assert.ok(role < 2) }
  for (const gapM of [1, 30]) assert.equal(shopsAt(gapM).flatMap((body) => body.walls.filter((wall) => wall.hasShops)).length, 0, `${gapM} 米也开了店`)
  assert.equal(shopsAt(5, roads.map((road) => ({ ...road, bridge: true }))).flatMap((body) => body.walls.filter((wall) => wall.hasShops)).length, 0, '桥下面开了店')
  // 招牌压在二楼窗台下面，不挡窗
  for (const { look } of shopsAt(5)) { const { openM, signM } = shopFront(look); assert.ok(openM + signM <= look.storeyM * (1 + look.sill) + 0.01 || signM === 0.5) }
})

test('机器认的外框：近似长方形的收成同样大的长方形，差得多的和人画的照原样', () => {
  const rough = [{ x: 0, z: 0 }, { x: 0.8, z: 12.4 }, { x: 14, z: 12.9 }, { x: 30, z: 12 }, { x: 29.3, z: 0.6 }, { x: 15, z: -0.7 }], bent = [{ x: 0, z: 0 }, { x: 0, z: 30 }, { x: 10, z: 30 }, { x: 10, z: 10 }, { x: 40, z: 10 }, { x: 40, z: 0 }]
  const outerOf = (ring: typeof rough, outlineLevel?: string) => realBody({ id: 5, ring, heightM: 18, use: 'slab', ...(outlineLevel && { outlineLevel }) })?.outer ?? assert.fail()
  const own = outerOf(rough, 'inferred')
  assert.equal(own.length, 4)
  assert.ok(Math.abs(areaM2(own) / areaM2(tidied(rough)) - 1) < 0.01)
  assert.deepEqual(outerOf(rough), tidied(rough))
  assert.deepEqual(outerOf(bent, 'inferred'), tidied(bent))
})
