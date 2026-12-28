import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createTrackGeometry } from '../../src/line/alignment.ts'
import { loadLine } from '../../src/line/load.ts'
import { createProjection, unpackLine } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { createSampleLink } from '../../src/line/shanghai-sample.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { decodeGeo, type SourceFile } from '../../tools/shanghai-source.ts'
import { rawAt } from './shanghai-berths.shared.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const net: ShanghaiNetwork = read('shanghai/network.json')
const metro: SourceFile = read('shanghai/source/metro.json')
// 这个文件核的是里程、站点和公开资料对不对得上，所以用地图上的原线；画面上圆顺以后的线由 round-tracks.test.ts 核
const routes = createShanghaiRoutes({ ...net, hash: undefined }).drawn
const NORTH = '1-xinzhuang-to-fujin-road'
const near = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} 应为 ${expected} ±${tolerance}`)

test('每条交路：同一里程的采样点与原始折线相差不超过 5 cm；停靠点就是站点坐标', () => {
  const { toLocal } = createProjection(net.origin)
  const ways = new Map(metro.elements.filter((e) => e.type === 'way').map((e) => [e.id, e]))
  const nodes = new Map(metro.elements.filter((e) => e.type === 'node').map((e) => [e.id, e.at]))
  let worst = 0
  for (const route of net.routes) {
    const geometry = routes.route(route.id)
    const relation = metro.elements.find((e) => e.id === route.relation && e.type === 'relation')
    const raw = (relation?.ways ?? []).flatMap((id, k) => unpackLine(ways.get(id)?.line ?? []).slice(k === 0 ? 0 : 1)).map((p) => toLocal(decodeGeo(p)))
    let i = 1, along = 0
    // 原始折线与采样同向前进，逐段比对，不会把别处交叉的轨道当成最近点
    for (let atM = 0; atM <= route.lengthM; atM += 7) {
      const m = rawAt(route.id, atM)
      if (m === null) continue // 换过股道的一段由 shanghai-berths.test.ts 对公开轨道核
      const { x, z } = geometry.poseAt(atM)
      let a = raw[i - 1] ?? assert.fail(), b = raw[i] ?? assert.fail(), step = Math.hypot(b.x - a.x, b.y - a.y)
      while (along + step < m && i < raw.length - 1) {
        along += step; i++
        a = raw[i - 1] ?? assert.fail(); b = raw[i] ?? assert.fail(); step = Math.hypot(b.x - a.x, b.y - a.y)
      }
      const t = (m - along) / step
      worst = Math.max(worst, Math.hypot(x - a.x - (b.x - a.x) * t, -z - a.y - (b.y - a.y) * t))
    }
    for (const { node, m } of [...route.stops, ...route.passes]) {
      if (node === null) continue // 推定位置没有节点，由 shanghai-corrections.test.ts 核对垂足
      const at = toLocal(decodeGeo(nodes.get(node) ?? assert.fail())), pose = geometry.poseAt(m)
      assert.ok(Math.hypot(pose.x - at.x, -pose.z - at.y) <= 0.02, `${route.id} ${node}`)
    }
  }
  assert.ok(worst <= 0.05, `最大 ${worst} m`)
})

test('位置和朝向连续：每米位移不超过 1 m，朝向每米变化不超过 2°', () => {
  for (const route of net.routes) {
    const geometry = routes.route(route.id)
    let last = geometry.poseAt(0)
    for (let m = 1; m <= route.lengthM; m++) {
      const pose = geometry.poseAt(m)
      const step = Math.hypot(pose.x - last.x, pose.z - last.z), turn = Math.abs(pose.headingRad - last.headingRad) * 180 / Math.PI
      if (step > 1 + 1e-9 || step < 0.85 || turn > 2) assert.fail(`${route.id} 里程 ${m}：位移 ${step}，转 ${turn}°`)
      last = pose
    }
  }
})

test('朝向指向前进方向，对向交路在同一处约差 180°', () => {
  const north = routes.route(NORTH), south = routes.route('1-fujin-road-to-xinzhuang')
  const at = north.stop('1/xujiahui').m
  const { x, z, headingRad } = north.poseAt(at), ahead = north.poseAt(at + 50)
  near(Math.atan2(ahead.x - x, -(ahead.z - z)), headingRad, 0.02)
  const back = south.poseAt(south.stop('1/xujiahui').m)
  near(Math.abs(Math.cos(back.headingRad - headingRad) + 1), 0, 0.01)
})

test('4 号线：越过起点继续开，内圈一圈顺时针转 360°，外圈相反', () => {
  for (const [id, sign] of [['4-inner', 1], ['4-outer', -1]] as const) {
    const ring = routes.route(id), { lengthM } = ring
    const a = ring.poseAt(100), b = ring.poseAt(lengthM + 100)
    near(b.x, a.x, 1e-6); near(b.z, a.z, 1e-6)
    near(b.headingRad - a.headingRad, sign * 2 * Math.PI, 1e-9)
    let last = ring.poseAt(lengthM - 5)
    for (let m = lengthM - 4; m < lengthM + 5; m++) {
      const pose = ring.poseAt(m)
      assert.ok(Math.hypot(pose.x - last.x, pose.z - last.z) <= 1 + 1e-9 && Math.abs(pose.headingRad - last.headingRad) < 0.04)
      last = pose
    }
    assert.deepEqual(ring.advance(lengthM - 10, 30), { m: lengthM + 20, ended: null })
    near(ring.poseAt(-1).m, lengthM - 1, 1e-9)
    assert.equal(ring.nextStop(lengthM - 1)?.index, 0)
    near(ring.nextStop(lengthM - 1)?.distanceM ?? NaN, 1, 1e-9)
  }
})

test('开放线路：到头停住并说明在哪头，超出范围直接报错', () => {
  const route = routes.route(NORTH)
  assert.deepEqual(route.advance(10, -30), { m: 0, ended: 'start' })
  assert.deepEqual(route.advance(route.lengthM - 10, 30), { m: route.lengthM, ended: 'end' })
  assert.deepEqual(route.advance(100, 30), { m: 130, ended: null })
  assert.ok(route.poseAt(0) && route.poseAt(route.lengthM))
  for (const m of [-0.01, route.lengthM + 0.01, NaN, Infinity]) assert.throws(() => route.poseAt(m), RangeError)
  assert.throws(() => routes.route('19-x'), /没有交路/)
})

test('最近站、下一站和末站', () => {
  const route = routes.route(NORTH), hengshan = route.stop('1/hengshan-road')
  assert.equal(hengshan.index, 8)
  assert.deepEqual([route.nearestStop(hengshan.m + 200).station, route.nearestStop(hengshan.m + 200).distanceM], ['1/hengshan-road', -200])
  assert.equal(route.nextStop(hengshan.m)?.station, '1/changshu-road', '停在站上时，下一站是前方那座')
  assert.equal(route.nextStop(hengshan.m - 1)?.station, '1/hengshan-road')
  assert.equal(route.nextStop(route.lengthM), null)
  assert.equal(route.nearestStop(0).station, '1/xinzhuang')
})

test('沿线前后点：开放线路截到端点，环线绕过起点', () => {
  const route = routes.route(NORTH)
  assert.deepEqual(route.around(1000, 100, 200, 50).map((p) => p.m), [900, 950, 1000, 1050, 1100, 1150, 1200])
  assert.deepEqual(route.around(20, 100, 60, 50).map((p) => p.m), [0, 20, 70, 80].filter((m) => m <= 80))
  assert.equal(routes.route('4-inner').around(0, 100, 100, 50).length, 5)
  assert.throws(() => route.around(0, 1, 1, 0), RangeError)
})

test('分层区段首尾相连，覆盖全程，与轨道标签一致', () => {
  for (const { id, lengthM } of net.routes) {
    const list = routes.route(id).structures
    assert.equal(list[0]?.fromM, 0)
    near(list.at(-1)?.toM ?? NaN, lengthM, 0.02)
    list.slice(1).forEach((s, i) => { assert.equal(s.fromM, list[i]?.toM); assert.notEqual(s.structure, list[i]?.structure) })
  }
  assert.equal(routes.route(NORTH).poseAt(routes.route(NORTH).stop('1/hengshan-road').m).structure, 'underground')
  assert.equal(routes.route(NORTH).poseAt(routes.route(NORTH).stop('1/fujin-road').m).structure, 'elevated')
})

test('换线：徐家汇可到 9、11 号线并给出对方里程；同名异站不算', () => {
  const list = routes.transfersAt('1/xujiahui')
  assert.deepEqual([...new Set(list.map((t) => t.line))].sort(), ['1', '11', '9'])
  assert.equal(list.length, 2 + 2 + 4)
  for (const t of list) {
    const pose = routes.route(t.route).poseAt(t.m), here = routes.route(NORTH).poseAt(routes.route(NORTH).stop('1/xujiahui').m)
    assert.ok(Math.hypot(pose.x - here.x, pose.z - here.z) < 500)
    assert.equal(t.sameStation, t.line === '1')
  }
  assert.ok(routes.transfersAt('2/south-pudong-road').every((t) => t.line === '2'))
  assert.throws(() => routes.transfersAt('1/nowhere'), /没有车站/)
})

test('从地图点回到线上：给出最近里程和横向距离', () => {
  const route = routes.route(NORTH), { x, z, headingRad } = route.poseAt(12000)
  const hit = route.project(x + 30 * Math.cos(headingRad), z + 30 * Math.sin(headingRad))
  near(hit.m, 12000, 1.5); near(hit.offsetM, 30, 0.5)
})

test('投影误差：对照 WGS84 椭球，全网站间直线距离相差不超过 0.5%', () => {
  const E2 = 0.00669437999014, A = 6378137
  let worst = 0
  for (const route of net.routes) {
    const { toGeo } = createProjection(net.origin), poses = route.stops.map((s) => routes.route(route.id).poseAt(s.m))
    poses.slice(1).forEach((b, i) => {
      const a = poses[i] ?? assert.fail(), p = toGeo({ x: a.x, y: -a.z }), q = toGeo({ x: b.x, y: -b.z })
      const lat = (p.lat + q.lat) / 2 * Math.PI / 180, w = Math.sqrt(1 - E2 * Math.sin(lat) ** 2)
      const trueM = Math.hypot((q.lon - p.lon) * Math.PI / 180 * A * Math.cos(lat) / w, (q.lat - p.lat) * Math.PI / 180 * A * (1 - E2) / w ** 3)
      worst = Math.max(worst, Math.abs(Math.hypot(b.x - a.x, b.z - a.z) / trueM - 1))
    })
  }
  assert.ok(worst < 0.005 && worst > 0.0005, `${(worst * 100).toFixed(3)}%`)
})

const line = await loadLine(read('lines/cn-shanghai-1/line.json'))
const link = createSampleLink(line, net, routes)
const cab = createTrackGeometry(line)

test('三站样板：里程往返一致，三站对上全网站点，横向不超过原有公差 8 m', () => {
  assert.equal(link.route.id, NORTH)
  for (const station of line.stations) {
    const stop = link.route.stop(`1/${station.id}`)
    near(link.toRouteM(station.centreM.value), stop.m, 0.6, station.id)
    near(link.toLineM(stop.m) ?? NaN, station.centreM.value, 0.6, station.id)
    // 驾驶线形沿线方向整体靠后二三十米；地图站点仍须落在样板站台之内
    const { x, z } = link.route.poseAt(stop.m), onCab = cab.poseAt(station.centreM.value)
    const alongM = (x - onCab.x) * Math.sin(onCab.heading) - (z - onCab.z) * Math.cos(onCab.heading)
    const at = station.centreM.value + alongM
    assert.ok(at > station.platformFromM.value && at < station.platformToM.value, `${station.id} 错开 ${alongM.toFixed(1)} m`)
  }
  let lateral = 0, along = 0
  for (let m = 10700; m <= 13900; m++) {
    const routeM = link.toRouteM(m), a = cab.poseAt(m), hit = link.route.project(a.x, a.z)
    near(link.toLineM(routeM) ?? NaN, m, 1e-6)
    lateral = Math.max(lateral, hit.offsetM)
    along = Math.max(along, Math.abs(hit.m - routeM))
  }
  near(lateral, net.sampleLink.maxLateralM, 0.02)
  near(along, net.sampleLink.maxAlongM, 0.02)
  assert.ok(lateral <= 8, `${lateral} m`)
  assert.throws(() => link.toRouteM(10699), RangeError)
  assert.equal(link.toLineM(0), null)
})

test('三站样板 10700–13900 m 逐米：拉远用的位置与驾驶坐标是同一点，逐米不跳', () => {
  const cabStep = { min: Infinity, max: 0 }
  let last: { x: number; z: number; headingRad: number } | null = null
  for (let m = 10700; m <= 13900; m++) {
    const shown = link.poseAt(link.toRouteM(m)), expected = cab.poseAt(m)
    near(shown.x, expected.x, 1e-6, `${m} x`); near(shown.z, expected.z, 1e-6, `${m} z`)
    // 朝向可以差整圈，画面上是同一个方向
    near(Math.cos(shown.headingRad - expected.heading), 1, 1e-12, `${m} 朝向`)
    near(shown.headingRad, expected.heading, 1e-6, `${m} 朝向`)
    if (last) {
      const step = Math.hypot(shown.x - last.x, shown.z - last.z)
      cabStep.min = Math.min(cabStep.min, step); cabStep.max = Math.max(cabStep.max, step)
      assert.ok(Math.abs(shown.headingRad - last.headingRad) < 0.004, `${m} 朝向跳动`) // 最急的弯半径三百多米
    }
    last = shown
  }
  assert.ok(cabStep.min > 0.99 && cabStep.max < 1.01, `逐米位移 ${cabStep.min}–${cabStep.max}`)
  // 上面成立是因为位置取自驾驶线形；两份线形之间的纵向差仍在，没有修正，如实写在数据里
  assert.ok(net.sampleLink.maxAlongM > 30 && net.sampleLink.maxAlongM < 40)
})

test('三站样板：拉远时车辆就在驾驶坐标上，进出样板段都不跳', () => {
  for (const m of [10700, 11051.21, 12524.21, 13100.5, 13900]) {
    const inside = link.poseAt(link.toRouteM(m)), expected = cab.poseAt(m)
    near(inside.x, expected.x, 1e-6); near(inside.z, expected.z, 1e-6); near(inside.headingRad, expected.heading, 1e-6)
  }
  const from = link.toRouteM(10700) - 700, to = link.toRouteM(13900) + 700
  let last = link.poseAt(from)
  for (let m = from + 1; m <= to; m++) {
    const pose = link.poseAt(m), step = Math.hypot(pose.x - last.x, pose.z - last.z)
    assert.ok(step > 0.85 && step < 1.1, `里程 ${m} 位移 ${step}`)
    assert.ok(Math.abs(pose.headingRad - last.headingRad) < 0.035, `里程 ${m} 朝向跳动`)
    last = pose
  }
  assert.deepEqual(link.poseAt(from), link.route.poseAt(from), '离开过渡段后就是地图线')
})
