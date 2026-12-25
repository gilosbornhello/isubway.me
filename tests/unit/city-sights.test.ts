import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask, isInside, ringOf } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { Pen } from '../../src/world/city-landmarks-pen.ts'
import { drawBridges, drawCables } from '../../src/world/city-sights-bridges.ts'
import { bridgeFeet, isUnderSpan, radOf, SIGHT_DATA, sightGrounds, spotOf, type Fact } from '../../src/world/city-sights-data.ts'
import { drawSight, drawSights, hillHeightM } from '../../src/world/city-sights.ts'
import type { Flat } from '../../src/world/city-geometry.ts'

// 沿途地标：每个数有来源或理由，位置不碰露天轨道、不落水，画出来的形体不出自己的外框，高度对得上。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const { sights, bridges, hills, lakes, track, areas, sources } = SIGHT_DATA
const openTracks = network.tracks.filter(({ structure }) => structure !== 'underground').map(({ points }) => pathPoints(points))
const elevated = city.expressways.filter(({ structure }) => structure !== 'underground').map(({ points }) => pathPoints(points))
const mask = createCityMask(city, corridor, network)

function toLineM({ x, z }: Flat, line: readonly Flat[]): number {
  return line.reduce((least, b, i) => {
    const a = line[i - 1]
    if (!a) return least
    const dx = b.x - a.x, dz = b.z - a.z, square = dx * dx + dz * dz, t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / square)) : 0
    return Math.min(least, Math.hypot(x - a.x - dx * t, z - a.z - dz * t))
  }, Infinity)
}
const nearestM = (p: Flat, lines: readonly (readonly Flat[])[]) => Math.min(...lines.map((line) => toLineM(p, line)))
/** 只画一处，取出它的顶点 */
function drawn(draw: (pen: Pen) => void): [x: number, y: number, z: number][] {
  const pen = new Pen()
  draw(pen)
  return Array.from({ length: pen.position.length / 3 }, (_, i) => [pen.position[i * 3] ?? 0, pen.position[i * 3 + 1] ?? 0, pen.position[i * 3 + 2] ?? 0])
}
const all = drawn((pen) => { drawSights(pen) }), bridgePoints = drawn((pen) => { drawBridges(pen) })

test('来源：每个公开数都指到一条登记过的来源，每个推定数都写了理由', () => {
  const facts: [string, Fact][] = [
    ...sights.flatMap(({ id, parts, towers }): [string, Fact][] => [...parts.map((part): [string, Fact] => [id, part.topM]), ...(towers ? [[id, towers.topM] as [string, Fact]] : [])]),
    ...bridges.flatMap(({ id, topM, mainSpanM, cablesPerSide, lengthM, wideM }) => [topM, mainSpanM, cablesPerSide, lengthM, wideM].flatMap((fact): [string, Fact][] => (fact ? [[id, fact]] : []))),
    ...hills.flatMap(({ id, topM, radiusM }): [string, Fact][] => [[id, topM], [id, radiusM]]), ['track', track.halfM],
  ]
  assert.ok(facts.length > 50)
  for (const [id, { value, level, source, why }] of facts) {
    assert.ok(value > 0, id)
    if (level === 'public') assert.ok(source && sources[source], `${id} 的来源没有登记`)
    else assert.ok(level === 'inferred' && (why ?? '').length > 6, `${id} 没写推定理由`)
  }
  for (const { publisher, title, url, checked } of Object.values(sources)) assert.ok(publisher && title && /^https:\/\/[^/]+\/.+/.test(url) && /^\d{4}-\d\d-\d\d$/.test(checked), url)
  for (const { osm } of [...sights.flatMap(({ parts }) => parts), ...bridges, ...hills, ...lakes]) assert.match(osm, /^(way|relation|node)\/\d+$/)
  for (const { why, stations } of areas) for (const name of stations) assert.ok(why && network.stations.some((s) => s.name.zh === name), name)
})

test('数量和编号：二十处以上，不和已有地标重复', () => {
  const ids = [...sights, ...bridges, ...hills, ...lakes].map(({ id }) => id)
  assert.ok(sights.length + bridges.length >= 20)
  assert.equal(new Set([...ids, ...city.landmarks.map(({ id }) => id)]).size, ids.length + city.landmarks.length)
  for (const { name } of sights) assert.ok(!city.landmarks.some((l) => l.name.zh === name), name)
})

test('位置：外框不压江、海和露天轨道，彼此和已有地标都不叠', () => {
  const rings = sights.flatMap(({ name, parts }) => parts.map(({ outline }) => ({ name, ring: ringOf([...outline]) })))
  for (const { name, ring } of rings) {
    for (const p of ring.points) {
      assert.ok(!mask.isSea(p.x, p.z), `${name} 落在海里`)
      for (const river of city.rivers) assert.ok(toLineM(p, pathPoints(river.points)) > (river.widthM.value ?? 0) / 2, `${name} 落在江里`)
      assert.ok(nearestM(p, openTracks) > 12, `${name} 压着轨道`)
    }
    for (const line of openTracks) for (const p of line) assert.ok(!isInside(ring, p.x, p.z), `轨道穿过${name}`)
    for (const { at, name: other } of city.landmarks) if (at) assert.ok(!isInside(ring, at[0] / 100, -at[1] / 100), `${name} 压着${other.zh}`)
  }
  for (const { name, at, radiusM } of hills) assert.ok(nearestM(spotOf(at), openTracks) > radiusM.value + 12, `${name} 压着轨道`)
  for (const { name, outline } of lakes) for (const line of openTracks) for (const p of line) assert.ok(!isInside(ringOf([...outline]), p.x, p.z), `轨道穿过${name}`)
})

test('形体：不出自己的外框，不插进地里，不碰高架路面和轨道；最高处等于登记的高度', () => {
  assert.ok(all.every(([x, y, z]) => Number.isFinite(x + y + z) && y > -0.01))
  for (const sight of sights) {
    const { id, parts } = sight, place = drawSight(new Pen(), sight), own = drawn((pen) => { drawSight(pen, sight) })
    const boxes = parts.map(({ at, wideM, deepM, turnDeg }) => ({ ...spotOf(at), a: wideM / 2, b: deepM / 2, turn: radOf(turnDeg) }))
    const isHill = id === 'sheshan-basilica'
    for (const [x, y, z] of own) {
      if (isHill || y < 1) continue
      const isIn = boxes.some((box) => { const dx = x - box.x, dz = z - box.z, c = Math.cos(box.turn), s = Math.sin(box.turn); return Math.abs(dx * c + dz * s) < box.a + 4 && Math.abs(dz * c - dx * s) < box.b + 4 })
      assert.ok(isIn, `${id} 有一处伸出外框 ${x} ${y} ${z}`)
    }
    assert.ok(Math.abs(Math.max(...own.map(([, y]) => y)) - place.topM) < 1.2, `${id} ${Math.max(...own.map(([, y]) => y))} ${place.topM}`)
  }
  for (const [x, y, z] of all) if (y > 1.5) {
    assert.ok(nearestM({ x, z }, openTracks.filter((line) => line.some((p) => Math.abs(p.x - x) + Math.abs(p.z - z) < 3000))) > 6, `形体碰到轨道 ${x} ${z}`)
    assert.ok(nearestM({ x, z }, elevated.filter((line) => line.some((p) => Math.abs(p.x - x) + Math.abs(p.z - z) < 3000))) > 12.5, `形体碰到高架路 ${x} ${z}`)
  }
})

test('大桥：塔和拱脚都在江边以外，腿夹着桥面不压路；主跨下不立普通桥墩', () => {
  const huangpu = city.rivers.find(({ id }) => id === 'huangpu') ?? assert.fail(), line = pathPoints(huangpu.points)
  for (const bridge of bridges.filter(({ mainSpanM }) => mainSpanM)) {
    const feet = bridgeFeet(bridge)
    for (const foot of feet) {
      assert.ok(toLineM(foot, line) > (huangpu.widthM.value ?? 0) / 2, `${bridge.name} 的塔在水里`)
      assert.ok(nearestM(foot, openTracks) > 40, `${bridge.name} 的塔压着轨道`)
    }
    const { x, z } = spotOf(bridge.at)
    assert.ok(isUnderSpan({ x, z }))
    for (const [px, py, pz] of bridgePoints) if (py > DECK.lowM && py < DECK.highM && Math.hypot(px - x, pz - z) < 600) assert.ok(nearestM({ x: px, z: pz }, elevated.filter((l) => l.some((p) => Math.hypot(p.x - x, p.z - z) < 1500))) > 12, `${bridge.name} 碰到路面 ${px} ${pz}`)
    const top = Math.max(...bridgePoints.filter(([px, , pz]) => Math.hypot(px - x, pz - z) < 400).map(([, y]) => y))
    assert.ok(Math.abs(top - bridge.topM.value) < 4, `${bridge.name} ${top}`)
  }
  assert.ok(drawn(drawCables).every(([, y]) => y > 7))
})
const DECK = { lowM: 7.5, highM: 14 } as const

test('山：山顶到登记的高度，坡脚落到地面，教堂站在平处', () => {
  for (const hill of hills) {
    assert.equal(hillHeightM(hill, 0), hill.topM.value)
    assert.equal(hillHeightM(hill, hill.radiusM.value), 0)
  }
  const [west] = hills, basilica = sights.find(({ id }) => id === 'sheshan-basilica')?.parts[0]
  assert.ok(west && basilica)
  const a = spotOf(west.at), b = spotOf(basilica.at)
  assert.ok(hillHeightM(west, Math.hypot(a.x - b.x, a.z - b.z) + 28) > west.topM.value - 6)
})

test('占地：楼、树和街道看到的遮罩里，每处地标都不是空地', () => {
  const own = createCityMask(city, { ...corridor, water: [...corridor.water, ...sightGrounds()] }, network)
  for (const { id, parts } of sights) for (const { outline } of parts) for (const p of pathPoints([...outline])) assert.notEqual(own.coverAt(p.x, p.z, 1), 'open', id)
  for (const bridge of bridges.filter(({ mainSpanM }) => mainSpanM)) for (const foot of bridgeFeet(bridge)) assert.notEqual(own.coverAt(foot.x, foot.z), 'open', bridge.id)
})

test('用量：全部新地标加起来不多', () => {
  const pen = new Pen()
  drawSights(pen); drawBridges(pen); drawCables(pen)
  assert.ok(pen.index.length / 3 < 22_000, `${pen.index.length / 3}`)
})
