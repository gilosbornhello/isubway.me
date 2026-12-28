import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { unpackDecks, type RoadDeckPack, type RoadDeckPoint } from '../../src/line/road-decks.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath } from '../../src/world/exterior-path.ts'
import { readRise } from '../../tools/city-rise.ts'

// 公路高架和匝道不能切进列车。4 号线外圈宝山路往上海火车站，曾有一条匝道从轨道边上起坡，横在车前面。
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const network = read('network') as ShanghaiNetwork, decks = unpackDecks(read('road-decks') as RoadDeckPack) // 仓库里，格式由数据检查查
/** 车厢半宽连晃动；车底、车顶离轨面；桥面上护栏和桥面下的梁 */
const CAR = { halfM: 1.55, lowM: 0.3, highM: 3.8 }, DECK = { railM: 1.2, beamM: 1.6 }, CELL_M = 40, EVERY_M = 2

function hits(lines: readonly (readonly RoadDeckPoint[])[], isIn: (route: string) => boolean): string[] {
  const cells = new Map<string, [RoadDeckPoint, RoadDeckPoint][]>(), out = new Set<string>()
  for (const line of lines) line.slice(1).forEach((b, i) => {
    const a = line[i] ?? b, [x0, x1] = [Math.min(a.x, b.x) - 20, Math.max(a.x, b.x) + 20], [z0, z1] = [Math.min(a.z, b.z) - 20, Math.max(a.z, b.z) + 20]
    for (let u = Math.floor(x0 / CELL_M); u <= x1 / CELL_M; u++) for (let v = Math.floor(z0 / CELL_M); v <= z1 / CELL_M; v++) { const key = `${u},${v}`; cells.set(key, [...(cells.get(key) ?? []), [a, b]]) }
  })
  const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))
  for (const { id, lengthM } of network.routes) {
    if (!isIn(id)) continue
    const path = createRoutePath(routes.route(id), heights.along(id))
    for (let m = 0; m <= lengthM; m += EVERY_M) {
      const own = path.frame.at(m)
      for (const [a, b] of cells.get(`${Math.floor(own.x / CELL_M)},${Math.floor(own.z / CELL_M)}`) ?? []) {
        const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((own.x - a.x) * dx + (own.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
        const awayM = Math.hypot(a.x + dx * t - own.x, a.z + dz * t - own.z), upM = a.y + (b.y - a.y) * t - own.y
        if (awayM < a.halfM + (b.halfM - a.halfM) * t + CAR.halfM && upM + DECK.railM > CAR.lowM && upM - DECK.beamM < CAR.highM) out.add(`${id} ${Math.round(m / 100) / 10} km`)
      }
    }
  }
  return [...out]
}

test('上海地铁每条交路从头到尾，公路桥面都不切进车身', () => {
  assert.deepEqual(hits(decks, (id) => !id.startsWith('maglev')), [])
})
test('把那条匝道放回轨道边上起坡，量得出来', () => {
  const ramp: RoadDeckPoint[] = [[-4768.5, 0.7], [-4813.2, 6.9], [-4835.5, 9.2]].map(([z = 0, y = 0]) => ({ x: 1581.6, z, y, halfM: 3, lanes: 1 }))
  assert.equal(new Set(hits([ramp], (id) => /^[34]-/.test(id)).map((own) => own.split(' ')[0])).size, 4)
})
