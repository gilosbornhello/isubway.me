import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { resetCity } from '../../src/line/city-facts.ts'
import { LANES, unpackMoves, type PierPack, type PierPlan } from '../../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { Block } from '../../src/world/city-blocks.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath, TROUGH } from '../../src/world/exterior-path.ts'
import { PIER_EVERY_M } from '../../src/world/rail-bridge.ts'
import { createLineMap } from '../../src/world/street-deck.ts'
import { createGround, standFar, standPier } from '../../src/world/street-piers.ts'
import { openNetwork } from '../../tools/open-network.ts'
import { farPiers, nearStands } from '../../tools/piers.ts'
import { dugTracks, roadPiers } from '../../tools/road-piers.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'
import { gridOf, isHit, pierFaces, STEP_M, type Body, type Frame } from './body-clear.shared.ts'

// 上海全网每条交路从头到尾，正线车身里不许立着桥墩。线网和页面上的一样，磁浮和机场线都并进来。
// piers.json 按次序记哪根挪到哪，次序照加开以后的线网排；少并一条线，后面的就全错位，墩子会立到轨道中间。

const pack = JSON.parse(readFileSync(new URL('../../data/shanghai/piers.json', import.meta.url), 'utf8')) as PierPack // 格式由 pier-plan.test.ts 查
const { network: open, rise } = await openNetwork('shanghai'), heights = createTrackHeights(open, rise), routes = createShanghaiRoutes(open)
const piers = farPiers('shanghai', open, heights), plan: PierPlan = { far: unpackMoves(pack.far), near: {}, ...(pack.count !== undefined && { count: pack.count }) }
after(() => resetCity())
/** 车体半宽各加一点晃动：A 型车 3 m，机场线 3.3 m，磁浮 3.7 m */
const bodyOf = (line: string): Body => ({ halfM: line === 'maglev' ? 1.9 : line === 'airport' ? 1.7 : 1.55, lowM: 0.3, highM: 3.88 })

function hitsOf(blocks: readonly Block[], highM?: number): { readonly bad: string[]; readonly lines: ReadonlySet<string> } {
  const near = gridOf(blocks.flatMap(pierFaces)), bad = new Set<string>(), lines = new Set<string>()
  for (const { id, line, through } of open.routes) for (const service of [undefined, ...(through?.services.slice(0, 1) ?? [])]) {
    const route = routes.route(id, service), { frame } = createRoutePath(route, heights.along(id, service)), body = { ...bodyOf(line), ...(highM !== undefined && { highM }) }
    for (let m = 0; m <= route.lengthM; m += STEP_M) {
      const on = frame.at(m) as Frame
      if (on.y < -TROUGH.deepM) continue // 引道槽敞着的一截也量，盖上了才算隧道
      lines.add(line)
      if (near(on).some((face) => isHit(on, face, body))) bad.add(`${id}${service === undefined ? '' : ' 大站车'} ${Math.round(m)} m`)
    }
  }
  return { bad: [...bad], lines }
}
/** 离轨道中线多近算侵入：公路墩 4.3 m，是 street-deck.ts 里露天的墩一直用的；铁路墩 2.44 m，是 piers.md 里写的。引道槽连墙半宽 3.1 m，墩子不许进去，也不许悬在上面 */
const ROAD_ROOM_M = 4.3, RAIL_ROOM_M = 2.44, DUG_M = TROUGH.wallM + TROUGH.thickM, OWN_DECK_M = 1, WIRE_TOP_M = 6.15
const dug = createLineMap(dugTracks(open, heights))
/** 立在地上的墩子，横桥那一边到轨道中线不够远的，连槽里的 */
function tightOf(blocks: readonly Block[], roomM: number): string[] {
  return blocks.flatMap((pier) => {
    const halfM = pier.northSouthM / 2, topM = pier.heightM - OWN_DECK_M
    if (pier.baseM !== 0) return []
    return dug.around(pier, halfM + Math.max(roomM, DUG_M), -TROUGH.deepM, topM).flatMap(({ a, b }) => {
      const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((pier.x - a.x) * dx + (pier.z - a.z) * dz) / (dx * dx + dz * dz || 1))), y = a.y + (b.y - a.y) * t, clearM = Math.hypot(a.x + dx * t - pier.x, a.z + dz * t - pier.z) - halfM
      return y < topM && y >= -TROUGH.deepM && clearM < Math.max(roomM, y < -0.6 ? DUG_M : 0) - 0.05 ? [`${pier.x.toFixed(0)},${pier.z.toFixed(0)} 离中线 ${clearM.toFixed(2)} m，轨面 ${y.toFixed(1)} m`] : []
    })
  })
}
const hits = (moves: PierPlan) => hitsOf(standFar(piers, moves))

test('上海全网每条交路，连大站车、磁浮和机场线，从头到尾车身里没有桥墩', () => {
  const { bad, lines } = hits(plan)
  assert.equal(plan.count, piers.length, '重跑 tools/piers.ts')
  assert.deepEqual(bad, [])
  assert.ok(['3', '5', '11', '16', 'maglev', 'airport'].every((line) => lines.has(line)), [...lines].join())
})
test('近处那一层：每条交路画的墩子，都不立在车行道、路口、国铁股道和任何一条正线的车身里；远处那一层也一样', () => {
  const problems: string[] = [], tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('../../data/shanghai/streets', import.meta.url))), problems), roads = tiles.flatMap((own) => own.roads), junctions = tiles.flatMap((own) => own.junctions), tracks = tiles.flatMap(({ rail }) => rail?.tracks ?? [])
  const grounds = [['车行道', createGround({ roads, junctions: [] })], ['路口', createGround({ roads: [], junctions })], ['国铁股道', createGround({ roads: [], junctions: [], tracks })]] as const, bad: string[] = [], counts = new Map<string, number>(), blocks: Block[] = []
  assert.deepEqual(problems, [])
  const check = (what: string, legs: readonly Block[]): void => { for (const leg of legs) for (const [name, ground] of grounds) if (leg.baseM === 0 && ground.clearOf(leg, leg.northSouthM / 2) < leg.northSouthM / 2) bad.push(`${what} 立在${name}上`) }
  standFar(piers, plan).forEach((pier) => check(`远处 ${pier.x.toFixed(0)},${pier.z.toFixed(0)}`, [pier]))
  for (const { nearId, stands } of nearStands('shanghai', open, heights)) {
    const moves = unpackMoves(pack.near[nearId] ?? [])
    counts.set(nearId, stands.length)
    for (const { key, topM, wideM, at, headingAt } of stands) {
      const spot = moves.get(key), alongM = spot?.alongM ?? 0
      if (spot === null) continue
      const plain: Block = { ...at(alongM, 0), eastWestM: 1.8, northSouthM: wideM, heightM: topM, baseM: 0, turnRad: headingAt(alongM) - Math.PI / 2, kind: 'mapped', tone: 0 }, legs = spot ? standPier(plain, { ...spot, alongM: 0 }) : [plain]
      check(`近处 ${nearId} ${Math.floor(key / LANES) * PIER_EVERY_M} m`, legs)
      blocks.push(...legs)
    }
  }
  assert.deepEqual(bad, [])
  assert.ok([...counts].filter(([id, count]) => /^(airport|maglev)-/.test(id) && count > 50).length === 4, JSON.stringify([...counts]))
  assert.deepEqual(hitsOf(blocks).bad, [])
  assert.deepEqual(tightOf([...standFar(piers, plan), ...blocks], RAIL_ROOM_M), [], '离轨道不够远，或者在引道槽里')
})
test('公路高架的墩子：露天段、引道槽和洞口，哪一条正线的车身里都没有，离轨道留够，也不在槽里；为引道改立的几根不压车行道、路口和国铁股道，横梁高过接触网柱顶', () => {
  const blocks = roadPiers(open, heights, pack.road), plain = roadPiers(open, heights), isOld = new Set(plain.map((own) => JSON.stringify(own))), fresh = blocks.filter((own) => !isOld.has(JSON.stringify(own)))
  assert.ok(blocks.length > 20_000)
  const { bad, lines } = hitsOf(blocks)
  assert.deepEqual(bad, [])
  assert.ok(lines.has('1'))
  assert.deepEqual(tightOf(blocks, ROAD_ROOM_M), [])
  const problems: string[] = [], tiles = decodeAll(readStreetFiles(fileURLToPath(new URL('../../data/shanghai/streets', import.meta.url))), problems), ground = createGround({ roads: tiles.flatMap((own) => own.roads), junctions: tiles.flatMap((own) => own.junctions), tracks: tiles.flatMap(({ rail }) => rail?.tracks ?? []) }), legs = fresh.filter(({ baseM }) => baseM === 0), beams = fresh.filter(({ baseM }) => baseM > 0)
  assert.deepEqual(problems, [])
  assert.ok(legs.length >= 7 && beams.length >= 4, `${legs.length} 根柱子 ${beams.length} 根横梁`)
  for (const leg of legs) assert.ok(ground.clearOf(leg, leg.northSouthM / 2) >= leg.northSouthM / 2, `${leg.x.toFixed(0)},${leg.z.toFixed(0)} 压着路或股道`)
  assert.deepEqual(hitsOf(beams, WIRE_TOP_M).bad, [], '横梁太低')
  // 反例：不照资料改，1 号线汶水路到上海马戏城的引道上两个方向都有墩子挡着
  assert.ok(hitsOf(plain).bad.some((own) => own.startsWith('1-')) && tightOf(plain, ROAD_ROOM_M).length >= 7)
})
test('反例：安排错开二百来根，墩子就立到轨道中间；记着的根数对不上，画的时候一根都不套', () => {
  const far = new Map([...plan.far].map(([key, spot]) => [key + 224, spot]))
  assert.ok(hits({ far, near: {} }).bad.length > 20)
  assert.equal(standFar(piers, { ...plan, count: piers.length - 224 }), piers)
})
