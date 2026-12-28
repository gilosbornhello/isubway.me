import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { isFlyover, unpackDecks, type RoadDeckPack, type RoadDeckPoint } from '../../src/line/road-decks.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { withMate } from '../../src/world/exterior-path.ts'
import { lowBridgesOf } from '../../src/world/low-bridges.ts'
import { contactHeightAt, overheadOf } from '../../src/world/power-draw.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { undersideAt } from '../../src/world/street-deck.ts'
import { oversOf } from '../../src/world/street-over.ts'
import { readRise } from '../../tools/city-rise.ts'

// 从露天轨道上面过的桥，和接触网要隔得开：接触线、承力索、腕臂、柱子、架空地线都不穿进桥里。

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) // 仓库里，格式由数据检查查
const network = read('network') as ShanghaiNetwork, decks = unpackDecks(read('road-decks') as RoadDeckPack), rise = readRise('shanghai'), overs = oversOf(rise?.overs), routes = createShanghaiRoutes(network), heights = createTrackHeights(network, rise)
const wired = network.routes.filter(({ line }) => supplyOf(line) === 'catenary')
afterEach(() => resetCity())
/** 带电的线离桥底至少这么远。直流 1500 V 的静态空气间隙 */
const AIR_M = 0.15
function pathOf(id: string, withLows = true): ExteriorPath {
  const route = routes.route(id), other = routes.route(route.info.opposite), mated = withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id)))), route, other, heights.along(other.id))
  return { ...mated, supply: 'catenary', ...(withLows && { lows: lowBridgesOf(mated.frame, (x, z) => route.project(x, z).m, overs) }) }
}

test('全市的公路高架，桥底离接触线、承力索、腕臂和柱顶都隔得开', (t) => {
  const CELL_M = 40, cells = new Map<string, RoadDeckPoint[][]>(), wrong = new Set<string>()
  for (const line of decks) line.slice(1).forEach((b, i) => {
    const a = line[i] ?? b
    for (let u = Math.floor((Math.min(a.x, b.x) - 14) / CELL_M); u <= (Math.max(a.x, b.x) + 14) / CELL_M; u++) for (let v = Math.floor((Math.min(a.z, b.z) - 14) / CELL_M); v <= (Math.max(a.z, b.z) + 14) / CELL_M; v++) { const key = `${u},${v}`; cells.set(key, [...(cells.get(key) ?? []), [a, b]]) }
  })
  let least = Infinity
  for (const { id, lengthM } of wired) {
    const path = pathOf(id), line = overheadOf(path)
    const gapAt = ([x, y, z]: readonly [number, number, number], railY: number): number => (cells.get(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`) ?? []).reduce((low, piece) => { const bottom = undersideAt(piece, { x, z }); return bottom === null || bottom < railY ? low : Math.min(low, bottom - y) }, Infinity)
    for (let m = 0; m <= lengthM; m += 2) {
      const own = path.frame.at(m)
      if (path.groundY - own.y > 1.2) continue
      // 柱子和腕臂按每一处都立着算，比真画的更严
      const side = path.masts?.sideAt(m) ?? 1, gapM = Math.min(...[line.wireAt(m), line.carrierAt(m), own.place(side * 2, line.carrierAt(m)[1] - own.y), own.place(side * 4.1, contactHeightAt(path, m) + 1.5)].map((at) => gapAt(at, own.y)))
      least = Math.min(least, gapM)
      if (gapM < AIR_M) wrong.add(`${id} ${Math.round(m / 100) / 10} km ${gapM.toFixed(2)}`)
    }
  }
  t.diagnostic(`最小 ${least.toFixed(2)} m`)
  assert.deepEqual([...wrong], [])
  assert.ok(least < 2, '该有压着接触网的高架')
})

/** 画出来的近景里，有多少点伸进了矮桥 */
function pierced(id: string, path: ExteriorPath, m: number): number {
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), origin = path.frame.at(m)
  exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 6.2, isAlone: true, isCab: true })
  const { geometry } = exterior.way, position = geometry.getAttribute('position'), index = geometry.index ?? assert.fail('没有次序')
  let count = 0
  for (let i = 0; i < geometry.drawRange.count; i++) {
    const k = index.getX(i)
    if (position.getY(k) < 4.5) continue // 桥底都在轨面 5.5 m 以上
    const at = { x: position.getX(k) + origin.x, z: position.getZ(k) + origin.z }, y = position.getY(k) + origin.y
    for (const { points } of overs) { const bottom = undersideAt(points, at); if (bottom !== null && bottom > origin.y + 4 && y > bottom + 0.03) count++ }
  }
  exterior.dispose()
  return count
}
test('六座矮桥下面，接触网压低着过，柱子不立在桥下', (t) => {
  const seen = new Set<string>()
  let bare = 0
  for (const { id } of wired) {
    const path = pathOf(id), line = overheadOf(path)
    for (const low of path.lows ?? []) {
      seen.add(id)
      for (let m = low.fromM; m <= low.toM; m += 0.5) for (const at of [line.wireAt(m), line.carrierAt(m)]) { const [x, y, z] = at, bottom = low.undersideAt({ x, z }); assert.ok(bottom === null || bottom - y >= AIR_M, `${id} ${m} ${((bottom ?? 0) - y).toFixed(2)}`) }
      assert.equal(pierced(id, path, Math.max(0, low.fromM - 30)), 0, `${id} ${low.fromM.toFixed(0)}`)
      if (bare === 0) bare += pierced(id, pathOf(id, false), Math.max(0, low.fromM - 30))
    }
  }
  t.diagnostic(`${[...seen].join('、')}；不压低有 ${bare} 个点穿进桥里`)
  assert.equal(new Set([...seen].map((id) => id.split('-')[0])).size, 4)
  assert.ok(bare > 0, '照平常画该量得出穿桥')
})
test('别的城市不压低', () => {
  const route = routes.route('4-outer')
  resetCity({ id: 'newyork', files: {} })
  assert.deepEqual(lowBridgesOf(createRoutePath(route, heights.along('4-outer')).frame, (x, z) => route.project(x, z).m, overs), [])
})

test('共和新路跨铁路的两幅桥都画了，接在上面的匝道没有断在半空的头', () => {
  const near = decks.filter((line) => line.some(({ x, z }) => Math.hypot(x - 1580, z + 4770) < 120)), loose: string[] = []
  assert.ok(near.length >= 6)
  for (const line of near) for (const tip of [line[0], line.at(-1)]) {
    if (!tip || tip.y < 1 || Math.hypot(tip.x - 1580, tip.z + 4770) > 260) continue
    if (!decks.some((other) => other !== line && other.slice(1).some((b, i) => { const a = other[i] ?? b, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((tip.x - a.x) * dx + (tip.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a.x + dx * t - tip.x, a.z + dz * t - tip.z) < 1 && Math.abs(a.y + (b.y - a.y) * t - tip.y) < 0.6 }))) loose.push(`${tip.x},${tip.z} 高 ${tip.y}`)
  }
  assert.deepEqual(loose, [])
})
test('只认上海共和新路这两幅，地面那一段和别的城市的同名路不算', () => {
  const road = { bridge: true, class: 'primary', name: '共和新路', points: [{ x: 1582, z: -4769 }, { x: 1601, z: -4867 }] } as const
  assert.equal(isFlyover(road), true)
  assert.equal(isFlyover({ ...road, bridge: false }), false)
  assert.equal(isFlyover({ ...road, points: [{ x: 1100, z: -7000 }] }), false)
  resetCity({ id: 'newyork', files: {} })
  assert.equal(isFlyover(road), false)
})
