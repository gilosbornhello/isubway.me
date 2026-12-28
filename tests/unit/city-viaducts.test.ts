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
import { bridgeRuns, bridgeShades, coarse, HIGH_DECKS, levelled, metroDecks, metroRamps, openTracks, piersAlong, simplified, thinned, wetSpots } from '../../src/world/city-viaducts.ts'
import { readRise } from '../../tools/city-rise.ts'

// 高架的桥面、桥墩、影子，和固定种下的树。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const tracks = openTracks(network, createTrackHeights(network, readRise('shanghai'))), bridges = bridgeRuns(tracks)
/** 正线从正线上面过的那几股，写了高度的点；10 m 以内最高的一个 */
const levelSpots: readonly { x: number; z: number; y: number }[] = (readRise('shanghai')?.levels ?? []).flatMap(([track, line]) => {
  let m = 0
  return pathPoints(network.tracks[track]?.points ?? []).flatMap((p, i, all) => {
    const q = i ? all[i - 1] ?? p : p, longM = Math.hypot(p.x - q.x, p.z - q.z), steps = Math.max(1, Math.ceil(longM / 5)), fromM = m
    m += longM
    return Array.from({ length: steps }, (_, n) => (n + 1) / steps).flatMap((t) => {
      const atM = fromM + longM * t, k = line.findIndex(([end]) => end >= atM), b = line[k], a = line[k - 1] ?? b
      return a && b && atM >= (line[0]?.[0] ?? 0) ? [{ x: q.x + (p.x - q.x) * t, z: q.z + (p.z - q.z) * t, y: a[1] + (b[1] - a[1]) * (atM - a[0]) / (b[0] - a[0] || 1) }] : []
    })
  })
})
const levelNear = ({ x, z }: { x: number; z: number }): number => levelSpots.reduce((most, p) => (Math.hypot(p.x - x, p.z - z) < 10 ? Math.max(most, p.y) : most), 0)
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
  assert.ok(piers.every(({ baseM, heightM }) => baseM === 0 && heightM > 1))
  // 墩子平常不到 10 m；只有 track-levels.json 写了高度的那几股底下可以更高，也不高过写的数减掉桥厚
  for (const p of piers.filter(({ heightM }) => heightM >= 10)) assert.ok(p.heightM <= levelNear(p) - 2 + 0.06, `${p.x.toFixed(0)},${p.z.toFixed(0)} ${p.heightM}`)
  const cells = new Map<string, typeof piers>()
  for (const p of piers) { const key = `${Math.floor(p.x / 100)},${Math.floor(p.z / 100)}`; cells.set(key, [...(cells.get(key) ?? []), p]) }
  for (const own of cells.values()) own.forEach((a, i) => own.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 14.9)))
})

test('上海离开几米的两座桥，各有各的墩：补上的不挤着原来的，前面的次序不变', (t) => {
  const own = bridgeRuns(levelled(tracks)), shape = { topM: 2, wideM: 2.4, thickM: 1.8 }, before = piersAlong(own, shape), after = piersAlong(own, { ...shape, isEach: true })
  assert.deepEqual(after.slice(0, before.length), before)
  const cellOf = (v: number) => Math.floor(v / 40)
  /** 横着 7.5 米以内、顺着半跨多一点以内没有墩子托着的，连着多长 */
  const bare = (piers: typeof before): number => {
    const cells = new Map<string, typeof before>()
    for (const p of piers) { const key = `${cellOf(p.x)},${cellOf(p.z)}`, list = cells.get(key); if (list) list.push(p); else cells.set(key, [p]) }
    let longest = 0
    for (const line of own) {
      let aloneM = 0
      for (const [i, b] of line.entries()) {
        const a = line[i - 1]
        if (!a) continue
        const longM = Math.hypot(b.x - a.x, b.z - a.z), ux = (b.x - a.x) / longM, uz = (b.z - a.z) / longM, near = [-1, 0, 1].flatMap((k) => [-1, 0, 1].flatMap((n) => cells.get(`${cellOf(b.x) + k},${cellOf(b.z) + n}`) ?? []))
        const isBorne = near.some((p) => Math.abs((p.x - b.x) * ux + (p.z - b.z) * uz) < 18 && Math.abs((p.z - b.z) * ux - (p.x - b.x) * uz) < 8 && Math.abs(p.heightM + 2 - b.y) < 3)
        aloneM = isBorne ? 0 : aloneM + longM
        longest = Math.max(longest, aloneM)
      }
    }
    return longest
  }
  t.diagnostic(`多立 ${after.length - before.length} 根；没有墩子的最长一截 ${bare(before).toFixed(0)} 米，补过以后 ${bare(after).toFixed(0)} 米`)
  assert.ok(bare(before) > 500, '量错了地方')
  assert.ok(bare(after) < 45)
})

test('高架到头的地方接着往下走的引道：和桥面接上，墙脚埋进地里，过水的一截照桥画', (t) => {
  const own = levelled(tracks), ends = bridgeRuns(own).flatMap((line) => [line[0], line.at(-1)]).flatMap((p) => p ?? []), wet = wetSpots(network, readRise('shanghai')?.waters ?? [])
  const ramps = metroRamps(own, [1, 1, 1], wet), tips = ramps.flatMap(({ points }) => [points[0], points.at(-1)]).flatMap((p) => p ?? [])
  const lines = own.flatMap((line) => [line[0], line.at(-1)]).flatMap((p) => p ?? [])
  // 桥头要么接着引道，要么就是这一段轨道的尽头（下一段接着走）
  const loose = ends.filter((p) => ![...tips, ...lines].some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 0.5))
  t.diagnostic(`引道 ${ramps.length} 段，过水的 ${ramps.filter(({ depthM }) => depthM < 2).length} 段`)
  assert.deepEqual(loose, [])
  assert.ok(ramps.length > 60 && ramps.some(({ depthM }) => depthM < 2))
  for (const { points, depthM } of ramps) if (depthM > 2) for (const { y } of points) assert.ok(y - depthM < 0, '墙脚悬着')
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
