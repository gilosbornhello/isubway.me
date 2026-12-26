import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calledOrders, oneWayLineProblems, type CityLoopEnd } from '../../src/line/loop-end.ts'
import { checkLoopEnd, type LoopRun } from '../../tools/city-loop-end.ts'

// 一座小城：从北边来，在环的西北角进环，到西边的甲站算终点；回程从甲站接着往南，逆时针绕一圈，从西北角出去。
const END: CityLoopEnd = { turn: 'anticlockwise', arrive: '甲', depart: '甲', stations: ['甲', '乙', '丙', '丁'], rejoin: { corner: 'northwest', station: '外', source: 'wiki' }, level: 'public', source: 'wiki', endLevel: 'inferred', note: '终点和起点照地图，推定' }
const inbound: LoopRun = { points: [[0, 900], [0, 600], [0, 300]], stops: [{ name: '头', m: 0 }, { name: '外', m: 100 }, { name: '甲', m: 600 }] }
const outbound: LoopRun = { points: [[0, 300], [0, 0], [500, 0], [500, 600], [4, 600], [4, 900]], stops: [{ name: '甲', m: 0 }, { name: '乙', m: 500 }, { name: '丙', m: 1100 }, { name: '丁', m: 1600 }, { name: '外', m: 2100 }, { name: '头', m: 2196 }] }
const ORDER = ['头', '外', '丁', '丙', '乙', '甲'], line = { stationOrder: { value: ORDER }, oneWayStops: [{ toward: '头', stations: ['丁', '丙', '乙'], level: 'public' as const, source: 'wiki' }] }

test('写对的：两个方向各停哪些站算得出，轨道首尾相接、逆时针、从西北角出环', () => {
  assert.deepEqual(calledOrders(line), { down: ['头', '外', '甲'], up: ['甲', '乙', '丙', '丁', '外', '头'] })
  assert.deepEqual(oneWayLineProblems('l1', { ...line, loopEnd: END }, ORDER, () => true), [])
  const { rejoinM, areaM2 } = checkLoopEnd('l1', END, inbound, outbound)
  assert.deepEqual([rejoinM, Math.round(areaM2 / 1000)], [1896, 299]) // 500 × 600，扣掉右上角一条 4 米错开的三角
})

test('写错的：方向、环上的站、终点、出环的角，还有轨道没接上，都报错', () => {
  const run = (own: Partial<CityLoopEnd>, back = outbound) => () => checkLoopEnd('l1', { ...END, ...own }, inbound, back)
  assert.throws(run({ turn: 'clockwise' }), /轨道是逆时针/)
  assert.throws(run({ stations: ['甲', '丙', '乙', '丁'] }), /回程头几站/)
  assert.throws(run({ arrive: '乙' }), /停到 甲/)
  assert.throws(run({ rejoin: { ...END.rejoin, corner: 'southeast' } }), /离写的那个角/)
  assert.throws(run({}, { ...outbound, points: [[3, 300], ...outbound.points.slice(1)] }), /没有接上/)
  assert.throws(run({}, { ...outbound, points: [[0, 300], [0, 400], ...outbound.points.slice(1)] }), /不是一直往前开/)
})

test('只有一个方向停的站可以单独登记，不绕环也行；漏写的、写到首末站的、没来源的都报错', () => {
  const say = (own: object, hasSource = true) => oneWayLineProblems('l1', own as Record<string, unknown>, ORDER, () => hasSource)
  assert.deepEqual(say({}), [])
  assert.deepEqual(say({ oneWayStops: [{ toward: '甲', stations: ['乙'], level: 'public', source: 'wiki' }] }), [])
  assert.deepEqual(calledOrders({ stationOrder: { value: ORDER }, oneWayStops: [{ toward: '甲', stations: ['乙'], level: 'public', source: 'wiki' }] }).up, ['甲', '丙', '丁', '外', '头'])
  for (const wrong of [{ toward: '乙', stations: ['丙'] }, { toward: '头', stations: ['甲'] }, { toward: '头', stations: ['没有'] }, { toward: '头', stations: [] }]) assert.match(say({ oneWayStops: [{ ...wrong, level: 'public', source: 'wiki' }] })[0] ?? '', /没有写对/)
  assert.match(say({ oneWayStops: line.oneWayStops }, false)[0] ?? '', /没有写对/)
  assert.match(say({ loopEnd: END })[0] ?? '', /没有写对/)
  assert.match(say({ ...line, loopEnd: { ...END, stations: ['甲', '丙', '乙', '丁'] } }).join(), /倒过来的不一样/)
  assert.match(say({ ...line, loopEnd: { ...END, note: '照地图' } }).join(), /要写推定/)
})
