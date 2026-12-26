import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetScenes } from '../../src/line/street-scenes.ts'
import type { StreetStyle } from '../../src/line/street-style.ts'
import { dressCity } from '../../src/world/city-style.ts'
import { walkLamp } from '../../src/world/street-flow.ts'
import { createWater, entrancesOf, furnish, isVehicle, standsDry, zebrasOf, type Furniture } from '../../src/world/street-furnish.ts'
import { createNet, lampRow, nearestOn, spotOn, waysOfTiles, type Net } from '../../src/world/street-net.ts'
import { footwaysOf, peopleNear } from '../../src/world/street-people.ts'
import { SAMPLE, SIGNALS } from './street-net.shared.ts'

// 人只走人行道和绿灯时的斑马线；街具都在人行道上，不立在车行道里。

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork, kind = createStreetScenes(network).kinds.find(({ id }) => id === 'avenue') ?? assert.fail()
const net: Net = createNet(waysOfTiles([SAMPLE], () => kind), { signals: SIGNALS }), HERE = { x: 500, z: 500 }
const furnished = (): Furniture => { const work = furnish(net, SAMPLE.spots, () => true); for (;;) { const step = work.next(); if (step.done) return step.value } }
const streets = net.roads.filter(({ paint }) => paint === 'street')
/** 落在哪条路的车行道里，路口里面的不算 */
const roadsUnder = (at: { readonly x: number; readonly z: number }, spareM: number) => streets.flatMap((road) => {
  const m = nearestOn(road, at), p = spotOn(road, m)
  return m > road.cut[0] + 0.01 && m < road.lengthM - road.cut[1] - 0.01 && Math.hypot(p.x - at.x, p.z - at.z) < road.halfM - spareM ? [{ road, m }] : []
})

test('行人不在车行道上，除非绿灯时走在斑马线里', () => {
  const footways = footwaysOf(net), { stops } = furnished(), zebras = [...net.nodes.values()].flatMap(zebrasOf)
  let walking = 0, crossing = 0
  for (let timeS = 0; timeS < 170; timeS += 1.7) for (const body of peopleNear(footways, stops, HERE, 700, timeS, { night: 0, busy: 1 })) {
    walking++
    for (const { road, m } of roadsUnder(body, 0.05)) {
      const own = zebras.filter((zebra) => zebra.road === road && Math.abs(zebra.m - m) < 2.1)
      assert.ok(own.length > 0, `${timeS} 秒有人走在 ${road.name ?? road.id} 的车道上，里程 ${m.toFixed(1)}`)
      crossing++
      // 走到一半灯变了可以走完，所以往前看几秒
      assert.ok(own.some(({ node, walks }) => Array.from({ length: 8 }, (_, k) => timeS - k * 2).some((at) => walkLamp(node, walks, at))), `${timeS} 秒有人闯红灯`)
    }
  }
  assert.ok(walking > 1000 && crossing > 50, `走路 ${walking}，过街 ${crossing}`)
})

test('时间不动人不动；走路不跳', () => {
  const footways = footwaysOf(net), at = (timeS: number) => [...peopleNear(footways, [], HERE, 300, timeS, { night: 0, busy: 1 })]
  assert.deepEqual(at(40), at(40))
  const before = at(40), then = at(40.1)
  for (const { x, z, shown } of before) if (shown > 0.5 && Math.hypot(x - HERE.x, z - HERE.z) < 298) assert.ok(then.some((p) => Math.hypot(p.x - x, p.z - z) < 0.45), `${x.toFixed(1)},${z.toFixed(1)} 的人不见了`)
})

test('街具不立在车行道里，只有停在车位上的车、护栏和施工的锥桶除外', () => {
  const { fixtures, lamps } = furnished(), kinds = new Set(fixtures.map(({ kind }) => kind))
  for (const kind of ['lamp', 'bin', 'cabinet', 'bench', 'railing', 'signalPole', 'walkPole', 'shareBike', 'signPole', 'bollard'] as const) assert.ok(kinds.has(kind), `没有 ${kind}`)
  for (const { kind, x, z } of fixtures) if (!isVehicle(kind) && kind !== 'railing' && kind !== 'cone') assert.equal(roadsUnder({ x, z }, 0).length, 0, `${kind} 立在车道上：${x.toFixed(1)},${z.toFixed(1)}`)
  assert.ok(lamps.length > 10)
})

test('人行道上的人有对向的、成对的、站着的，隔得有疏有密', () => {
  const bodies = [...peopleNear(footwaysOf(net), [], HERE, 700, 40, { night: 0, busy: 1 })], road = streets.reduce((a, b) => (b.lengthM > a.lengthM ? b : a))
  const own = bodies.flatMap((body) => { const m = nearestOn(road, body), p = spotOn(road, m), sideM = (body.z - p.z) * Math.cos(p.turnRad) - (body.x - p.x) * Math.sin(p.turnRad), ahead = Math.cos(body.turnRad - p.turnRad); return m > road.cut[0] + 1 && m < road.lengthM - road.cut[1] - 1 && sideM > road.halfM && sideM < road.halfM + road.walkR ? [{ m, sideM, ahead, stride: body.stride }] : [] }).sort((a, b) => a.m - b.m)
  assert.ok(own.length > 12, `只有 ${own.length} 人`)
  assert.ok(own.filter(({ ahead }) => ahead > 0.9).length > 3 && own.filter(({ ahead }) => ahead < -0.9).length > 3, '要有对着走的')
  assert.ok(own.some(({ stride }) => stride < 0.2), '要有停下的')
  const sides = own.map(({ sideM }) => sideM), gaps = own.slice(1).map(({ m }, i) => m - (own[i]?.m ?? m)), mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
  assert.ok(Math.max(...sides) - Math.min(...sides) > 0.9, '不能排成一条线')
  assert.ok(gaps.filter((g) => g < 0.6).length > 1 && Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length) > mean * 0.6, '要有并排的，隔得要有疏密')
})

test('路灯两头空开，窄街只立一侧，立的地方和光斑的算法一致', () => {
  const lamps = furnished().fixtures.filter(({ kind }) => kind === 'lamp')
  for (const road of streets) {
    const { startM, everyM, count, isBoth } = lampRow(road), right = lamps.map((lamp) => { const m = nearestOn(road, lamp), p = spotOn(road, m, road.halfM + 0.45); return Math.hypot(p.x - lamp.x, p.z - lamp.z) < 0.05 ? m - road.cut[0] : null }).filter((m) => m !== null).sort((a, b) => a - b)
    assert.equal(right.length, count)
    right.forEach((m, i) => { assert.ok(Math.abs(m - startM - i * everyM) < 0.1) })
    assert.ok(everyM > 18 && (road.halfM >= 6.5 || !isBoth))
  }
})

test('水面里不立街具；没有资料的地方，出入口有铺装接到人行道，太远的不摆', () => {
  const pond = { id: 1, kind: 'water' as const, ring: [{ x: 100, z: 5 }, { x: 140, z: 5 }, { x: 140, z: 40 }, { x: 100, z: 40 }] }, isWet = createWater([{ ...SAMPLE, areas: [pond] }]), isDry = standsDry(isWet)
  assert.ok(isWet({ x: 120, z: 20 }) && !isWet({ x: 90, z: 20 }))
  const { fixtures } = furnished(), left = fixtures.filter(isDry)
  assert.ok(left.length < fixtures.length)
  for (const own of left) if (['bench', 'bin', 'shareBike', 'busStop', 'kiosk'].includes(own.kind)) assert.ok(!isWet(own))
  const gate = (x: number, z: number) => ({ kind: 'subwayEntrance' as const, at: { x, z }, headingRad: 0 }), ways = waysOfTiles([SAMPLE], () => kind)
  const { gates, aprons } = entrancesOf([gate(60, 18), gate(120, 20), gate(150, 60)], ways, () => false, isWet)
  assert.deepEqual(gates.map(({ at }) => at.x), [60])
  assert.deepEqual(aprons.map(({ paint }) => paint), ['path', 'lawn'])
  assert.ok(aprons[0]?.points.some(({ z }) => z > 21), '铺到门外')
})
test('转角贴着房子的地方，人在路口前就停，不绕过去；上海不管这一条', () => {
  const longOf = (own: Net, isBuilt?: () => boolean): number => footwaysOf(own, isBuilt).walks.reduce((sum, { lengthM }) => sum + lengthM, 0)
  assert.equal(longOf(net, () => true), longOf(net))
  dressCity(JSON.parse(readFileSync(new URL('../../data/newyork/street-style.json', import.meta.url), 'utf8')) as StreetStyle, 'right') // 格式由 street-style.test.ts 查
  try {
    const own = createNet(waysOfTiles([SAMPLE], () => kind), { signals: SIGNALS })
    assert.equal(longOf(own, () => false), longOf(own))
    assert.ok(longOf(own, () => true) < longOf(own) - 20)
  } finally { dressCity(null) }
})
