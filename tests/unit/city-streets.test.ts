import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { rides } from '../../src/line/metro-rides.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { STREET } from '../../src/line/street-scenes.ts'
import { frontsOf } from '../../src/world/city-street-fronts.ts'
import { carsNear, closestOn, createStreetPlan, pointOn, type Street } from '../../src/world/city-street-plan.ts'
import type { Block } from '../../src/world/city-blocks.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { levelled, openTracks } from '../../src/world/city-viaducts.ts'
import { readRise } from '../../tools/city-rise.ts'

const RIDES = rides()

// 沿途街道的走向：贴着轨道两侧、不压轨不下水不穿公园、上下行同一条；车流只沿车道走，时间不动车就不动。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const network = read<ShanghaiNetwork>('network'), city = read<ShanghaiCity>('city'), corridor = read<ShanghaiCorridor>('corridor')
const mask = createCityMask(city, corridor, network), routes = createShanghaiRoutes(network)
const planOf = () => { const work = createStreetPlan({ network, city, corridor }); for (;;) { const step = work.next(); if (step.done) return step.value } }
const plan = planOf()
const samples = (street: Street, everyM: number) => Array.from({ length: Math.floor(street.lengthM / everyM) + 1 }, (_, i) => pointOn(street, i * everyM))

test('全网铺出连续的街道，同样的资料每次都一样', () => {
  const km = plan.streets.reduce((sum, { lengthM }) => sum + lengthM, 0) / 1000
  assert.ok(km > 500, `${km.toFixed(0)} km`)
  assert.ok(plan.streets.every(({ lengthM }) => lengthM >= STREET.leastRunM))
  const again = planOf()
  assert.deepEqual(again.streets.slice(0, 40), plan.streets.slice(0, 40))
  assert.equal(again.streets.length, plan.streets.length)
})

test('街道整幅都不压轨、不下水、不穿公园和地标，也不占真实道路', () => {
  for (const street of plan.streets) for (const { x, z } of samples(street, 40)) assert.ok(['open', 'mapped'].includes(mask.coverAt(x, z, STREET.halfM - 1)), `${street.line} ${street.kind.id} (${x.toFixed(0)}, ${z.toFixed(0)}) 是 ${mask.coverAt(x, z, STREET.halfM - 1)}`)
})

test('44 条交路从车上都看得见沿街：九成以上的露天里程旁边有街或楼、田', () => {
  for (const { id, line } of network.routes) {
    if (!network.lines.some((own) => own.id === line)) continue
    const route = routes.route(id)
    let open = 0, seen = 0
    for (let m = 0; m < route.lengthM; m += 200) {
      const { x, z, structure } = route.poseAt(m)
      if (structure === 'underground' || !['track', 'road'].includes(mask.coverAt(x, z))) continue
      open++
      if (plan.near(x, z, 260).length > 0) seen++
    }
    if (open > 5) assert.ok(seen / open > 0.9, `${id} 只有 ${(seen / open * 100).toFixed(0)}%`)
  }
})

test('19 条线逐条：都有街，首页那趟短程沿途也有街', (t) => {
  assert.equal(network.lines.length, 19)
  for (const { id } of network.lines) {
    const own = plan.streets.filter(({ line }) => line === id), byKind = new Map<string, number>(), ride = RIDES.find((r) => r.id === id) ?? assert.fail(`${id} 没有短程`)
    for (const { kind, lengthM } of own) byKind.set(kind.id, (byKind.get(kind.id) ?? 0) + lengthM / 1000)
    const route = routes.route(ride.route), fromM = route.stop(ride.from).m, toM = route.stop(ride.to).m, lengthM = toM > fromM ? toM - fromM : toM + route.lengthM - fromM, seen = new Set<string>()
    for (let m = 0; m <= lengthM; m += 100) { const { x, z } = route.poseAt(fromM + m); for (const { kind } of plan.near(x, z, 120)) seen.add(kind.id) }
    t.diagnostic(`${id}：沿街 ${[...byKind.values()].reduce((a, b) => a + b, 0).toFixed(1)} km，${[...byKind].sort((a, b) => b[1] - a[1]).map(([kind, km]) => `${kind} ${km.toFixed(1)}`).join('，')}；短程旁 ${[...seen].join('、')}`)
    assert.ok(own.length > 0 && seen.size > 0, id)
  }
})

test('车靠右走：行车方向的左手边是轨道', () => {
  for (const street of plan.streets.filter((_, i) => i % 7 === 0)) {
    const p = pointOn(street, closestOn(street, street.railAt.x, street.railAt.z)), leftM = (street.railAt.x - p.x) * Math.sin(p.turnRad) - (street.railAt.z - p.z) * Math.cos(p.turnRad)
    assert.ok(leftM > STREET.clearM * 0.9, `${street.line} 左边 ${leftM.toFixed(1)} m`)
  }
})

test('车都在自己的车道里，同车道不追尾；时间不动车不动，往前走一秒就往前挪', () => {
  const street = plan.streets.find(({ kind, lengthM }) => kind.id === 'avenue' && lengthM > 600) ?? assert.fail('没有长街'), at = pointOn(street, 300)
  const now = carsNear([street], at, 260, 12), same = carsNear([street], at, 260, 12), later = carsNear([street], at, 260, 13)
  assert.ok(now.length >= 5, `只有 ${now.length} 辆`)
  assert.deepEqual(now, same)
  assert.notDeepEqual(now, later)
  for (const car of now) {
    const next = later.find(({ id }) => id === car.id)
    if (next) assert.ok(Math.abs(Math.hypot(next.x - car.x, next.z - car.z) - STREET.speedKmh / 3.6 * car.pace) < 0.4 || next.shown < 1 || car.shown < 1, car.id)
    assert.ok(samples(street, 4).some((p) => Math.hypot(p.x - car.x, p.z - car.z) < STREET.halfM), '跑到街外')
    assert.equal(car.y, 0)
  }
  for (const a of now) for (const b of now) if (a.id < b.id) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > Math.min(a.lengthM, b.lengthM) * 0.6 || Math.abs(a.lane - b.lane) === 1, `${a.id} 和 ${b.id} 叠在一起`)
})

test('并排的两条轨道，谁的桥面也不盖住另一条的道床', () => {
  const tracks = openTracks(network, createTrackHeights(network, readRise('shanghai'))), decks = levelled(tracks), CELL = 50, cells = new Map<string, { x: number; y: number; z: number; deckY: number; own: number }[]>()
  tracks.forEach((line, own) => line.forEach((p, i) => { const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`; cells.set(key, [...(cells.get(key) ?? []), { ...p, deckY: decks[own]?.[i]?.y ?? NaN, own }]) }))
  let pairs = 0
  // 桥面低轨面 0.72 m，近景的道床低 0.42 m：两条轨道高差要小于 0.3 m。差 2.5 m 以上是上下交叉，不算并排
  for (const list of cells.values()) for (const a of list) for (const b of list) if (a.own !== b.own && Math.hypot(a.x - b.x, a.z - b.z) < 5 && Math.abs(a.y - b.y) < 2.5) {
    pairs++
    assert.ok(a.deckY - b.y < 0.3, `(${a.x.toFixed(0)}, ${a.z.toFixed(0)}) 高出 ${(a.deckY - b.y).toFixed(2)} m`)
  }
  assert.ok(pairs > 100, `只比了 ${pairs} 对`)
})

test('沿街的楼、棚、集装箱不悬空、不压轨不压街，十三种街景各有自己的样子', () => {
  const seen = new Map<string, Set<string>>()
  for (const kind of new Set(plan.streets.map((s) => s.kind.id))) for (const street of plan.streets.filter((s) => s.kind.id === kind).slice(0, 8)) {
    const { blocks, props } = frontsOf(street, 0, street.lengthM, plan)
    for (const block of blocks) checkClear(block)
    seen.set(kind, new Set([...(seen.get(kind) ?? []), ...blocks.map((b) => b.kind), ...props.map((p) => p.kind)]))
  }
  assert.equal(seen.size, 13)
  for (const [kind, wanted] of [['centre', 'office'], ['lane', 'lane'], ['estate', 'slab'], ['works', 'shed'], ['port', 'container'], ['port', 'crane'], ['field', 'greenhouse'], ['village', 'house']] as const) assert.ok(seen.get(kind)?.has(wanted), `${kind}：${[...(seen.get(kind) ?? [])].join()}`)
})
function checkClear({ x, z, eastWestM, northSouthM, turnRad, baseM, kind }: Block): void {
  assert.ok(baseM === 0 || ['crown', 'office', 'tower'].includes(kind), `${kind} 悬在 ${baseM} m`)
  for (const [p, q] of [[0, 0], [-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
    const right = p * eastWestM, down = q * northSouthM, at = { x: x + right * Math.cos(turnRad) - down * Math.sin(turnRad), z: z + right * Math.sin(turnRad) + down * Math.cos(turnRad) }
    assert.ok(['open', 'mapped'].includes(mask.coverAt(at.x, at.z)), `${kind} 的角在 ${mask.coverAt(at.x, at.z)}`)
    assert.ok(!plan.touches(at.x, at.z, -0.5), `${kind} 压着街`)
  }
}
