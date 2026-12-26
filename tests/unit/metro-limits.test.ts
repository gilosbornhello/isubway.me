import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fleetOf } from '../../src/line/metro-fleet.ts'
import { applyCited, limitProblems, limitPack, limitsOf, tripLimits, type LimitRow } from '../../src/line/metro-limits.ts'
import { limitAt } from '../../src/core/metro-atc.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import type { RoutePose } from '../../src/line/shanghai-route.ts'
import { buildLimits, curveKmh, inferLimits, LIMITS_URL, limitsText, mergeCells, METHOD, radiiOf, readDrivable } from '../../tools/metro-limits.ts'
import { FLOORS } from '../../tools/metro-radii.ts'
import { drivable, network, routes } from './metro-limits.shared.ts'

const LIMITS = limitPack()

const wanted = drivable.map(({ id }) => ({ id, lengthM: routes.route(id).lengthM, topKmh: fleetOf(id).topKmh }))

test('每条交路的限速首尾相接、盖满全程，不超过代表列车；缺一段就报出来', () => {
  assert.ok(wanted.length >= 44)
  assert.deepEqual(limitProblems(LIMITS, wanted), [])
  const id = '4-inner', own = limitsOf(id), short = { ...LIMITS, routes: { ...LIMITS.routes, [id]: { ...own, rows: own.rows.slice(0, -1) } } }
  assert.equal(limitProblems(short, wanted).length, 1)
  for (const { id: route, lengthM } of wanted) for (let m = 0; m < lengthM; m += 7) {
    const kmh = limitAt(tripLimits(limitsOf(route), { stopsM: [0, lengthM - 1] }, false), m, 0)
    if (!(kmh >= 20)) assert.fail(`${route} ${m} 没有限速`)
  }
})

test('重建逐字节一致，记着线网包的哈希', () => {
  assert.equal(limitsText(buildLimits()), readFileSync(LIMITS_URL, 'utf8'))
  assert.equal(LIMITS.network, network.hash)
})

/** 按朝向一米一米画出来的线，每 vertexM 取一个折点再加偏差，和地图折线一样粗 */
function sketch(lengthM: number, turnAt: (m: number) => number, vertexM = 100, noiseM = 0) {
  const points: { x: number; z: number }[] = []
  let heading = 0, x = 0, z = 0
  for (let m = 0; m <= lengthM; m++) {
    if (m % vertexM === 0) { const off = noiseM * [1, -1, 0.4, -0.7, 0.9, -1, 0.2][points.length % 7]!; points.push({ x: x + off * Math.cos(heading), z: z + off * Math.sin(heading) }) } // 下标取余，一定有
    heading += turnAt(m)
    x += Math.sin(heading)
    z -= Math.cos(heading)
  }
  const poseAt = (m: number): RoutePose => {
    const i = Math.min(points.length - 2, Math.floor(m / vertexM)), t = m / vertexM - i, a = points[i], b = points[i + 1]
    if (!a || !b) throw new RangeError(`${m}`)
    return { m, x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, headingRad: 0, structure: 'unknown' }
  }
  return { poseAt, lengthM: (points.length - 1) * vertexM, loop: false }
}

test('直线上折点左右偏 2 m 不限速；半径 350 m 的弯推得出，差不超过 5 km/h', () => {
  assert.deepEqual(inferLimits(sketch(5000, () => 0, 100, 2), 80).map(([, kmh]) => kmh), [80])
  const rows = inferLimits(sketch(4000, (m) => (m >= 2000 && m < 2400 ? 1 / 350 : 0)), 80), low = rows.filter(([, kmh]) => kmh < 80)
  assert.equal(low.length, 1, JSON.stringify(rows))
  assert.ok(Math.abs((low[0]?.[1] ?? 0) - curveKmh(350)) <= 5, JSON.stringify(rows))
  assert.deepEqual([300, 350, 418, 1000].map(curveKmh), [65, 70, 80, 120])
})

test('合并只降不升，没有过短的区段', () => {
  const raw = [...Array(100).fill(80), 65, 60, 65, 80, 80, 70, ...Array(100).fill(80)] as number[], merged = mergeCells(raw)
  assert.ok(merged.every((kmh, i) => kmh <= (raw[i] ?? 0)))
  for (const { id } of drivable) {
    const { rows, topKmh } = limitsOf(id)
    rows.slice(1, -1).forEach(([toM, kmh], i) => assert.ok(toM - (rows[i]?.[0] ?? 0) >= METHOD.minLowM - 1e-6, `${id} ${toM} ${kmh}/${topKmh}`))
  }
})

test('环线过接头限速不断开，绕到第二圈也有', () => {
  for (const id of ['4-inner', '4-outer']) {
    const route = routes.route(id), start = route.info.stops[9]?.station, plan = planTrip(route, start), limits = tripLimits(limitsOf(id), plan, true)
    for (const m of [0, 100, route.lengthM - 5]) assert.equal(limitAt(limits, m + route.lengthM, 0), limitAt(limits, m, 0))
    for (let m = plan.stopsM[0] ?? 0; m <= (plan.stopsM.at(-1) ?? 0) + 50; m += 11) assert.ok(limitAt(limits, m, 140) > 0, `${id} ${m}`)
  }
})

test('公开限速逐段盖过推定值，来源留着，别处不动', () => {
  const rows: LimitRow[] = [[1000, 80, null], [1500, 60, 250], [3000, 80, null]]
  const cited = (fromM: number, toM: number, kmh: number) => ({ route: 'x', fromM, toM, kmh, source: 's' })
  assert.deepEqual(applyCited(rows, [cited(1200, 2000, 45)], 80), [[1000, 80, null], [1200, 60, 250], [2000, 45, null, 's'], [3000, 80, null]])
  assert.deepEqual(applyCited(rows, [cited(0, 3000, 100)], 80), [[3000, 80, null, 's']])
  assert.deepEqual(applyCited(rows, [cited(1000, 1500, 65), cited(2500, 3000, 40)], 80), [[1000, 80, null], [1500, 65, null, 's'], [2500, 80, null], [3000, 40, null, 's']])
  assert.throws(() => applyCited(rows, [cited(2000, 4000, 45)], 80), /不对/)
})

test('1 号线三站段对照原来的资料包：同一个弯，限速相同', (t) => {
  const id = '1-xinzhuang-to-fujin-road', line = JSON.parse(readFileSync(new URL('../../data/lines/cn-shanghai-1/line.json', import.meta.url), 'utf8')) as { curves: { id: string; fromM: number; toM: number; radiusM: number }[]; blocks: { value: { fromM: number; toM: number; clearCodeKmh: number }[] } }
  const { pairs } = network.sampleLink, limits = tripLimits(limitsOf(id), { stopsM: [0, 1] }, false), radii = radiiOf(routes.route(id))
  const toRoute = (m: number): number => { const i = Math.max(1, pairs.findIndex(([at]) => at >= m)), a = pairs[i - 1], b = pairs[i]; if (!a || !b) throw new RangeError(`${m}`); return a[1] + (b[1] - a[1]) * (m - a[0]) / (b[0] - a[0]) }
  const found = line.curves.map(({ id: curve, fromM, toM, radiusM }) => {
    const from = toRoute(fromM), to = toRoute(toM), sharpestM = Math.min(...radii.slice(Math.floor(from / METHOD.stepM), Math.ceil(to / METHOD.stepM))), kmh = Math.min(...limits.filter((limit) => limit.toM > from && limit.fromM < to).map((limit) => limit.kmh))
    const code = Math.min(...line.blocks.value.filter((block) => block.toM > fromM && block.fromM < toM).map((block) => block.clearCodeKmh))
    t.diagnostic(`${curve}：资料包半径 ${radiusM} m、速度码 ${code}；这里半径 ${Math.round(sharpestM)} m、限速 ${kmh}，在全网里程 ${Math.round(from)}–${Math.round(to)}`)
    return { kmh, code }
  })
  // 第三个弯是三站段里唯一降速的地方
  assert.equal(found[2]?.kmh, found[2]?.code)
})

test('有公开设计最小半径的区段用它兜底：急得过头的折线放宽，别处不变；每条区段都对得上线网', () => {
  const bent = sketch(4000, (m) => (m >= 2000 && m < 2200 ? 1 / 160 : 0)), slowest = (rows: readonly LimitRow[]) => Math.min(...rows.map(([, kmh]) => kmh))
  assert.ok(slowest(inferLimits(bent, 80)) <= 50)
  assert.equal(slowest(inferLimits(bent, 80, [{ fromM: 1000, toM: 3000, radiusM: 300 }])), curveKmh(300))
  assert.deepEqual(inferLimits(bent, 80, [{ fromM: 0, toM: 1000, radiusM: 300 }]), inferLimits(bent, 80))
  const used = new Set(readDrivable().routes.flatMap(({ floors }) => floors.map(({ from, to }) => `${from} ${to}`)))
  assert.deepEqual(FLOORS.filter(({ from, to }) => !used.has(`${from} ${to}`)), [])
  assert.equal(FLOORS.filter(({ isSurveyed }) => isSurveyed).length, 25)
})
