import assert from 'node:assert/strict'
import test from 'node:test'
import { mainRailAround, MOST, PART, planMainRail, RAIL_M, type MainRailData, type MainTrack } from '../../src/world/main-rail.ts'

const track = (id: number, x: number, from: number, to: number, own: Partial<MainTrack> = {}): MainTrack => ({ id, points: [{ x, z: from }, { x, z: to }], power: 'overhead', bridge: false, tunnel: false, layer: 0, ends: [-1, -1], ...own })
const bare = { points: [], platforms: [], roadsOn: ({ bridge }: MainTrack) => (bridge ? [{ x: 0, z: 0 }] : []), coverAt: () => Infinity, isRoofed: () => false }
/** 假数据：十六股道的车站，两座站台 */
const YARD: MainRailData = { ...bare,
  tracks: Array.from({ length: 16 }, (_, i) => track(i, i * 5 + (i > 3 ? 10 : 0) + (i > 7 ? 10 : 0), -900, 900)),
  platforms: [18, 48].map((x, id) => ({ id, shape: 'area' as const, points: [{ x, z: -220 }, { x: x + 8, z: -220 }, { x: x + 8, z: 220 }, { x, z: 220 }] })),
}

test('国铁股道：两样东西加起来不过两万个三角形，再密也压得住', () => {
  const dense: MainRailData = { ...YARD, tracks: Array.from({ length: 80 }, (_, i) => track(i, i * 5, -1200, 1200)) }
  for (const data of [YARD, dense]) {
    const { quads, boxes } = mainRailAround(planMainRail(data), { x: 30, z: 0 })
    assert.ok(quads.length > 1000 && boxes.length > 50, `${quads.length} 面 ${boxes.length} 块`)
    assert.ok(quads.length * 2 + boxes.length * 10 <= 20_000 && quads.length <= MOST.quads, `${quads.length * 2 + boxes.length * 10} 个三角形`)
    assert.ok(quads.every(({ corners }) => corners.every(({ x, y, z }) => Number.isFinite(x + y + z) && y >= 0)), '有面钻到地下或不是数')
  }
})

test('国铁股道：接触网支柱不立在股道上', () => {
  const { boxes } = mainRailAround(planMainRail(YARD), { x: 30, z: 0 }), masts = boxes.filter(({ y, high }) => y < 0.01 && high > 7)
  assert.ok(masts.length > 20)
  for (const { x } of masts) for (const { points } of YARD.tracks) assert.ok(Math.abs(x - (points[0]?.x ?? 0)) > 2.2, `支柱 ${x}`)
})

test('国铁股道：上桥的引道是缓坡，没有台阶；隧道里的不画', () => {
  const tracks = [track(1, 0, -800, -100, { ends: [-1, 7] }), track(2, 0, -100, 100, { bridge: true, layer: 1, ends: [7, 8] }), track(3, 0, 100, 160, { ends: [8, 9] }), track(4, 0, 160, 900, { ends: [9, -1] }), track(5, 50, -800, 800, { tunnel: true })]
  const { runs } = planMainRail({ ...bare, tracks }), high = runs.flatMap(({ spots }) => spots).sort((a, b) => a.z - b.z)
  assert.equal(runs.length, 4)
  high.slice(1).forEach((p, i) => { const q = high[i]; if (q) assert.ok(Math.abs(p.y - q.y) <= Math.abs(p.z - q.z) * 0.021 + 0.01, `${q.z} 到 ${p.z} 高差 ${p.y - q.y}`) })
  assert.ok(Math.abs((high.at(-1)?.y ?? 0) - RAIL_M) < 0.01 && Math.max(...high.map(({ y }) => y)) > 5)
  // 底下没有路的小桥贴着地走
  assert.ok(planMainRail({ ...bare, tracks, roadsOn: () => [] }).runs.every(({ spots }) => spots.every(({ y }) => y === RAIL_M)))
})

test('国铁股道：平交道口的轨面落到和路面齐平，两边是缓坡', () => {
  const { runs } = planMainRail({ ...bare, tracks: [track(1, 0, -300, 0, { ends: [-1, 7] }), track(2, 0, 0, 300, { ends: [7, -1] })], roadsOn: ({ id }) => (id === 1 ? [{ x: 0, z: -10 }] : []) })
  const high = runs.flatMap(({ spots }) => spots).sort((a, b) => a.z - b.z)
  assert.ok(Math.min(...high.map(({ y }) => y)) < 0.12 && (high[0]?.y ?? 0) === RAIL_M && high.at(-1)?.y === RAIL_M)
  high.slice(1).forEach((p, i) => assert.ok(Math.abs(p.y - (high[i]?.y ?? 0)) <= Math.abs(p.z - (high[i]?.z ?? 0)) * 0.021 + 0.01))
})

test('国铁股道：没写接触网的不画导线，地铁桥底下不立门架', () => {
  const wired = (own: Partial<MainTrack>, coverM = Infinity) => mainRailAround(planMainRail({ ...bare, tracks: [track(1, 0, -300, 300, own)], coverAt: () => coverM }), { x: 0, z: 0 })
  assert.ok(wired({}).boxes.length > 10 && wired({}).quads.some(({ part }) => part === PART.wire))
  for (const power of ['none', 'unknown'] as const) assert.ok(wired({ power }).boxes.length === 0 && wired({ power }).quads.every(({ part }) => part !== PART.wire))
  const under = wired({}, 9.3)
  assert.equal(under.boxes.length, 0)
  assert.ok(under.quads.every(({ corners }) => corners.every(({ y }) => y < 9.3 - 2.4)))
})

test('国铁站台：只有一条线的按推定宽度画，不压到股道上', () => {
  const { stands } = planMainRail({ ...bare, tracks: [track(1, 0, -300, 300), track(2, 11, -300, 300)], platforms: [{ id: 1, shape: 'line', points: [{ x: 4, z: -100 }, { x: 4, z: 100 }] }] })
  const xs = stands.flatMap(({ ring }) => ring.map(({ x }) => x))
  assert.ok(Math.min(...xs) > 1.7 && Math.max(...xs) < 9.3 && Math.max(...xs) - Math.min(...xs) > 1.5, xs.join(' '))
})

test('国铁站台：头顶已有资料里的雨棚或站房，就不再搭示意的', () => {
  const roofs = (isRoofed: MainRailData['isRoofed']) => planMainRail({ ...YARD, isRoofed }).stands.flatMap(({ quads }) => quads).filter(({ part }) => part === PART.roof).flatMap(({ corners }) => corners.map(({ z }) => z))
  assert.ok(roofs(() => false).length > 0 && roofs(() => true).length === 0)
  const half = roofs(({ z }) => z > 0)
  assert.ok(half.length > 0 && Math.max(...half) < 14, `${Math.max(...half)}`)
})

test('国铁股道：没有数据就什么都不画', () => assert.deepEqual(mainRailAround(planMainRail({ ...bare, tracks: [] }), { x: 0, z: 0 }), { quads: [], boxes: [] }))
