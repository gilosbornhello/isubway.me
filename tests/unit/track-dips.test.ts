import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { CityNetwork } from '../../src/line/city-pack.ts'
import { unpackDecks, type RoadDeckPack } from '../../src/line/road-decks.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath } from '../../src/world/exterior-path.ts'
import { dipOf, dipsOf, readRise } from '../../tools/city-rise.ts'

// 磁浮从南六公路立交底下过的一截：轨面压低，车不碰桥，坡顺，梁下的匝道仍过得了车。
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) // 仓库里
const network = read('network') as CityNetwork, decks = unpackDecks(read('road-decks') as RoadDeckPack), rise = readRise('shanghai')
const source = read('source/supplements/track-dips') as { readonly sources: Readonly<Record<string, unknown>>; readonly dips: readonly (Parameters<typeof dipOf>[0] & { readonly above: { readonly level: string; readonly source: string }; readonly height: { readonly level: string; readonly source: string } })[] }
/** 半个车宽；车顶离梁顶连悬浮；梁高 */
const TRAIN = { halfM: 1.85, topM: 3.36, beamM: 2.2 }, SPEED_MS = 300 / 3.6, STEP_M = 2, NODE_M = 25
const dip = source.dips[0] ?? assert.fail('没有压低的地方')

/** 每 2 m 量一次桥面到车身的净空，最小的一处 */
function leastM(rails: NonNullable<typeof rise>): { readonly m: number; readonly gapM: number; readonly route: string } {
  const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, rails)
  let least = { m: 0, gapM: Infinity, route: '' }
  for (const { id, line, lengthM } of network.routes) if (line === 'maglev') {
    const { frame } = createRoutePath(routes.route(id), heights.along(id)), near = decks.flatMap((deck) => deck.slice(1).map((b, i) => ({ a: deck[i] ?? b, b })))
    for (let from = 0; from < lengthM; from += 200) {
      const middle = frame.at(from + 100), close = near.filter(({ a, b }) => Math.min(a.x, b.x) < middle.x + 130 && Math.max(a.x, b.x) > middle.x - 130 && Math.min(a.z, b.z) < middle.z + 130 && Math.max(a.z, b.z) > middle.z - 130)
      for (let m = from; m < Math.min(lengthM, from + 200); m += STEP_M) for (const { a, b } of close) {
        const own = frame.at(m), dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((own.x - a.x) * dx + (own.z - a.z) * dz) / (dx * dx + dz * dz || 1))), halfM = a.halfM + (b.halfM - a.halfM) * t
        if (Math.hypot(a.x + dx * t - own.x, a.z + dz * t - own.z) > halfM + TRAIN.halfM) continue
        // 桥面以下是梁，和 street-deck.ts 画的一样厚
        const upM = a.y + (b.y - a.y) * t - own.y, gapM = Math.max(upM - 1.15 - halfM * 0.1 - TRAIN.topM, -TRAIN.beamM - upM)
        if (gapM < least.gapM) least = { m, gapM, route: id }
      }
    }
  }
  return least
}

test('谁在上面是公开的，高低是推定的，来源都在', () => {
  assert.deepEqual([dip.above.level, dip.height.level], ['public', 'inferred'])
  for (const own of [dip.above.source, dip.height.source]) assert.ok(source.sources[own], own)
})
test('先凹后凸，接得上、没有折角，坡和竖向加速度不超过论文建议', () => {
  const { toM, most, at } = dipOf(dip)
  assert.ok(Math.abs(at(0) - dip.lowM) < 1e-9 && at(toM + 1) === dip.usualM && most < 0.1, `${most}`)
  for (let m = 1; m < toM + 20; m++) {
    const rate = (at(m + 1) - 2 * at(m) + at(m - 1)) * SPEED_MS ** 2
    assert.ok(rate < 1.2 && rate > -0.6, `${m} ${rate}`)
  }
})
test('画出来的轨面照样顺：时速 300 公里，凹坡、凸坡都在论文建议以内', () => {
  const heights = createTrackHeights(network, rise)
  for (const [track, line] of dipsOf('shanghai', network).spans) for (const { id } of network.routes.filter(({ tracks }) => tracks.includes(track))) {
    const at = heights.along(id), fromM = heights.startOf(id, track) + (line[0]?.[0] ?? 0), toM = fromM + (line.at(-1)?.[0] ?? 0) - (line[0]?.[0] ?? 0)
    let low = Infinity
    for (let m = fromM - 50; m < toM + 50; m += 5) {
      const rate = (at(m + NODE_M * 2) - 2 * at(m) + at(m - NODE_M * 2)) / (NODE_M * 2) ** 2 * SPEED_MS ** 2
      assert.ok(rate < 1.2 && rate > -0.6, `${id} ${m} ${rate}`)
      low = Math.min(low, at(m))
    }
    assert.ok(Math.abs(low - dip.lowM) < 0.05, `${low}`)
  }
})
test('磁浮两个方向从头到尾，公路桥都不碰车；不压低的话量得出来', () => {
  assert.ok(rise)
  const own = leastM(rise), { spans: _, ...flat } = rise, before = leastM(flat)
  assert.ok(own.gapM > 0.5, `${own.route} ${own.m} ${own.gapM}`)
  assert.ok(before.gapM < 0, `${before.gapM}`)
})
test('压低段里从梁下过的路，净高仍有 4.5 m', () => {
  const heights = createTrackHeights(network, rise)
  let count = 0
  for (const [track, line] of dipsOf('shanghai', network).spans) for (const [on, atM] of rise?.roads ?? []) {
    if (on !== track || atM < (line[0]?.[0] ?? 0) || atM > (line.at(-1)?.[0] ?? 0)) continue
    const route = network.routes.find(({ tracks }) => tracks.includes(track)) ?? assert.fail('没有交路'), y = heights.along(route.id)(heights.startOf(route.id, track) + atM)
    count++
    assert.ok(y - TRAIN.beamM > 4.45, `${track} ${atM} ${y}`)
  }
  assert.ok(count >= 6, `${count}`)
})
