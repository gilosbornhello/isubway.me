import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { withAdded } from '../../src/line/added-lines.ts'
import { unpackDecks, type RoadDeckPack } from '../../src/line/road-decks.ts'
import type { RouteGeometry } from '../../src/line/shanghai-route.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { LEAST_GAP_M } from '../../tools/airport-shape.ts'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { tracksOf } from '../../src/world/building-yield.ts'
import { createRoutePath, withMate } from '../../src/world/exterior-path.ts'
import { wideOutline } from '../../src/world/rail-wide.ts'
import { before, EAST, open, pack, routes, WEST } from './airport.shared.ts'

// 市域机场线的轨道：弯顺、两股不相碰、坡不陡、洞口只有一处，别的线高低一毫米不动。
const rise = JSON.parse(readFileSync(new URL('../../data/shanghai/track-rise.json', import.meta.url), 'utf8')) as TrackRise
const heights = createTrackHeights(open, withAdded(rise)), BOTH = [EAST, WEST]
const each = (route: RouteGeometry, stepM: number, roomM = 0): number[] => Array.from({ length: Math.floor((route.lengthM - 2 * roomM) / stepM) }, (_, i) => roomM + i * stepM)

test('弯道：前后各 40 m 量，半径都在 600 m 以上，没有折角', (t) => {
  for (const route of BOTH.map((id) => routes.route(id))) {
    const radii = each(route, 10, 50).map((m) => { const [a, b, c] = [m - 40, m, m + 40].map((at) => route.poseAt(at)); if (!a || !b || !c) return Infinity; const turn = Math.atan2(c.z - b.z, c.x - b.x) - Math.atan2(b.z - a.z, b.x - a.x); return 40 / Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) })
    t.diagnostic(`${route.info.id} 最小半径 ${Math.min(...radii).toFixed(0)} m`)
    assert.ok(Math.min(...radii) > 600)
    const bend = Math.max(...each(route, 4, 10).map((m) => { const a = route.poseAt(m).headingRad, b = route.poseAt(m + 4).headingRad; return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) }))
    assert.ok(bend < 0.4 * Math.PI / 180, `每 4 m 转 ${(bend * 180 / Math.PI).toFixed(2)}°`)
  }
})

test('两股道中线处处隔着 4 m 以上，会车不相碰', (t) => {
  const [out, back] = BOTH.map((id) => routes.route(id))
  if (!out || !back) return assert.fail()
  let least = Infinity
  for (const m of each(out, 25)) {
    const own = out.poseAt(m), away = (n: number): number => { const p = back.poseAt(Math.max(0, Math.min(back.lengthM, n))); return Math.hypot(p.x - own.x, p.z - own.z) }
    let near = Infinity, at = 0
    for (let n = back.lengthM - m - 400; n <= back.lengthM - m + 400; n += 20) if (away(n) < near) { near = away(n); at = n }
    for (let n = at - 20; n <= at + 20; n += 1) near = Math.min(near, away(n))
    least = Math.min(least, near)
  }
  t.diagnostic(`最近 ${least.toFixed(2)} m`)
  assert.ok(least >= LEAST_GAP_M - 0.02, String(least))
})

test('坡度不过 30‰；正线只有一个洞口，进洞以前在桥和地面上，进洞以后一直在地下', (t) => {
  for (const id of BOTH) {
    const route = routes.route(id), heightAt = heights.along(id), steepest = Math.max(...each(route, 10).map((m) => Math.abs(heightAt(m + 10) - heightAt(m)) / 10))
    t.diagnostic(`${id} 最陡 ${(steepest * 1000).toFixed(1)}‰`)
    assert.ok(steepest <= 0.0301, String(steepest))
    const inside = each(route, 10).map((m) => route.poseAt(m).structure === 'underground'), turns = inside.filter((own, i) => i > 0 && own !== inside[i - 1]).length
    assert.equal(turns, 1)
    assert.deepEqual([inside[0], inside.at(-1)], id === EAST ? [false, true] : [true, false])
  }
})

test('别的线高低一点不变', () => {
  const old = createTrackHeights(before, rise)
  for (const { id, lengthM } of before.routes) { const was = old.along(id), now = heights.along(id); for (let m = 0; m < lengthM; m += 200) assert.equal(now(m), was(m), `${id} ${m}`) }
})

test('洞里照资料：洞口先一截方箱，往东到凌空路是一个大洞走两股、中间有墙，再往东各走各的；车和受电弓离洞壁、隔墙都有空', () => {
  const [route, opposite] = BOTH.map((id) => routes.route(id)), bore = pack.bore?.[EAST]
  if (!route || !opposite || !bore) return assert.fail()
  const path = withMate(createRoutePath(route, heights.along(EAST)), route, opposite, heights.along(WEST)), kinds = each(route, 6).map((m) => ({ m, kind: path.mate?.boreAt(m) }))
  const first = kinds.filter(({ kind }) => kind !== 'open').slice(0, 14).map(({ kind }) => kind)
  assert.deepEqual([first[0], first.at(-1)], ['box', 'wide'])
  const west = kinds.filter(({ m, kind }) => kind !== 'open' && kind !== 'room' && m < bore.toM), wide = west.filter(({ kind }) => kind === 'wide').length / west.length
  assert.ok(wide > 0.97, `大洞只占 ${(wide * 100).toFixed(1)}%`)
  assert.ok(kinds.every(({ m, kind }) => kind !== 'wide' || m < bore.toM))
  assert.equal(bore.radiusM * 2, 12.5)
  const { widthM, heightM } = fleetOf(EAST), outline = wideOutline(1, bore.radiusM, Infinity)
  // 限界外再留 0.4 m；受电弓升到 5.3 m，弓头半宽 1 m
  for (const [x, h] of [[-widthM / 2 - 0.4, heightM], [widthM / 2 + 0.4, heightM], [-widthM / 2 - 0.4, 0.3], [widthM / 2 + 0.4, 0.3], [-1, 5.3], [1, 5.3]] as const) {
    const around = outline.reduce((sum, [ax, ay], i) => { const [bx, by] = outline[(i + 1) % outline.length] ?? [ax, ay], turn = Math.atan2(by - h, bx - x) - Math.atan2(ay - h, ax - x); return sum + Math.atan2(Math.sin(turn), Math.cos(turn)) }, 0)
    assert.ok(Math.abs(Math.abs(around) - 2 * Math.PI) < 1e-6, `(${x}, ${h}) 碰到洞壁`)
  }
})

test('露天的一段上下有高架路时，桥面不切进车身', () => {
  const decks = new Map<string, { x: number; z: number; y: number; halfM: number }[]>(), keyOf = (x: number, z: number): string => `${Math.floor(x / 25)},${Math.floor(z / 25)}`
  for (const line of unpackDecks(JSON.parse(readFileSync(new URL('../../data/shanghai/road-decks.json', import.meta.url), 'utf8')) as RoadDeckPack)) line.slice(1).forEach((b, i) => {
    const a = line[i] ?? b, count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3)), mix = (from: number, to: number, s: number): number => from + (to - from) * s / count
    for (let s = 0; s < count; s++) { const x = mix(a.x, b.x, s), z = mix(a.z, b.z, s), key = keyOf(x, z), own = decks.get(key) ?? []; own.push({ x, z, y: mix(a.y, b.y, s), halfM: mix(a.halfM, b.halfM, s) }); decks.set(key, own) }
  })
  let met = 0
  for (const id of [EAST, WEST]) {
    const route = routes.route(id), heightAt = heights.along(id)
    for (let m = 0; m < route.lengthM; m += 3) {
      const y = heightAt(m), p = route.poseAt(m)
      if (y < -6) continue
      for (const dx of [-25, 0, 25]) for (const dz of [-25, 0, 25]) for (const deck of decks.get(keyOf(p.x + dx, p.z + dz)) ?? []) {
        if (Math.hypot(deck.x - p.x, deck.z - p.z) > deck.halfM + 3) continue
        met++
        // 桥面有约 2 m 厚的梁，车顶连受电弓约 5.5 m；从下面过的路要让出桥梁
        assert.ok(deck.y - y >= 8 || y - deck.y >= 4.5, `${id} ${m} m：路面比轨面高 ${(deck.y - y).toFixed(1)} m`)
      }
    }
  }
  assert.ok(met > 50, `只碰到 ${met} 处`)
})

test('大洞埋得浅的一段，洞顶比地面高：洞壁里不种树、不留楼；埋深了照旧', () => {
  const work = tracksOf(open, heights)
  let step = work.next()
  while (!step.done) step = work.next()
  const onTrack = step.value, spare = (id: string, m: number, across: number): number => { const p = routes.route(id).poseAt(m), q = routes.route(id).poseAt(m + 1), dx = q.x - p.x, dz = q.z - p.z; return onTrack.awayM(p.x - dz * across, p.z + dx * across, 20) }
  const inBore = (id: string, m: number, across: number): boolean => { const p = routes.route(id).poseAt(m), q = routes.route(id).poseAt(m + 1); return onTrack.isInBore(p.x - (q.z - p.z) * across, p.z + (q.x - p.x) * across) }
  for (const id of BOTH) {
    const { fromM, toM } = pack.bore?.[id] ?? { fromM: 0, toM: 0 }, heightAt = heights.along(id)
    const shallow = each(routes.route(id), 20).filter((m) => m > fromM && m < toM && heightAt(m) < -5.2 && heightAt(m) > -8.5), deep = each(routes.route(id), 500).filter((m) => m > fromM && m < toM && heightAt(m) < -10.5)
    assert.ok(shallow.length >= 5 && deep.length >= 20, `${shallow.length}、${deep.length}`)
    for (const m of shallow) for (const across of [-6, 0, 6]) { assert.equal(spare(id, m, across), 0, `${id} ${m} m`); assert.ok(inBore(id, m, across), `${id} ${m} m`) }
    assert.ok(deep.some((m) => spare(id, m, 0) > 5) && !deep.some((m) => inBore(id, m, 0)), '埋深的上面照样种')
  }
})
