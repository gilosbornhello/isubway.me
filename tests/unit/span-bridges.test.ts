import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { sourceGaps, type CityNetwork } from '../../src/line/city-pack.ts'
import { unpackDecks } from '../../src/line/road-decks.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { hillOn, onSpan, railOn, SPAN_HALF_M, type SpanBridge, type SpanPack } from '../../src/line/span-bridges.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { OVER_M } from '../../src/world/track-settle.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { SPAN_GAP_M, spanGapM, spanSourceOf, spansOf, spanText, type SpanSource } from '../../tools/span-bridges.ts'

// 过江大桥：轨面、公路桥面和桥的样子出自同一份资料；车在桥上碰不着东西。
const CITIES = ['newyork', 'moscow'] as const, url = (city: string, name: string): URL => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = <T>(city: string, name: string): T => JSON.parse(readFileSync(url(city, name), 'utf8')) as T // 仓库里的资料，格式由各自的用例查
const visit = (city: string) => { const source: SpanSource = spanSourceOf(city) ?? assert.fail('没有桥的资料'), pack = read<SpanPack>(city, 'span-bridges'); return { source, pack, network: read<CityNetwork>(city, 'network'), rise: read<TrackRise>(city, 'track-rise'), decks: unpackDecks({ ...pack, lines: pack.lines }) } }
const all = new Map(CITIES.map((city) => [city, visit(city)] as const)), of = (city: (typeof CITIES)[number]) => all.get(city) ?? assert.fail(city)
/** 只走人和自行车的路 */
const WALKED: readonly string[] = ['footway', 'cycleway', 'pedestrian']
/** 车厢半宽连晃动，车顶离轨面 */
const CAR = { halfM: 1.7, highM: 3.9 } as const

/** 桥底下、洞口以外的地面路：路的两边沿着桥从几米到几米 */
function roadsUnder(bridge: SpanBridge, halfM: number, mostM: number): { readonly name: string; readonly from: number; readonly to: number; readonly isCar: boolean }[] {
  const found = new Map<string, { name: string; from: number; to: number; isCar: boolean }>()
  for (const { roads } of decodeAll(readStreetFiles(fileURLToPath(new URL('../../data/moscow/streets', import.meta.url))), [])) for (const road of roads) if (!road.bridge && !road.tunnel) road.points.slice(1).forEach((b, i) => {
    const a = road.points[i] ?? b, p = onSpan(bridge, a), q = onSpan(bridge, b), longM = Math.hypot(q.s - p.s, q.off - p.off), reachM = road.widthM / 2, count = Math.ceil(longM * 4)
    for (let k = 0; k <= count; k++) {
      const t = k / (count || 1), s = p.s + (q.s - p.s) * t, wideM = reachM * Math.abs(q.off - p.off) / (longM || 1)
      if (Math.abs(p.off + (q.off - p.off) * t) > halfM + reachM || s < bridge.rail.from[0] || s > mostM) continue
      const old = found.get(`${road.id}`)
      found.set(`${road.id}`, { name: road.name ?? '', from: Math.min(old?.from ?? s, s - wideM), to: Math.max(old?.to ?? s, s + wideM), isCar: !WALKED.includes(road.class) })
    }
  })
  return [...found.values()]
}

test('资料写全来源；桥面和样子与重算一字不差；只有写了资料的城才有', () => {
  for (const city of CITIES) {
    const { source, pack, rise, network } = of(city)
    assert.deepEqual(sourceGaps('river-bridges.json', source), [])
    assert.deepEqual(sourceGaps('span-bridges.json', pack), [])
    assert.equal(readFileSync(url(city, 'span-bridges'), 'utf8'), spanText(city))
    assert.deepEqual(rise.spans, spansOf(source.bridges, network.tracks))
  }
  for (const city of ['shanghai', 'beijing', 'tokyo', 'guangzhou', 'shenzhen']) assert.ok(!existsSync(new URL(`../../data/${city}/span-bridges.json`, import.meta.url)), city)
})
test('塔的间距照公开的主跨；江心轨面和塔高是说好的数', () => {
  const [w, m] = of('newyork').source.bridges.flatMap(({ towers, rail, shape }) => { const [a = 0, b = 0] = towers?.at ?? []; return shape ? [{ mainM: b - a, midM: railOn(rail, (a + b) / 2), topM: shape.topM }] : [] })
  assert.ok(w && m && Math.abs(w.mainM - 487.7) < 5 && Math.abs(m.mainM - 448) < 5)
  assert.ok(Math.abs(w.midM - 37) < 1 && Math.abs(m.midM - 26.5) < 1, `${w.midM} ${m.midM}`)
  assert.deepEqual([w.topM, m.topM], [102, 100])
})
for (const [city, count, liftM] of [['newyork', 8, 20], ['moscow', 5, 4]] as const) test(`${city}：桥上的股道都照资料那么高；资料改低 1 m、不给 spans，都量得出来`, () => {
  const { source, network, rise } = of(city), offBy = (own: TrackRise): number => spanGapM(source.bridges, network, own)
  assert.equal(rise.spans?.length, count)
  assert.ok(offBy(rise) < SPAN_GAP_M, `${offBy(rise)}`)
  assert.ok(offBy({ ...rise, spans: rise.spans?.map(([track, line]) => [track, line.map(([m, y]) => [m, y - 1] as const)] as const) ?? [] }) > SPAN_GAP_M)
  const { spans: _, ...bare } = rise
  assert.ok(offBy(bare) > liftM, `${offBy(bare)}`)
})
for (const city of CITIES) test(`${city}：车从塔柱、桁架、柱子和公路桥面中间过，两边和头顶都有空`, () => {
  const { source, network, rise, decks } = of(city)
  for (const [track] of rise.spans ?? []) for (const { x, z } of pathPoints(network.tracks[track]?.points ?? []).flatMap((b, i, all) => { const a = all[i - 1] ?? b; return Array.from({ length: 40 }, (_, k) => ({ x: a.x + (b.x - a.x) * k / 40, z: a.z + (b.z - a.z) * k / 40 })) })) for (const { rail, shape, arch, ...bridge } of source.bridges) {
    const { s, off } = onSpan(bridge, { x, z })
    if (Math.abs(off) > SPAN_HALF_M || s < rail.from[0] || s > rail.to[0]) continue
    if (arch && s > arch.posts[0] && s < arch.posts[1]) assert.ok(arch.postAtM - 0.25 - Math.abs(off) > CAR.halfM + 0.3, `${bridge.id} ${s} ${off}`)
    if (shape && s > Math.min(...shape.anchors.flat()) && s < Math.max(...shape.anchors.map(([, to]) => to))) for (const at of shape.trusses) assert.ok(Math.abs(at - off) > CAR.halfM + 0.3, `${bridge.id} ${s} ${off}`)
    for (const line of decks) line.forEach((b, i) => {
      const a = line[i - 1], p = onSpan(bridge, b), q = a && onSpan(bridge, a)
      if (!a || !q || (p.s - s) * (q.s - s) > 0 || Math.abs(p.off) > 40) return
      const t = (s - q.s) / (p.s - q.s || 1), side = Math.abs(q.off + (p.off - q.off) * t - off), y = a.y + (b.y - a.y) * t
      if (side < CAR.halfM + a.halfM && y > railOn(rail, s) + 0.3) assert.ok(y - 1.15 - a.halfM * 0.1 > railOn(rail, s) + CAR.highM, `${bridge.id} ${Math.round(s)} 路面 ${y} 轨面 ${railOn(rail, s)}`)
    })
  }
})
for (const [city, count, grounded] of [['newyork', 9, 7], ['moscow', 2, 2]] as const) test(`${city}：公路桥面两头落到地面，坡不超过 60‰；桥上的路不在地面再画一遍`, () => {
  const { decks, pack } = of(city)
  assert.equal(decks.length, count)
  assert.equal(new Set(pack.drop).size, pack.drop.length)
  for (const line of decks) line.slice(1).forEach((b, i) => { const a = line[i] ?? b, longM = Math.hypot(b.x - a.x, b.z - a.z); assert.ok(Math.abs(b.y - a.y) < longM * 0.06 + 0.11, `${a.y} ${b.y} ${longM}`) })
  // 两头接地的，纽约是曼哈顿三条、威廉斯堡外侧两条、布鲁克林两条
  assert.equal(decks.filter((line) => line[0]?.y === 0 && line.at(-1)?.y === 0).length, grounded)
})
test('麻雀山：三孔照公开尺寸，滨河路过得了汽车；山坡盖得住洞，又不冒出上面的公路，也不盖到河面', () => {
  const [bridge] = of('moscow').source.bridges, { arch, hill, rail } = bridge ?? assert.fail()
  assert.ok(bridge && arch && hill)
  assert.deepEqual(arch.springs.slice(1).map((s, i) => s - (arch.springs[i] ?? 0)), [45, 108, 45])
  // 桥底下哪儿有路，照街道资料算：路的两边沿桥到几米，就查到几米，桥多宽就看多宽。洞口往南轨道在山里，路在它上面，不算
  const under = roadsUnder(bridge, arch.deckHalfM, hill.face)
  assert.deepEqual([...new Set(under.filter(({ isCar }) => isCar).map(({ name }) => name))].sort(), ['Андреевская набережная', 'Воробьёвская набережная', 'Лужнецкая набережная'], '两岸的滨河路都量到了')
  const lowest = (rows: typeof under): number => Math.min(...rows.map(({ from, to, isCar }) => Math.min(...Array.from({ length: Math.ceil(to - from) + 1 }, (_, i) => railOn(rail, Math.min(to, from + i)))) - OVER_M[isCar ? 'car' : 'walk']))
  assert.ok(lowest(under) >= 0, JSON.stringify(under))
  // 反例：行车路要是伸到坡上轨面还不够高的地方，查得出来
  assert.ok(lowest(under.map((road) => (road.isCar ? { ...road, from: 28 } : road))) < 0)
  // 洞顶在轨面上 5 m，盖住它的土要更高，直到洞顶自己低过地面
  for (let s = hill.face; s < 696; s += 10) for (const off of [-12, 12]) if (railOn(rail, s) + 5 > 0) assert.ok(hillOn(bridge, s, off) > railOn(rail, s) + 5, `${s} ${hillOn(bridge, s, off)}`)
  for (const line of of('moscow').decks) for (const p of line) { const { s, off } = onSpan(bridge, p); if (s > hill.face && s < hill.to) assert.ok(hillOn(bridge, s, off) <= p.y, `${s} ${p.y}`) }
  for (const off of [-80, -40, 0, 40, 80]) assert.equal(hillOn(bridge, 340, off), 0)
})
test('布鲁克林桥：不算股道；塔、拱洞和边跨照公开的尺寸；两头落在街上，砌墙的地方没有街', () => {
  const { source, network, pack } = of('newyork'), own = source.bridges.find(({ id }) => id === 'brooklyn-bridge') ?? assert.fail('没有布鲁克林桥'), { towers, rail, shape, gaps = [] } = own
  assert.ok(towers && shape)
  const { at: [a, b] } = towers, { topM, arches, anchors, walls = [], legs } = shape
  assert.deepEqual(spansOf([{ ...own }], network.tracks), [])
  assert.ok(Math.abs(b - a - 486.3) < 2 && topM === 82.9 && Math.abs(railOn(rail, a) - 36.3) < 0.1 && Math.abs(railOn(rail, 0) - 41.4) < 0.1)
  const [springM = 0, apexM = 0, halfM = 0, off = 0] = arches ?? [], deckHalfM = 4.6
  assert.ok(Math.abs(apexM - railOn(rail, a) - 35.7) < 0.1 && Math.abs(halfM * 2 - 10.3) < 0.1 && springM < apexM)
  // 车道从拱洞里过，不蹭石柱；洞外面还有石柱
  assert.ok(off + halfM > 8.2 + deckHalfM && off - halfM < 8.2 - deckHalfM && (legs[1]?.[1] ?? 0) > off + halfM + 2)
  for (const [from, to] of anchors) assert.ok(Math.min(Math.abs(from - a), Math.abs(to - b), Math.abs(to - a), Math.abs(from - b)) - 283.5 < 1)
  // 墙和横街一段接一段，不重不漏
  const pieces = [...walls, ...gaps].map(([from, to]) => [from, to] as const).sort((p, q) => p[0] - q[0])
  pieces.slice(1).forEach(([from], i) => { const before = pieces[i]?.[1] ?? from; assert.ok(from === before || (before < 0 && from > 0), `${before} ${from}`) })
  // 横穿桥中线的街，都在空开的那几截里过
  const dropped = new Set(pack.drop), crossed = decodeAll(readStreetFiles('data/newyork/streets'), []).flatMap(({ roads }) => roads).filter(({ id, bridge, tunnel, widthM }) => !dropped.has(id) && !bridge && !tunnel && widthM > 5).flatMap(({ id, points }) => points.slice(1).flatMap((q, i) => {
    const u = onSpan(own, points[i] ?? q), v = onSpan(own, q)
    return u.off * v.off < 0 ? [{ id, s: u.s + (v.s - u.s) * u.off / (u.off - v.off) }] : []
  })).filter(({ s }) => s > rail.from[0] && s < 853)
  assert.ok(crossed.length > 3, `${crossed.length}`)
  for (const { id, s } of crossed) assert.ok(!walls.some(([from, to]) => s > from && s < to), `${id} ${s}`)
})
