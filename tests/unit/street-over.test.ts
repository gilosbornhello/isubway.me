import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { decodeTile, TILE_M } from '../../src/line/street-tiles-codec.ts'
import type { StreetTile } from '../../src/line/street-tiles.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { resample, type Flat, type Point } from '../../src/world/city-geometry.ts'
import { clearWays, createTrackRoom, lowTracks } from '../../src/world/street-clear.ts'
import { createRuns, moversNear, settleRuns, VEHICLE_M } from '../../src/world/street-flow.ts'
import { createNet, waysOfTiles, type Way } from '../../src/world/street-net.ts'
import { oversOf, raiseWays, turnedOvers, type Over } from '../../src/world/street-over.ts'
import { footwaysOf, peopleNear } from '../../src/world/street-people.ts'
import { turnedAll, turnedTile } from '../../src/world/street-side.ts'
import { hasRise, readRise, RISE_CITIES } from '../../tools/city-rise.ts'

// 从贴地的轨道上面抬起来过去的路：桥够高、坡不陡、路没断，车和人从平地一直走上去，不在坡脚换一批。

const DATA = new URL('../../data/', import.meta.url), kindOf = () => ({ id: 'avenue', lampM: 30, front: {}, carsPerKm: 24, busShare: 0.1, truckShare: 0.05 }) as unknown as Way['kind'] // 只用到这几样
const json = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, DATA), 'utf8')) as T
const drain = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
after(() => { dressCity(null) })

const awayOf = (p: Flat, line: readonly Flat[]) => Math.min(...line.map((b, i) => { const a = line[i - 1] ?? b, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z) }))
function open(city: string): { readonly overs: Over[]; readonly rails: readonly (readonly Point[])[]; readonly tiles: StreetTile[] } {
  dressCity(city === 'shanghai' ? null : json<StreetStyle>(`${city}/street-style.json`), city === 'tokyo' ? 'left' : 'right')
  const network = json<MetroNetwork>(`${city}/network.json`), rise = readRise(city), plain = oversOf(rise?.overs), wanted = new Set(plain.flatMap(({ points }) => points.flatMap(({ x, z }) => [-200, 200].flatMap((dx) => [-200, 200].map((dz) => `t${Math.floor((x + dx) / TILE_M)}_${Math.floor((z + dz) / TILE_M)}.bin`)))))
  const tiles = readdirSync(new URL(`${city}/streets/tiles/`, DATA)).filter((name) => wanted.has(name)).map((name) => { const [i = 0, j = 0] = name.slice(1, -4).split('_').map(Number); return turnedTile(drain(decodeTile(inflateRawSync(readFileSync(new URL(`${city}/streets/tiles/${name}`, DATA))), i, j))) })
  return { overs: turnedOvers(plain), rails: lowTracks(network, createTrackHeights(network, rise)).map(turnedAll), tiles }
}
const CITIES = RISE_CITIES.filter((city) => hasRise(city) && existsSync(new URL(`${city}/source/supplements/road-overs.json`, DATA)))

for (const city of CITIES) test(`${city}：抬起来的路够高、不陡、没有断，车和人从平地一直走上桥`, (t) => {
  const { overs, rails, tiles } = open(city), names = new Map(tiles.flatMap(({ roads }) => roads.map(({ id, name }) => [id, name ?? '无名'] as const)))
  assert.ok(overs.length > 0)
  for (const { ways, points } of overs) {
    const name = names.get(ways[0] ?? -1) ?? `街道里没有 ${ways.join()}`, under = rails.flatMap((line) => resample(line, 4, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }))).filter((p) => Math.abs(p.y) <= 5.5 && awayOf(p, points) < (points[0]?.halfM ?? 0) + 2)
    assert.ok(ways.every((id) => names.has(id)), name)
    assert.deepEqual([points[0]?.y, points.at(-1)?.y], [0, 0], `${name} 两头没有落地`)
    points.forEach((b, i) => { const a = points[i - 1]; if (a) assert.ok(Math.abs(b.y - a.y) <= 0.085 * Math.hypot(b.x - a.x, b.z - a.z) + 0.11, `${name} 第 ${i} 点太陡`) })
    assert.ok(under.length > 0, `${name} 底下没有轨道`)
    const topM = Math.max(...points.map(({ y }) => y))
    for (const rail of under) assert.ok(topM - rail.y >= 4.8, `${name} 只比轨面高 ${(topM - rail.y).toFixed(1)} m`)
  }
  const raised = new Set(tiles.flatMap(({ roads }) => roads.filter(({ bridge, layer }) => bridge || layer > 0).map(({ id }) => id))), plain = waysOfTiles(tiles, kindOf), room = createTrackRoom(rails)
  const { ways, fences } = drain(clearWays(raiseWays(plain, overs), room, undefined, raised)), up = ways.filter(({ lift }) => lift), net = createNet(ways), runs = createRuns(net)
  drain(settleRuns(runs))
  // 桥底下还有别的路过：路面以上也要让出 5.5 m（推定），平地上接着坡脚的几条不算
  const isCrossed = (a: Flat, b: Flat, c: Flat, d: Flat) => { const side = (p: Flat, q: Flat, r: Flat) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x) > 0; return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b) }
  let below = 0
  for (const { ways: ids, points } of overs) for (const way of plain) if (way.paint === 'street' && !ids.includes(way.id) && !raised.has(way.id)) way.points.forEach((d, k) => {
    const c = way.points[k - 1]
    points.forEach((b, i) => { const a = points[i - 1]; if (a && c && isCrossed(a, b, c, d)) { below++; assert.ok(Math.min(a.y, b.y) >= 5.3, `${names.get(ids[0] ?? -1)} 离底下的 ${way.name} 只有 ${Math.min(a.y, b.y)} m`) } })
  })
  const before = new Set(drain(clearWays(plain, room, undefined, raised)).ways.map(({ id }) => id))
  let cars = 0, people = 0
  for (const { lift, points, ways: ids } of overs) {
    const name = names.get(ids[0] ?? -1) ?? '无名', own = up.filter((way) => way.lift === lift), middle = points[points.length >> 1] ?? assert.fail()
    // 改之前这里是断的，两头各一排围挡；现在接上了，路照常放车
    assert.ok(ids.some((id) => raised.has(id) && !before.has(id)), `${name} 本来就通`)
    assert.ok(own.length > 0 && own.every(({ isShut }) => !isShut), `${name} 没有放行`)
    for (const end of [points[0], points.at(-1)]) assert.ok(end && ways.some((way) => way.paint === 'street' && !way.lift && way.points.some((p) => Math.hypot(p.x - end.x, p.z - end.z) < 8)), `${name} 坡脚没有接着路`)
    assert.deepEqual(fences.filter((f) => awayOf(f, points) < 3), [], `${name} 上有围挡`)
    // 同一辆车每 0.2 秒看一眼：高低跟着路面变，桥上不忽然出现或不见
    const seen = new Map<string, { readonly at: Point; readonly shown: number }>()
    for (let s = 0; s < 90; s += 0.2) {
      const now = new Set<string>()
      for (const m of moversNear(runs, middle, 260, 3600 + s, { night: 0, busy: 1 })) {
        const y = lift(m), isOn = awayOf(m, points) < (points[0]?.halfM ?? 0) - 1 && y > 0.3, last = seen.get(m.id)
        if (isOn && m.y > 0) { cars++; assert.ok(overs.some((own) => Math.abs(m.y - own.lift(m)) < 0.05), `${name} 的车离桥面 ${(m.y - y).toFixed(2)} m`) }
        if (last && isOn) assert.ok(Math.abs(m.y - last.at.y) < 0.4 && Math.abs(m.shown - last.shown) < 0.2, `${name} 的车跳了一下`)
        if (isOn && m.y > 0 && !last && s > 0) assert.ok(m.shown < 0.2 || Math.hypot(m.x - middle.x, m.z - middle.z) > 240, `${name} 桥上凭空多出一辆 ${m.kind}（长 ${VEHICLE_M[m.kind]} m）`)
        now.add(m.id)
        seen.set(m.id, { at: { x: m.x, y: m.y, z: m.z }, shown: m.shown })
      }
      for (const [id, { at, shown }] of seen) if (!now.has(id)) { assert.ok(at.y < 0.3 || shown < 0.2 || Math.hypot(at.x - middle.x, at.z - middle.z) > 240, `${name} 桥上忽然少了一辆`); seen.delete(id) }
    }
    for (const body of peopleNear(footwaysOf(net), [], middle, 200, 3600, { night: 0, busy: 1 })) if (body.y > 0.5 && awayOf(body, points) < (points[0]?.halfM ?? 0)) { people++; assert.ok(overs.some((own) => Math.abs(body.y - own.lift(body) - 0.14) < 0.05), `${name} 的人离桥面 ${(body.y - lift(body)).toFixed(2)} m`) }
  }
  t.diagnostic(`${overs.length} 幅，看到车 ${cars} 次、人 ${people} 个，底下有路 ${below} 处`)
  assert.ok(cars > 100)
})
