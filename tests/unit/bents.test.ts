import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { unpackMoves, type PierPack, type PierPlan } from '../../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroNetwork } from '../../src/line/shanghai-schema.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { bentOf, bridgeAt, layBridges, lowOf, ownBridges, standsAlong } from '../../src/world/bridge-style.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { METRO_LOW_M } from '../../src/world/main-rail-metro.ts'
import { levelled, openTracks, thinned } from '../../src/world/city-viaducts.ts'
import { createRoutePath, withMate } from '../../src/world/exterior-path.ts'
import { createExteriorWay } from '../../src/world/exterior-way.ts'
import type { CityEntry } from '../../src/line/city-entry.ts'
import { MeshBasicMaterial } from 'three'
import { footOf } from '../../src/world/street-piers.ts'
import { turned, turnedTile } from '../../src/world/street-side.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { createRuns, moversNear, settleRuns, VEHICLE_M, type VehicleKind } from '../../src/world/street-flow.ts'
import { furnish, isVehicle, type Fixture } from '../../src/world/street-furnish.ts'
import { createNet, waysOfTiles } from '../../src/world/street-net.ts'
import { planBents } from '../../tools/bents.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { readRise } from '../../tools/city-rise.ts'

// 有自己桥资料的城：柱子不碍着车、斑马线、路口和国铁，远近两份立在同一处，桁架的墩正好在两孔接头。

const CITIES = ['newyork', 'tokyo', 'moscow'] as const
const readJson = (city: string, name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${city}/${name}.json`, import.meta.url), 'utf8'))
const networkOf = (city: string): MetroNetwork => readJson(city, 'network') as MetroNetwork, bridgesOf = (city: string) => (readJson(city, 'street-style') as StreetStyle).bridges // 格式由各自的用例查
const planOf = (city: string): PierPlan => { const pack = readJson(city, 'piers') as PierPack; return { far: unpackMoves(pack.far), near: Object.fromEntries(Object.entries(pack.near).map(([id, row]) => [id, unpackMoves(row)])) } }
const run = <T>(work: Generator<void, T>): T => { for (;;) { const own = work.next(); if (own.done) return own.value } }
function raise(city: string) {
  const network = networkOf(city)
  layBridges(bridgesOf(city), network, planOf(city))
  const heights = createTrackHeights(network, readRise(city)), made = run(ownBridges(levelled(openTracks(network, heights)), thinned, openTracks(network, heights, METRO_LOW_M)))
  assert.ok(made)
  return made
}
const KIND = { id: 'centre', lampM: 40, busShare: 0.05, truckShare: 0.08, carsPerKm: 40, front: {} } as unknown as Parameters<typeof waysOfTiles>[1] extends (at: never) => infer K ? K : never // 只用到这几项
const dress = (city: string): void => { dressCity(readJson(city, 'street-style') as StreetStyle, city === 'tokyo' ? 'left' : 'right') } // 格式由各自的用例查
afterEach(() => { layBridges(undefined, networkOf('moscow')); dressCity(null) })

// 每座城只算一遍，几个用例合用
const PLANS = new Map(CITIES.map((city) => [city, planBents(city)] as const))
for (const [city, { pack, bents, floor, tally, spans }] of PLANS) test(`${city} 的柱子不压车走的线、停着的车、斑马线、路口中间和国铁，存下的和重算的一样`, () => {
  // 靠左行的城，路面要翻过来算
  dress(city)
  const plan = planOf(city), bridges = bridgesOf(city)
  assert.deepEqual(readJson(city, 'piers'), JSON.parse(JSON.stringify(pack)), '重跑 tools/bents.ts')
  assert.ok(gzipSync(JSON.stringify(pack)).length <= 30_000)
  let alleys = 0, stood = 0
  bents.forEach((bent, i) => {
    const spot = plan.far.get(i)
    if (spot === null) return
    stood++
    for (const aside of bentOf(bent.kind, bent.by, spot).legs) { const harm = floor.harmAt(footOf(bent, spot?.alongM ?? 0, aside), bent.kind.legs.acrossM / 2); if (harm === 'alley') alleys++; else assert.equal(harm, null, `第 ${i} 排`) }
  })
  assert.ok(tally.before.lane > 0 && alleys <= 12, `压着小路 ${alleys}`)
  assert.ok(stood >= bents.length * 0.997, `空掉 ${bents.length - stood}`)
  // 沿桥面量的最长一跨。拱空一排是两孔并一孔
  for (const { kind, longM, x, z } of spans) { const own = bridges?.kinds[kind], mostM = bridges?.streets && kind !== 'arch' ? bridges.streets.mostM : (own?.everyM ?? 15) * 2 + 0.5; assert.ok(longM <= mostM, `${kind} (${x.toFixed(0)}, ${z.toFixed(0)}) 一跨 ${longM.toFixed(1)}`) }
})
test('纽约压在街上面的柱子，照那条街的站法立在车道线上或者路缘里侧', () => {
  const rows = PLANS.get('newyork')?.rows ?? [], shareOf = (street: string, line: string): number => { const own = rows.find((row) => row.street === street && row.line === line); assert.ok(own, street); return own.lane / (own.lane + own.kerb + own.else) }
  assert.ok(shareOf('White Plains Road', '2') > 0.8); assert.ok(shareOf('31st Street', 'n') > 0.8); assert.ok(shareOf('Roosevelt Avenue', '7x') < 0.1); assert.ok(shareOf('Jamaica Avenue', 'j') < 0.1)
})
test('车、停着的车和街具让开柱子', () => {
  for (const [city, places] of Object.entries({ newyork: [[3066, 267], [1856, -7945], [-460, 6511]], tokyo: [[11550, 1129]], moscow: [[1200, 2100], [8400, 5700]] })) {
    dress(city)
    const { bents } = raise(city), far = planOf(city).far, feet = bents.flatMap((bent, i) => { const spot = far.get(i); return spot === null ? [] : bentOf(bent.kind, bent.by, spot).legs.map((off) => ({ ...footOf(bent, spot?.alongM ?? 0, off), halfM: bent.kind.legs.acrossM / 2 })) })
    const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL(`../../data/${city}/streets`, import.meta.url))), [])
    for (const [x = 0, z = 0] of places) {
      const net = createNet(waysOfTiles(tiles.filter(({ roads }) => roads.some(({ points }) => points.some((p) => Math.hypot(p.x - x, p.z - z) < 260))).map(turnedTile), () => KIND), { signals: new Set() }), there = turned({ x, z }), runs = createRuns(net), near = feet.filter((p) => Math.hypot(p.x - x, p.z - z) < 230)
      run(settleRuns(runs))
      const { fixtures } = run(furnish(net, [], () => true)), cars = [0, 13, 37].flatMap((timeS) => moversNear(runs, there, 230, timeS, { night: 0, busy: 1 }))
      assert.ok(near.length > 10 && cars.length > 10, `${city} ${near.length} 根，${cars.length} 辆`)
      for (const own of [...cars, ...fixtures.filter(({ kind }) => !['signalPole', 'walkPole', 'signPole', 'bollard', 'wire', 'wireBox'].includes(kind))]) {
        const p = turned({ x: own.x, z: own.z, turnRad: own.turnRad }), isCar = isVehicle(own.kind as Fixture['kind']), long2 = isCar ? VEHICLE_M[own.kind as VehicleKind] / 2 : 0.2, wide2 = !isCar ? 0.2 : ['bus', 'truck'].includes(own.kind) ? 1.25 : ['bike', 'ebike', 'trike'].includes(own.kind) ? 0.3 : 0.93 // isCar 查过了
        for (const foot of near) { const dx = foot.x - p.x, dz = foot.z - p.z, along = Math.abs(dx * Math.cos(p.turnRad) + dz * Math.sin(p.turnRad)), aside = Math.abs(dz * Math.cos(p.turnRad) - dx * Math.sin(p.turnRad)); assert.ok(along > long2 + foot.halfM || aside > wide2 + foot.halfM, `${city} ${own.kind} 在 (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) 碰着柱子`) }
      }
    }
  }
})
test('开车时近旁画的柱子，和全市那一份立在同一处，两个方向都一样', () => {
  const { piers } = raise('newyork'), network = networkOf('newyork')
  let seen = 0
  for (const { id } of network.routes.filter(({ line }) => line === '7')) {
    const route = createShanghaiRoutes(network).route(id), at = (m: number) => { const { x, z, headingRad } = route.poseAt(m); return { x, z, heading: headingRad } }, m = route.stop('7/40-st-lowery-st').m, kind = bridgeAt(at(m))?.kind
    assert.ok(kind)
    for (const { m: own, asideM, isBack, stand } of standsAlong(at, { fromM: m - 200, toM: m + 200 }, kind)) for (const leg of stand.legs) {
      const { x, z, heading } = at(own), off = asideM + (isBack ? -leg : leg), foot = { x: x + Math.cos(heading) * off, z: z + Math.sin(heading) * off }
      assert.ok(piers.some((pier) => pier.baseM === 0 && Math.hypot(pier.x - foot.x, pier.z - foot.z) < 0.4), `${id} ${own.toFixed(0)}`)
      seen++
    }
  }
  assert.ok(seen > 40)
})
test('拱空掉一排，两孔连成一孔，中间不垂下来', () => {
  const arch = bridgesOf('newyork')?.kinds.arch
  assert.ok(arch)
  const gaps = new Map([[4, null]]), at = (no: number) => lowOf(arch, arch.everyM * no, gaps)
  assert.equal(at(4), arch.lowM[0]); assert.equal(at(3), arch.lowM[1]); assert.equal(at(5), arch.lowM[1]); assert.equal(at(5.5), arch.lowM[0])
})
test('荒川上的桁架：墩立在两孔接头，全长和公开的一样；没有桁架的城不画', () => {
  const { bents, trusses } = raise('tokyo'), on = bents.filter(({ kind }) => kind.truss), spans = on[0]?.kind.truss?.spansM ?? []
  assert.equal(on.length, spans.length + 1)
  on.sort((a, b) => a.bent - b.bent).forEach((b, i) => { const a = on[i - 1]; if (a) assert.ok(Math.abs(Math.hypot(b.x - a.x, b.z - a.z) - (spans[i - 1] ?? 0)) < 5, `第 ${i} 孔`) })
  assert.ok(Math.abs(spans.reduce((sum, m) => sum + m, 0) - 1236) <= 1)
  assert.ok(trusses && (trusses.index?.count ?? 0) / 3 < 9000)
  assert.equal(raise('moscow').trusses, null)
})
test('皇后大道高架下资料里是停车场的地方不画绿化带，旁边没有停车场的照画', () => {
  dress('newyork')
  const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('../../data/newyork/streets', import.meta.url))), []).filter(({ roads }) => roads.some(({ points }) => points.some((p) => Math.hypot(p.x - 130, p.z - 750) < 700)))
  const gapsOf = (own: typeof tiles) => waysOfTiles(own, () => KIND).filter(({ name }) => name === 'Queens Boulevard').map(({ gapL }) => gapL), bare = gapsOf(tiles.map((tile) => ({ ...tile, areas: [] }))), now = gapsOf(tiles)
  assert.ok(now.some((gapL, i) => gapL === 0 && (bare[i] ?? 0) > 2)); assert.ok(now.some((gapL) => gapL > 2))
  now.forEach((gapL, i) => { assert.ok(gapL === 0 || gapL === bare[i]) })
})
test('列车近旁的一份：每排柱子只画一次，不管本线、对向各走各的桥还是合着一座；位置和全市那一份一样', () => {
  // 每座城挑对向分开走、又合到一起的一段
  for (const [city, id, middleM] of [['newyork', '7-flushing-main-st-to-34-st-hudson-yards', 1500], ['newyork', 'd-norwood-205-st-to-coney-island-stillwell-av', 35150], ['tokyo', 'mita-meguro-to-nishi-takashimadaira', 24400], ['tokyo', 'tozai-nakano-to-nishi-funabashi', 20800], ['moscow', '12-bittsevsky-park-to-buninskaya-alleya', 7130]] as const) {
    const { bents } = raise(city), far = planOf(city).far, network = networkOf(city), routes = createShanghaiRoutes(network), heights = createTrackHeights(network), route = routes.route(id), other = routes.route(route.info.opposite)
    const path = withMate(createRoutePath(route, heights.along(id)), route, other, heights.along(other.id)), range = { fromM: middleM - 200, toM: middleM + 200 }, origin = path.frame.at(middleM), way = createExteriorWay(path, new MeshBasicMaterial())
    assert.ok([...Array(41).keys()].some((i) => !path.mate?.isShared(range.fromM + i * 10)), id)
    way.update(range, origin, 6.2, true, { atM: middleM + 180, isCab: false })
    const at = way.mesh.geometry.getAttribute('position'), count = way.mesh.geometry.drawRange.count / 6 * 4, feet: { x: number; z: number }[] = []
    for (let i = 0; i < count; i++) if (Math.abs(at.getY(i) + origin.y - path.groundY) < 0.02) feet.push({ x: at.getX(i) + origin.x, z: at.getZ(i) + origin.z })
    let whole = 0
    bents.forEach((bent, i) => {
      const spot = far.get(i), { x, z } = footOf(bent, spot?.alongM ?? 0, 0), on = route.project(x, z)
      if (spot === null || on.offsetM > 12 || on.m < range.fromM + 12 || on.m > range.toM - 12 || Math.abs(path.frame.at(on.m).y - bent.y) > 1) return
      const { alongM, acrossM } = bent.kind.legs, cos = Math.cos(bent.turnRad), sin = Math.sin(bent.turnRad)
      for (const off of bentOf(bent.kind, bent.by, spot).legs) {
        const foot = footOf(bent, spot?.alongM ?? 0, off), near = feet.filter((p) => Math.hypot(p.x - foot.x, p.z - foot.z) < Math.hypot(alongM, acrossM) / 2 + 0.4)
        // 柱身四个角，每个角两面相接，画一次正好八点。近处多出来的一圈墩脚大一些，不算
        const body = near.filter((p) => { const dx = p.x - foot.x, dz = p.z - foot.z; return Math.abs(Math.abs(dx * cos + dz * sin) - alongM / 2 - 0.03) < 0.09 && Math.abs(Math.abs(dz * cos - dx * sin) - acrossM / 2 - 0.03) < 0.09 })
        assert.ok(near.length >= 8, `${id} (${foot.x.toFixed(0)}, ${foot.z.toFixed(0)}) 近旁没有画`)
        assert.ok(body.length <= 8, `${id} (${foot.x.toFixed(0)}, ${foot.z.toFixed(0)}) 画了两份`)
        if (body.length === 8) whole++
      }
    })
    // 弯道上有几根和全市那一份差一两分米，四个角对不齐
    assert.ok(whole > 8, `${id} 对得齐的只有 ${whole} 根`)
  }
})
test('有自己桥资料的城，入口登记了柱子表', async () => {
  for (const file of readdirSync(new URL('../../src/line/cities', import.meta.url))) {
    const city = file.replace('.ts', '')
    if (!existsSync(new URL(`../../data/${city}/street-style.json`, import.meta.url)) || !bridgesOf(city)) continue
    const entry = Object.values(await import(`../../src/line/cities/${file}`) as Record<string, unknown>).find((own): own is CityEntry => typeof own === 'object' && own !== null && 'network' in own)
    assert.ok(entry?.piers?.endsWith(`/data/${city}/piers.json`), city)
  }
})
test('莫斯科的大跨钢梁只有过华沙公路的一孔：两头各一排墩，梁高跟着跨度，桥下不碍车', () => {
  const plan = PLANS.get('moscow'), bridges = bridgesOf('moscow'), girder = bridges?.kinds['girder']
  assert.ok(plan && girder?.isSingle)
  assert.deepEqual(CITIES.flatMap((city) => bridgesOf(city)?.spans.filter(({ kind }) => bridgesOf(city)?.kinds[kind]?.isSingle).map(({ line, to }) => `${city} ${line} ${to}`) ?? []), ['moscow mcc mcc/verkhniye-kotly'])
  dress('moscow')
  const { bents, decks } = raise('moscow'), far = planOf('moscow').far, on = bents.flatMap((bent, i) => (bent.kind.isSingle ? [{ bent, spot: far.get(i) }] : [])), [a, b] = on
  assert.ok(a && b && on.length === 2)
  for (const { bent, spot } of on) {
    assert.ok(spot !== null && !spot?.alongM && Math.hypot(bent.x - 5768, bent.z - 6039) < 25)
    for (const off of bentOf(bent.kind, bent.by, spot).legs) assert.equal(plan.floor.harmAt(footOf(bent, 0, off), bent.kind.legs.acrossM / 2), null)
  }
  const longM = Math.hypot(a.bent.x - b.bent.x, a.bent.z - b.bent.z)
  assert.ok(longM > 39 && longM < 42.5, `${longM}`); assert.ok(girder.lowM[0] + girder.edge.topM >= longM / 13)
  const spans = plan.spans.filter(({ longM: own }) => own > 36.5)
  assert.ok(spans.length === 2 && spans.every(({ longM: own, x, z }) => own < 43 && Math.hypot(x - 5768, z - 6039) < 25), JSON.stringify(spans))
  // 全市那一份也只有这一孔：两股道各一条桥面，外侧各一片高出轨面的梁
  assert.equal(decks.filter(({ halfM, depthM }) => halfM > 1 && depthM < 1.2).length, 2)
  const sides = decks.filter(({ halfM }) => halfM < 0.2)
  assert.equal(sides.length, 2)
  for (const { points } of sides) for (const p of points) assert.ok(Math.hypot(p.x - 5768, p.z - 6039) < 28 && p.y - a.bent.y > 1.2 && p.y - a.bent.y < 2.2)
  const [one, two] = sides.map(({ points }) => points[0])
  assert.ok(one && two && Math.min(...(sides[1]?.points ?? []).map((p) => Math.hypot(p.x - one.x, p.z - one.z))) > 10, '两片隔开整座桥宽')
})
