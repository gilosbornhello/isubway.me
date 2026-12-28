import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { unpackDecks, type RoadDeckPack } from '../../src/line/road-decks.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { deckStreets } from '../../src/world/city-street-traffic.ts'
import { pointOn } from '../../src/world/city-street-plan.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { openTracks } from '../../src/world/city-viaducts.ts'
import { createDecks, createLineMap, deckBodies, deckDetail, deckMaterial, deckPiers } from '../../src/world/street-deck.ts'
import { readRise } from '../../tools/city-rise.ts'

// 高架路和轨道一上一下让得开；一幅一幅各画各的宽度；桥墩不落在轨道上。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), decks = deckStreets(unpackDecks(read<RoadDeckPack>('road-decks')), 91_000), tracks = openTracks(network, createTrackHeights(network, readRise('shanghai'))), shapes = createDecks(decks)
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
const map = createLineMap(tracks)

test('高架路和地上的轨道在平面上压着时，上下至少隔 5 米；压不开的不到百分之二', (t) => {
  let all = 0, tight = 0
  for (const deck of decks) for (let m = 5; m < deck.lengthM; m += 20) {
    const p = pointOn(deck, m)
    if (p.y < 1.4) continue
    for (const rail of map.beside(p, 10)) if (Math.abs(rail.sideM) < shapes.shapeAt(deck, m).halfM + 1.5) { all++; if (Math.abs(rail.y - p.y) < 5) tight++ }
  }
  t.diagnostic(`${all} 处压着，${tight} 处不到 5 米`)
  assert.ok(all > 300 && tight / all < 0.02, `${tight} / ${all}`)
})

test('1 号线汶水路往北，南北高架在列车上方，分两幅', () => {
  const line = tracks.find((own) => own.some((p) => Math.hypot(p.x - 340, p.z + 9900) < 60)) ?? assert.fail('没有轨道'), i = line.findIndex((p) => Math.hypot(p.x - 340, p.z + 9900) < 60), [a, b] = [line[i], line[i + 1] ?? line[i - 1]]
  if (!a || !b) assert.fail('轨道太短')
  const upper = createLineMap(decks.map(({ points }) => points)).beside({ ...a, turnRad: Math.atan2(b.z - a.z, b.x - a.x) }, 28).filter(({ y }) => y > a.y + 6)
  assert.ok(upper.length >= 2, `上面只有 ${upper.length} 幅`)
  for (const { line } of upper) assert.ok((decks[line]?.points[0]?.halfM ?? 99) < 10, '一幅画得太宽')
})

test('1 号线共富新村到汶水路：每 20 米量一次，桥面不碰列车和站棚', () => {
  const route = createShanghaiRoutes(network).route('1-fujin-road-to-xinzhuang'), above = createLineMap(decks.map(({ points }) => points)), stops = route.info.stops.map(({ m }) => m)
  let count = 0
  for (let m = 4300; m <= 11800; m += 20) {
    const p = route.poseAt(m), own = map.beside({ x: p.x, z: p.z, y: 0, turnRad: p.headingRad - Math.PI / 2 }, 4)[0]
    if (!own) continue
    count++
    // 站台外沿 5.95 米，站棚最高到轨面上 7 米；站外按车身和接触网留
    const isStation = stops.some((stop) => Math.abs(stop - m) < 110), wideM = isStation ? 5.95 : 2.2, highM = isStation ? 7 : 5.3
    for (const deck of above.beside({ x: p.x, z: p.z, y: own.y, turnRad: own.turnRad }, 20)) {
      const line = decks[deck.line]
      if (!line) continue
      const { halfM } = shapes.shapeAt(line, deck.m), bottomM = deck.y - 1.15 - halfM * 0.1 - own.y
      assert.ok(Math.abs(deck.sideM - own.sideM) - halfM >= wideM || bottomM >= highM || deck.y - own.y <= -1.6, `里程 ${m}：内沿 ${(Math.abs(deck.sideM - own.sideM) - halfM).toFixed(1)}，梁底 ${bottomM.toFixed(1)}`)
    }
  }
  assert.ok(count > 300)
})

test('断面：车道画在护栏里面；汇进来的窄路只画露在外面的一截；桥墩不落在轨道桥上', () => {
  for (const deck of decks.slice(0, 300)) for (let m = 0; m < deck.lengthM; m += 50) {
    const { halfM, lanes, laneM, left, right } = shapes.shapeAt(deck, m)
    assert.ok(lanes * laneM / 2 <= halfM - 0.9 && laneM > 2.5 && left >= -halfM - 7 && right <= halfM + 7, `${deck.id} ${m}`)
  }
  const piers = drain(deckPiers(decks, tracks, []))
  assert.ok(piers.length > 5000)
  for (const pier of piers) if (pier.baseM === 0) for (const rail of map.beside({ ...pier, y: 0 }, 3)) assert.ok(rail.y > pier.heightM || rail.y < -0.6, `(${pier.x.toFixed(0)}, ${pier.z.toFixed(0)}) 的墩子立在轨道上`)
})

test('桥面和护栏的面都朝外：背面只在剖口里露出来', () => {
  const near = decks.filter(({ points }) => points.some((p) => Math.hypot(p.x - 340, p.z + 9900) < 500)), { walls } = drain(deckDetail(near, shapes, { x: 340, z: -9900 }, 500))
  for (const geometry of [deckBodies(near), walls]) {
    const at = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), index = geometry.index ?? assert.fail('没有次序')
    let out = 0, all = 0
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index.getX(i + k)) as [number, number, number], u = [at.getX(b) - at.getX(a), at.getY(b) - at.getY(a), at.getZ(b) - at.getZ(a)] as const, v = [at.getX(c) - at.getX(a), at.getY(c) - at.getY(a), at.getZ(c) - at.getZ(a)] as const
      const face = (u[1] * v[2] - u[2] * v[1]) * normal.getX(a) + (u[2] * v[0] - u[0] * v[2]) * normal.getY(a) + (u[0] * v[1] - u[1] * v[0]) * normal.getZ(a)
      if (Math.abs(face) < 0.01) continue
      all++
      if (face > 0) out++
    }
    assert.ok(all > 500 && out / all > 0.97, `${out} / ${all}`)
  }
})

test('网格没有坏点；同一处每次都一样', () => {
  const at = { x: 340, z: -9900 }, near = decks.filter(({ points }) => points.some((p) => Math.hypot(p.x - at.x, p.z - at.z) < 700)), a = drain(deckDetail(near, shapes, at, 700)), b = drain(deckDetail(near, createDecks(decks), at, 700))
  for (const geometry of [a.paint, a.walls, deckBodies(near)]) { const list = geometry.getAttribute('position').array; assert.ok(list.length > 100 && list.every(Number.isFinite)) }
  assert.deepEqual(a.paint.getAttribute('position').array, b.paint.getAttribute('position').array)
  assert.match(deckMaterial(createCityUniforms()).fragmentShader, /openCover\(\)/)
})

test('护栏挡得住桥身的外沿：弯桥上桥身也不从墙面里戳出来，侧面没有细黑缝', (t) => {
  // 16 号线罗山路往华夏中路，跨过轨道的几幅弯桥
  const { x, z } = createShanghaiRoutes(network).route('16-dishui-lake-to-longyang-road').poseAt(53_580), near = decks.filter(({ points }) => points.some((p) => Math.hypot(p.x - x, p.z - z) < 400))
  let count = 0, worstM = 0
  for (const deck of near) {
    const { walls } = drain(deckDetail([deck], shapes, { x, z }, 400)), body = deckBodies([deck])
    const rowsOf = (geometry: typeof body, isEdge: (offM: number, halfM: number, kind: number, y: number, deckY: number) => boolean) => {
      const at = geometry.getAttribute('position'), skin = geometry.getAttribute('skin'), deckY = geometry.getAttribute('deckY')
      return Array.from({ length: at.count }, (_, i) => ({ i, x: at.getX(i), y: at.getY(i), z: at.getZ(i), offM: skin.getX(i), m: skin.getY(i), halfM: skin.getZ(i), kind: skin.getW(i), deckY: deckY.getX(i) })).filter((own) => isEdge(own.offM, own.halfM, own.kind, own.y, own.deckY))
    }
    const outer = rowsOf(walls, (offM, halfM, _, y, deckY) => Math.abs(offM) > halfM + 0.01 && y < deckY), corners = rowsOf(body, (offM, halfM, kind, y, deckY) => kind === 1 && Math.abs(offM) > halfM - 0.01 && Math.abs(y - deckY) < 0.01)
    // 只看真的连成一片的两排
    const byIndex = new Map(outer.map((own) => [own.i, own])), index = walls.index ?? assert.fail('没有次序'), pieces = Array.from({ length: index.count }, (_, k) => [byIndex.get(index.getX(k)), byIndex.get(index.getX(k - k % 3 + (k + 1) % 3))] as const).filter(([p, q]) => p && q && p.m < q.m).concat(Array.from({ length: index.count }, (_, k) => [byIndex.get(index.getX(k - k % 3 + (k + 1) % 3)), byIndex.get(index.getX(k))] as const).filter(([p, q]) => p && q && p.m < q.m))
    for (const corner of corners) for (const [a, b] of pieces) {
      if (!a || !b || a.offM * corner.offM < 0 || b.offM * corner.offM < 0 || corner.m < a.m - 0.01 || corner.m > b.m + 0.01 ) continue
      const mid = pointOn(deck, corner.m), k = (corner.m - a.m) / (b.m - a.m), wall = { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k }, long = Math.hypot(corner.x - mid.x, corner.z - mid.z) || 1
      worstM = Math.max(worstM, -((wall.x - corner.x) * (corner.x - mid.x) + (wall.z - corner.z) * (corner.z - mid.z)) / long)
      count++
    }
  }
  t.diagnostic(`${count} 处，桥身最多露出 ${worstM.toFixed(3)} 米`)
  assert.ok(count > 100 && worstM < 0.001, `${count} 处，露出 ${worstM}`)
})
