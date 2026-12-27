import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { mappedBlocks } from '../../src/world/city-blocks.ts'
import { deckGeometry } from '../../src/world/city-geometry.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { plantTrees } from '../../src/world/city-trees.ts'
import { bridgeRuns, bridgeShades, coarse, HIGH_DECKS, metroDecks, openTracks, piersAlong, simplified, thinned } from '../../src/world/city-viaducts.ts'
import { readRise } from '../../tools/city-rise.ts'

// 高架的桥面、桥墩、影子，和固定种下的树。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const tracks = openTracks(network, createTrackHeights(network, readRise('shanghai'))), bridges = bridgeRuns(tracks)
const lengthOf = (line: readonly { x: number; z: number }[]) => line.reduce((sum, p, i) => { const q = line[i - 1]; return q ? sum + Math.hypot(p.x - q.x, p.z - q.z) : 0 }, 0)

test('全市的轨道桥都建了，隧道不建；桥面在列车附近的细桥以内，不会穿出来', () => {
  const totalKm = bridges.reduce((sum, line) => sum + lengthOf(line), 0) / 1000
  assert.ok(totalKm > 200 && totalKm < 900, `${totalKm} km`)
  assert.ok(tracks.flat().every(({ y }) => y > -0.6))
  // exterior-way.ts 的桥：顶面在轨面下 0.42，底面在 2.1，半宽 4.7
  for (const { points, halfM, depthM } of metroDecks(bridges, [1, 1, 1])) {
    const line = bridges.find((b) => b[0]?.x === points[0]?.x && b[0]?.z === points[0]?.z) ?? assert.fail(), sunkM = (line[0]?.y ?? 0) - (points[0]?.y ?? 0)
    assert.ok(sunkM > 0.5 && sunkM + depthM < 2.1 && halfM < 4.7)
  }
})

test('桥墩落在地上、顶在桥底，上下行合用一排，不挤在一起', () => {
  const piers = piersAlong(bridges, { topM: 2, wideM: 2.4, thickM: 1.8 })
  assert.ok(piers.length > 4000 && piers.length < 30_000, `${piers.length}`)
  assert.ok(piers.every(({ baseM, heightM }) => baseM === 0 && heightM > 1 && heightM < 10))
  const cells = new Map<string, typeof piers>()
  for (const p of piers) { const key = `${Math.floor(p.x / 100)},${Math.floor(p.z / 100)}`; cells.set(key, [...(cells.get(key) ?? []), p]) }
  for (const own of cells.values()) own.forEach((a, i) => own.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 14.9)))
})

test('桥影在桥的正下方和背阳一侧，离桥越高偏得越远', () => {
  const line = [{ x: 0, y: 10, z: 0 }, { x: 0, y: 20, z: 100 }], [under, cast] = bridgeShades([line], 4, { x: -0.5, y: 0.75, z: 0.4 })
  assert.deepEqual(under?.points.map(({ x }) => x), [0, 0])
  const shifts = (cast?.points ?? []).map(({ x }) => x)
  assert.ok((shifts[0] ?? 0) > 5 && Math.abs((shifts[1] ?? 0) / (shifts[0] ?? 1) - 2) < 1e-9)
})

test('抽稀：直线只留必要的点，转弯和变坡一点不少', () => {
  const straight = Array.from({ length: 21 }, (_, i) => ({ x: i * 25, y: 9, z: 0 })), thin = thinned(straight)
  assert.ok(thin.length <= 4 && thin[0]?.x === 0 && thin.at(-1)?.x === 500)
  const bent = [...straight.slice(0, 5), { x: 120, y: 9, z: 30 }, { x: 120, y: 5, z: 90 }]
  for (const p of bent.slice(4)) assert.ok(thinned(bent).includes(p))
})

test('从高处看的桥面：去掉的每一点离留下的线都不超过说好的误差，段数少下来；桥底那一面不要', () => {
  const decks = metroDecks(bridges.map((line) => thinned(line)), [1, 1, 1]), count = (list: readonly { readonly points: readonly unknown[] }[]) => list.reduce((sum, { points }) => sum + points.length - 1, 0)
  let last = count(decks)
  for (const level of HIGH_DECKS) {
    const made = coarse(decks, level)
    made.forEach(({ points }, k) => {
      const whole = decks[k]?.points ?? []
      assert.ok(points[0] === whole[0] && points.at(-1) === whole.at(-1), '两头变了')
      let i = 0
      for (const p of whole) {
        while (i + 2 < points.length && whole.indexOf(points[i + 1] ?? p) < whole.indexOf(p)) i++
        const a = points[i] ?? p, b = points[i + 1] ?? a, d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, square = d.x ** 2 + d.y ** 2 + d.z ** 2 || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y + (p.z - a.z) * d.z) / square))
        assert.ok(Math.hypot(a.x + d.x * t - p.x, a.y + d.y * t - p.y, a.z + d.z * t - p.z) <= level.offM + 1e-6)
      }
    })
    assert.ok(count(made) < last * 0.85, `${last} 段只收到 ${count(made)} 段`)
    last = count(made)
  }
  const [one] = decks
  assert.ok(one)
  assert.equal((deckGeometry([one], true).index?.count ?? 0) * 4, (deckGeometry([one]).index?.count ?? 0) * 3)
})

test('收点：半径 300 米的弯道只收到误差以内，不会越收越歪', () => {
  const bend = Array.from({ length: 95 }, (_, i) => ({ x: 300 * Math.cos(i / 30), y: 8, z: 300 * Math.sin(i / 30) })), kept = simplified(bend, 2.5)
  // 误差 2.5 米时一折最多跨约 77 米
  assert.ok(kept.length >= 12 && kept.length <= 20, `${kept.length} 点`)
})

test('树不种在真实的楼、路和水里', () => {
  const mask = createCityMask(city, corridor, network), streets = corridor.roads.filter((r) => r.structure !== 'underground').map((r) => pathPoints(r.points)), real = mappedBlocks(corridor, mask, streets)
  const rivers = city.rivers.map(({ points, widthM }) => ({ points: pathPoints(points), halfM: (widthM.value ?? 40) / 2 })), work = plantTrees({ city, corridor, rivers, mask, real })
  let steps = 0, next = work.next()
  while (!next.done) { steps++; next = work.next() }
  const trees = next.value
  assert.ok(steps > 40 && trees.length > 5000, `${steps} 步，${trees.length} 棵`)
  for (const { x, z } of trees.filter((_, i) => i % 5 === 0)) {
    assert.ok(['mapped', 'open', 'park'].includes(mask.coverAt(x, z)))
    assert.ok(real.every((b) => Math.abs(x - b.x) > 300 || Math.abs(z - b.z) > 300 || Math.abs((x - b.x) * Math.cos(b.turnRad) + (z - b.z) * Math.sin(b.turnRad)) > b.eastWestM / 2 || Math.abs((z - b.z) * Math.cos(b.turnRad) - (x - b.x) * Math.sin(b.turnRad)) > b.northSouthM / 2), '树长在楼里')
  }
})
