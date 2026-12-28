import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { InstancedMesh, MeshBasicMaterial } from 'three'
import { looksFor } from '../../src/app/metro-stations.ts'
import { watchTraffic } from '../../src/app/metro-traffic-run.ts'
import { resetCity, type CityFile } from '../../src/line/city-facts.ts'
import { trainOf } from '../../src/line/metro-cabs.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { besideRoute } from '../../src/line/metro-traffic.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createOtherTrains } from '../../src/world/exterior-others.ts'
import { berthOf, besideOf, createRoutePath, isMateClear, LEAST_IN, mateBreaks, mateHalts, shareInside, SIGHT_M, strayStops, withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { readRise } from '../../tools/city-rise.ts'

// 凡是画出来停着的别的车，至少九成车身在站台范围里；停不进去的整趟不出现，也不在镜头里凭空不见。七座城都跑。

const CITIES = ['shanghai', 'beijing', 'guangzhou', 'shenzhen', 'tokyo', 'newyork', 'moscow'] as const
const FILES = ['metro-cabs', 'metro-doors', 'metro-fleets', 'metro-forms', 'metro-limits', 'metro-power', 'metro-stations', 'metro-traffic'] as const satisfies readonly CityFile[]
/** 例外名单：画得出来、停着、却不在站台里的。要加一处，得写明是哪座城哪条交路哪一站、为什么 */
const EXCEPTIONS: readonly string[] = []
/** 看得见多远，和 exterior-others.ts 里的一样；再多一列车长 */
const SEEN_M = 1200, REACH_M = SEEN_M + 200
const CLOCK = { startS: 30_000, departS: 30_030 } as const
afterEach(() => resetCity())

function visit(city: string) {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  if (city !== 'shanghai') resetCity({ id: city, files: Object.fromEntries(FILES.filter((name) => existsSync(url(name))).map((name) => [name, read(name)])) })
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), styles = createStationStyles(read('metro-stations'))
  /** 和开车时走同一条路：站台、对向轨道、停不进去的站、另一条线 */
  const rideOf = (id: string) => {
    const route = routes.route(id), back = routes.route(route.info.opposite), along = heights.along(id), shape = shapeOf(fleetOf(id)), beside = besideRoute(routes, route)
    const mated = withMate(createRoutePath(route, along, berthOf(shape), designStops(route, back, along, looksFor(route.info, undefined, styles))), route, back, heights.along(back.id)), halts = mateHalts(mated, route, back)
    const path: ExteriorPath = { ...mated, strays: strayStops(mated, route, back, halts, shape.lengthM), ...(beside && { beside: besideOf(beside, heights.along(beside.id), back) }) }
    const stations = route.info.stops.map(({ station }) => station), watch = watchTraffic({ routes, route, stations, clock: CLOCK, seed: 5, halts, breaks: mateBreaks(path, route, back, fleetOf(back.id).lengthM, halts) })
    return { route, back, path, watch }
  }
  // 磁浮走在轨道梁上，对向另有画法
  return { ids: network.routes.filter(({ line }) => line !== 'maglev').map(({ id }) => id), rideOf }
}
const depthAt = ({ groundY, frame }: ExteriorPath, m: number): number => groundY - frame.at(m).y

for (const city of CITIES) test(`${city}：画出来停在站上的车，九成以上车身在站台里`, (t) => {
  const { ids, rideOf } = visit(city), wrong: string[] = []
  let inside = 0, unseen = 0, hidden = 0, elsewhere = 0
  for (const id of ids) {
    const { route, path, watch } = rideOf(id), { mate, stopsM } = path
    if (!mate) continue
    watch.plan.flows.forEach(({ route: own, options: { run } }, f) => {
      const lengthM = shapeOf(trainOf(own.id, null).fleet).lengthM, cuts = [...run.breaks ?? []]
      own.info.stops.forEach(({ station }, i) => {
        // 跨好几站的断口：只在头一站收住、最后一站接着开，中间几站不出现
        const cut = cuts.find(([first, { toStop = first }]) => i >= first && i <= toStop), [first, { inM, outM, toStop = first }] = cut ?? [-1, { inM: 0, outM: 0 }]
        for (const frontM of cut ? [...(i === first ? [inM] : []), ...(i === toStop ? [outM] : [])] : [run.stopsM[i] ?? 0]) {
          const there = f === 0 || !path.beside ? frontM : path.beside.thereOf(frontM), at = own === route ? null : route.info.stops.findIndex((stop) => stop.station.slice(stop.station.indexOf('/')) === station.slice(station.indexOf('/')))
          // 只有另一条线停的站：照离得最近的一处找
          const nearM = at !== null && at >= 0 ? stopsM[at] ?? 0 : route.lengthM - there, on = mate.trainAt(there, nearM), off = f === 0 ? null : path.beside?.frame.at(frontM)
          // 另一条线离开共用的一段以后，停在它自己的站里，不在这条线的轨道上
          if (off && (!on || Math.hypot(off.x - on.x, off.z - on.z) > 3)) { elsewhere++; continue }
          const seen = Array.from({ length: Math.ceil(lengthM / 10) + 1 }, (_, k) => Math.min(lengthM, k * 10)).flatMap((backM) => { const m = mate.ownOf(there - backM, nearM); return m !== null && mate.trainAt(there - backM, nearM) && depthAt(path, m) <= SIGHT_M ? [m] : [] })
          const front = mate.ownOf(there, nearM)
          if (seen.length === 0) { hidden++; continue }
          const share = front === null ? 0 : Math.max(...stopsM.map((stopM) => shareInside(path, path.lapM ? stopM + Math.round((front - stopM) / path.lapM) * path.lapM : stopM, front, lengthM)))
          if (share >= LEAST_IN) { inside++; continue }
          // 停不进去的：自己在它看得见的任何一处，这一趟都不该出现
          const middleM = seen[seen.length >> 1] ?? 0, isShown = [-SEEN_M, -800, -400, 0, 400, 800, SEEN_M].some((by) => { const m = middleM + by; return (path.lapM !== undefined || (m >= 0 && m <= route.lengthM)) && isMateClear(path, m - REACH_M, m + REACH_M) })
          if (!isShown) unseen++
          else if (!EXCEPTIONS.includes(`${city} ${id} ${station}`)) wrong.push(`${city} ${id} ${station} 只有 ${(share * 100).toFixed(0)}% 在站台里`)
        }
      })
    })
    // 前车和自己同一股、同一个停车点
    const { run } = watch.plan.ahead, lengthM = shapeOf(trainOf(id, null).fleet).lengthM
    for (const stopM of run.stopsM.filter((m) => m <= route.lengthM)) if (Math.max(...stopsM.map((own) => Math.max(shareInside(path, own, stopM - lengthM, lengthM), path.lapM ? shareInside(path, own + path.lapM, stopM - lengthM, lengthM) : 0))) < LEAST_IN) wrong.push(`${city} ${id} 前车停在 ${stopM.toFixed(0)}`)
  }
  t.diagnostic(`${inside} 处停在站台里，${unseen} 处停不进去所以整趟不出现，${hidden} 处在地下看不见，${elsewhere} 处是另一条线自己的站`)
  assert.deepEqual(wrong, [])
})

/** 各城挑一条有这种站的，从头开到尾 */
for (const city of CITIES) test(`${city}：对向的车开过来、开走都不在镜头里凭空不见`, (t) => {
  const { ids, rideOf } = visit(city), odd = ids.flatMap((id) => { const ride = rideOf(id), { path, route } = ride, at = Array.from({ length: Math.floor(route.lengthM / 200) }, (_, k) => k * 200).find((m) => m > 1500 && m < route.lengthM - 1500 && depthAt(path, m) <= SIGHT_M && !isMateClear(path, m - 30, m + 30)); return at === undefined ? [] : [{ ...ride, atM: at }] })
  t.diagnostic(`${odd.length} 条交路半路上有这种地方`)
  for (const { route, path, watch, atM } of odd.slice(0, 2)) {
    const others = createOtherTrains(path, new MeshBasicMaterial(), createCityUniforms()), farthestM = Math.min(route.lengthM, atM + 4000)
    let before: ReturnType<typeof others.shown> = [], beforeM = 0, count = 0
    for (let s = 0, m = Math.max(0, atM - 4000); m < farthestM; s++, m += 15) {
      const eye = path.frame.at(m)
      others.update({ trains: watch.at(s, m, []).filter(({ way }) => way !== 'ahead'), frontM: m, origin: eye, toM: m + 900, glare: 0, isDark: false })
      const now = others.shown()
      for (const { train, cars } of before) {
        if (now.some((own) => own.train.id === train.id) || now.length === 3 || train.shown < 1) continue
        const was = path.frame.at(beforeM), awayM = Math.min(...cars.map(({ matrix: { elements } }) => Math.hypot(elements[12] ?? 0, elements[14] ?? 0))), lowM = Math.max(...cars.map(({ matrix: { elements } }) => path.groundY - was.y - (elements[13] ?? 0)))
        assert.ok(awayM > 900 || lowM > SIGHT_M - 1.5 || depthAt(path, m) > 5, `${route.id} ${m} 处，${awayM.toFixed(0)} 米外的车不见了`)
      }
      if (now.length > before.length) count++
      before = now
      beforeM = m
    }
    t.diagnostic(`${route.id}：来过 ${count} 趟`)
    others.dispose()
  }
})

/** 路上别的车的形体里，摆成头尾两节时最多挪多少，m */
function mostShiftM(city: string): number {
  const { ids, rideOf } = visit(city), { path } = rideOf(ids[0] ?? assert.fail()), others = createOtherTrains(path, new MeshBasicMaterial(), createCityUniforms()), fleets = new Map(ids.map((id) => [trainOf(id, null).fleet.id, id]))
  let mostM = 0, count = 0
  for (const [fleet, id] of fleets) others.update({ trains: [{ fleet, shape: shapeOf(fleetOf(id)), way: 'ahead', frontM: 700, speedMs: 0, door: 0, doorSide: null, shown: 1 }], frontM: 500, origin: path.frame.at(500), toM: 5000, glare: 0, isDark: false })
  for (const mesh of others.group.children) {
    if (!(mesh instanceof InstancedMesh) || mesh.name !== 'other-trains') continue
    count++
    const uv = mesh.geometry.getAttribute('uv'), rear = mesh.geometry.getAttribute('chainM'), used = mesh.geometry.drawRange.count / 6 * 4
    for (let i = 0; i < used; i++) mostM = Math.max(mostM, Math.abs(uv.getY(i)), Math.abs(rear.getX(i)))
  }
  assert.equal(count, fleets.size, `${city} 有几种车没画出来`)
  others.dispose()
  return mostM
}
test('头尾两节的门只在上海挪：别的城市挪门量是 0，画出来和以前一样', () => {
  for (const city of CITIES) { const mostM = mostShiftM(city); resetCity(); if (city === 'shanghai') assert.ok(mostM > 1, `${mostM}`); else assert.equal(mostM, 0, city) }
})
