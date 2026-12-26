import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath } from '../../src/world/exterior.ts'
import { drawSupply, overheadOf } from '../../src/world/power-draw.ts'
import { SPAN_M } from '../../src/world/rail-wire.ts'
import { readRise } from '../../tools/city-rise.ts'

// 接触线在两根支柱之间绷直，左右交替拉出；弯道上不跟着轨道弯，也不甩出受电弓的滑板。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), ID = '3-shanghai-south-railway-station-to-north-jiangyang-road'
const path = { ...createRoutePath(routes.route(ID), heights.along(ID)), supply: 'catenary' as const }, line = overheadOf(path), stopM = routes.route(ID).stop('3/hongkou-football-stadium').m, first = Math.ceil(stopM / SPAN_M)
const marks = line.supportsIn({ fromM: first * SPAN_M, toM: (first + 20) * SPAN_M + 1 })
/** 离两个支点连线多远，只看平面 */
function offChord(m: number, fromM: number, toM: number): number {
  const [ax, , az] = line.wireAt(fromM), [bx, , bz] = line.wireAt(toM), [x, , z] = line.wireAt(m), dx = bx - ax, dz = bz - az
  return Math.abs((x - ax) * dz - (z - az) * dx) / Math.hypot(dx, dz)
}

test('虹口足球场往前 600 m：每一跨都是直线，画出来的点也都在这条直线上', () => {
  assert.ok(marks.length >= 21)
  marks.slice(1).forEach((to, i) => { const from = marks[i] ?? to; for (let t = 0.1; t < 1; t += 0.1) assert.ok(offChord(from + (to - from) * t, from, to) < 1e-6, `${from} 至 ${to}`) })
  let count = 0
  drawSupply(({ m = 0, at: [x, , z] }, _b, _c, _d, { color }) => {
    if (color.getHexString() !== '7d5a3c') return
    const [wx, , wz] = line.wireAt(m)
    count++
    assert.ok(Math.hypot(x - wx, z - wz) < 0.012, `${m} 处画偏了`)
  }, path, { part: { fromM: first * SPAN_M, toM: (first + 20) * SPAN_M }, zone: 'bridge', lidM: 6.2 })
  assert.ok(count > 100)
})

test('直线上左右交替；全线露天段都在滑板够得着的范围里', () => {
  let swaps = 0, spans = 0
  for (let k = 1; k < routes.route(ID).lengthM / SPAN_M - 1; k++) {
    const m = k * SPAN_M
    if (heights.along(ID)(m) < 4) continue
    const a = line.lateralAt(m), b = line.lateralAt(m + SPAN_M)
    if ([m, m + SPAN_M].every((at) => Math.abs(path.frame.at(at + SPAN_M / 2).heading - path.frame.at(at - SPAN_M / 2).heading) < 0.002)) { spans++; if (a * b < 0) swaps++ }
    for (let t = 0; t < 1; t += 0.1) assert.ok(Math.abs(line.lateralAt(m + t * SPAN_M)) < 0.6, `${m} 处偏出 ${line.lateralAt(m + t * SPAN_M)}`)
  }
  assert.ok(spans > 50 && swaps === spans, `${swaps} / ${spans}`)
})
