import assert from 'node:assert/strict'
import test from 'node:test'
import { metroRoom } from '../../src/world/main-rail-metro.ts'
import { metroBeside } from '../../src/world/main-rail-near.ts'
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

test('国铁路堤：旁边贴着地有地铁就立挡墙，坡脚不伸进地铁的道床；另一边照旧放坡', () => {
  const tracks = [track(1, 0, -300, -100, { ends: [-1, 7] }), track(2, 0, -100, 100, { bridge: true, layer: 1, ends: [7, 8] })], metro = [{ x: 14, y: 0.6, z: -320 }, { x: 5, y: 0.6, z: -80 }]
  const banks = (besideAt?: MainRailData['besideAt']) => mainRailAround(planMainRail({ ...bare, tracks, ...(besideAt && { besideAt }) }), { x: 0, z: -200 }).quads.filter(({ part }) => part === PART.bank || part === PART.wall)
  const spill = (list: ReturnType<typeof banks>) => list.flatMap(({ corners }) => corners).filter(({ x, y, z }) => y < 0.1 && x > 14 - 9 * (z + 320) / 240 - 3).length
  assert.ok(spill(banks()) > 0, '不让的话坡脚本来会伸过去')
  assert.equal(spill(banks(metroBeside([metro]))), 0)
  const west = (list: ReturnType<typeof banks>) => Math.min(...list.flatMap(({ corners }) => corners.map(({ x }) => x)))
  assert.equal(west(banks(metroBeside([metro]))), west(banks()))
  // 高架桥从上面过，不用让
  assert.equal(spill(banks(metroBeside([metro.map((p) => ({ ...p, y: 9 }))]))), spill(banks()))
})

const spotsBy = (data: MainRailData) => planMainRail(data).runs.flatMap(({ track: { id, bridge }, spots }) => spots.map((p) => ({ ...p, id, bridge }))).sort((a, b) => a.z - b.z)
test('国铁接着地铁走的是同一股道：接头处高低一样，再高的桥也从那里按坡度起', () => {
  // 地铁高架 11 米，从南边来到 z = 0 为止；国铁长桥写着第三层，自己算是 18 米
  const metro = metroRoom([[{ x: 0, y: 11, z: 400 }, { x: 0, y: 11, z: 0 }]]), tracks = [track(1, 0, -900, 0, { bridge: true, layer: 3, ends: [7, -1] }), track(2, 0, -1800, -900, { bridge: true, layer: 3, ends: [-1, 7] })]
  const high = spotsBy({ ...bare, tracks, metro })
  assert.ok(Math.abs((high.at(-1)?.y ?? 0) - 11) < 0.02, `${high.at(-1)?.y}`)
  high.slice(1).forEach((p, i) => { const q = high[i]; if (q) assert.ok(Math.abs(p.y - q.y) <= Math.abs(p.z - q.z) * 0.021 + 0.02, `${q.z} 到 ${p.z}`) })
  assert.equal(high[0]?.y, 18)
  assert.equal(spotsBy({ ...bare, tracks }).at(-1)?.y, 18, '不看地铁的话本来差 7 米')
  // 朝向不接着的不算
  assert.equal(spotsBy({ ...bare, tracks, metro: metroRoom([[{ x: 400, y: 11, z: 0 }, { x: 0, y: 11, z: 0 }]]) }).at(-1)?.y, 18)
})
test('国铁接着地铁走：平面上差的十几厘米往里匀开，接头处轨不错开，远处照资料', () => {
  const metro = metroRoom([[{ x: 0.3, y: 11, z: 400 }, { x: 0.3, y: 11, z: 0 }]]), spots = spotsBy({ ...bare, tracks: [track(1, 0, -900, 0, { bridge: true, layer: 3 })], metro }), end = spots.at(-1)
  assert.ok(end && Math.abs(end.x - 0.3) < 1e-6 && Math.abs(end.z) < 1e-6, JSON.stringify(end))
  assert.ok(spots.filter(({ z }) => z < -61).every(({ x }) => Math.abs(x) < 1e-9) && spots.some(({ x }) => x > 0.05 && x < 0.25))
})
test('国铁和贴着地的地铁相交：桥抬到车碰不着，地铁在路堑里的架小桥，都在地面的从底下过', () => {
  const across = (y: number) => metroRoom([[{ x: -300, y, z: 0 }, { x: 300, y, z: 0 }]]), at = (own: Partial<MainTrack>, y: number) => spotsBy({ ...bare, tracks: [track(1, 0, -600, 600, own)], metro: across(y) }), near = (list: ReturnType<typeof at>, m: number) => list.filter(({ z }) => Math.abs(z) < m)
  // 地图上写着是桥，底下没有路也要抬
  assert.ok(Math.min(...spotsBy({ ...bare, tracks: [track(1, 0, -40, 40, { bridge: true, layer: 1 })], metro: across(0.3) }).map(({ y }) => y)) >= 6)
  const over = near(at({}, -2), 6)
  assert.ok(over.length > 1 && over.some(({ bridge }) => bridge) && over.every(({ y }) => y - 1.7 > -2 + 3.8), JSON.stringify(over))
  assert.equal(near(at({}, 0.3), 3.4).length, 0)
  assert.ok(near(at({}, 0.3), 30).length > 0 && near(at({}, 8), 10).length > 0, '高架从上面过的照旧')
})
test('国铁站台、雨棚和支柱给旁边的地铁让出车身', () => {
  const metro = [{ x: 12.4, y: 0.8, z: -300 }, { x: 8.2, y: 0.8, z: 300 }], xAt = (z: number) => 12.4 - 4.2 * (z + 300) / 600
  const parts = (own?: Partial<MainRailData>) => mainRailAround(planMainRail({ ...bare, tracks: [track(1, 0, -300, 300), track(2, 16, -300, 300)], platforms: [{ id: 1, shape: 'area', points: [{ x: 2, z: -150 }, { x: 10, z: -150 }, { x: 10, z: 150 }, { x: 2, z: 150 }] }], ...own }), { x: 5, z: 0 })
  const bitten = ({ quads, boxes }: ReturnType<typeof parts>) => [...quads.filter(({ part }) => part === PART.tile || part === PART.edge).flatMap(({ corners }) => corners), ...boxes.filter(({ y, high }) => y < 4 && high > 4)].filter(({ x, z }) => Math.abs(x - xAt(z)) < 1.55).length
  assert.ok(bitten(parts()) > 0, '不让的话本来会伸过来')
  assert.equal(bitten(parts({ metro: metroRoom([metro]) })), 0)
})
test('国铁引道半坡上碰到路，不硬落到路面：桥头没有台阶，够高的从路上跨过去', () => {
  const tracks = [track(1, 0, -900, 0, { ends: [-1, 7] }), track(2, 0, 0, 400, { bridge: true, layer: 1, ends: [7, -1] })], at = (z: number) => spotsBy({ ...bare, tracks, roadsOn: ({ id }) => (id === 1 ? [{ x: 0, z }] : []) })
  for (const z of [-20, -300, -700]) at(z).forEach((p, i, all) => { const q = all[i - 1]; if (q) assert.ok(Math.abs(p.y - q.y) <= Math.abs(p.z - q.z) * 0.021 + 0.05, `路在 ${z}：${q.z} 到 ${p.z} 差 ${(p.y - q.y).toFixed(2)}`) })
  assert.ok(at(-20).some(({ id, bridge }) => id === 1 && bridge) && at(-300).every(({ id, bridge }) => id !== 1 || !bridge))
  assert.ok(Math.min(...at(-700).map(({ y }) => y)) < 0.15, '落到地面以后的才是平交道口')
})

test('地铁场线：挨着正线并排的一段照正线的轨面，离开以后按千分之三十五以内往下走；国铁的不跟', () => {
  // 正线在 x=0，轨面 9 米；场线并排 200 米，再斜着拐出去，落到地面
  const metro = metroRoom([[{ x: 0, y: 9, z: 400 }, { x: 0, y: 9, z: -400 }]]), points = [{ x: 4, z: 200 }, { x: 4, z: 0 }, { x: 300, z: -600 }]
  const lead = (owner?: string): MainTrack => ({ ...track(1, 0, 0, 0, { bridge: true, ...(owner && { owner }) }), points }), own = spotsBy({ ...bare, tracks: [lead('metro')], metro })
  assert.ok(own.filter(({ x }) => x === 4).every(({ y }) => Math.abs(y - 9) < 1e-6), own.map(({ y }) => y.toFixed(1)).join())
  own.slice(1).forEach((b, i) => { const a = own[i] ?? b; assert.ok(Math.abs(b.y - a.y) <= 0.0351 * Math.abs(b.m - a.m), `${a.m} 到 ${b.m} 米`) })
  assert.ok(spotsBy({ ...bare, tracks: [lead()], metro }).some(({ x, y }) => x === 4 && Math.abs(y - 9) > 0.5))
})

test('地铁场线：库门是贴地的黑洞', () => {
  const { boxes } = mainRailAround(planMainRail({ ...bare, tracks: [track(2, 0, -100, 100)], points: [{ id: 1, kind: 'door', at: { x: 0, z: 100 } }] }), { x: 0, z: 0 }), door = boxes.find(({ ink }) => ink === 'dark')
  assert.deepEqual([door?.x, door?.y, door?.z], [0, 0, 100])
})

test('车场里停着的列车：只停在地铁自己的场线上，不擦旁边的股道，不堵路口，不上坡，不挨着正线', () => {
  const yard = (gapM: number, own: Partial<MainTrack> = {}) => Array.from({ length: 12 }, (_, i) => track(i, i * gapM, -200, 200, { owner: 'metro', power: 'none', ...own })), parked = (data: Partial<MainRailData>) => planMainRail({ ...bare, tracks: yard(5), ...data }).parked
  const own = parked({}), xs = own.flatMap(({ quads }) => quads.flatMap(({ corners }) => corners.map(({ x }) => x)))
  assert.equal(own.length, 6)
  // 每个角都落在某一股的中线两侧 1.5 m
  assert.ok(xs.every((x) => Math.abs(Math.abs(x - Math.round(x / 5) * 5) - 1.5) < 0.01))
  assert.ok(own.every(({ quads }) => quads.length === 30 && quads.every(({ corners }) => corners.every(({ y, z }) => y > RAIL_M && y < RAIL_M + 4 && Math.abs(z) < 190))))
  assert.equal(parked({ tracks: yard(5).map(({ owner: _, ...rest }) => rest) }).length, 0)
  assert.equal(parked({ tracks: yard(3) }).length, 0)
  assert.equal(parked({ tracks: yard(5, { bridge: true }) }).length, 0)
  assert.equal(parked({ roadsOn: ({ points: [a] }) => [-60, 60].map((z) => ({ x: a?.x ?? 0, z })) }).length, 0)
  assert.ok(parked({ metro: metroRoom([[{ x: 3, y: RAIL_M, z: 400 }, { x: 3, y: RAIL_M, z: -400 }]]) }).every(({ at }) => Math.abs(at.x - 3) > 3.6))
  const { quads } = mainRailAround(planMainRail({ ...bare, tracks: yard(5) }), { x: 30, z: 0 })
  assert.equal(quads.filter(({ part }) => part === PART.car).length, 180)
})

test('国铁渡线并进地面上的地铁：挨着的一截和地铁同高，旁边那股从那里才起坡，道床和挡墙不伸进车体', () => {
  // 地铁在 x=0，轨面 0.8 米。旁边一股在 x=5，往北上长桥；渡线从它斜着并到地铁上，中间一处分岔离地铁 2.3 米
  const metro = metroRoom([[{ x: 0, y: 0.8, z: 400 }, { x: 0, y: 0.8, z: -400 }]]), tracks: MainTrack[] = [
    { ...track(1, 5, 0, 0, { ends: [10, 11] }), points: [{ x: 5, z: 45 }, { x: 5, z: -45 }] }, track(2, 5, -45, -145, { ends: [11, 12] }), track(3, 5, -145, -500, { bridge: true, layer: 1, ends: [12, -1] }),
    { ...track(4, 0, 0, 0, { ends: [11, 13] }), points: [{ x: 5, z: -45 }, { x: 2.3, z: 0 }] }, { ...track(5, 0, 0, 0, { ends: [13, -1] }), points: [{ x: 2.3, z: 0 }, { x: 0, z: 45 }] }]
  const most = (own: Partial<MainRailData>) => Math.max(...mainRailAround(planMainRail({ ...bare, roadsOn: () => [], tracks, ...own }), { x: 0, z: 0 }).quads.filter(({ part }) => part !== PART.wire).flatMap(({ corners }) => corners).filter(({ x }) => x < 1.65).map(({ y }) => y))
  assert.ok(most({}) > 0.8 + 0.3, '不看地铁的话本来伸得进来')
  assert.ok(most({ metro }) <= 0.8 + 0.01, `${most({ metro })}`)
})

test('上海的场线桥：护栏、挑檐、往里收的梁身分得开，侧面不是一整片板；远处面数不多', () => {
  const metro = metroRoom([[{ x: 500, y: 11, z: -100, isEased: true }, { x: 500, y: 11, z: 100, isEased: true }]]), plan = planMainRail({ ...bare, metro, tracks: [track(1, 0, -100, 100, { bridge: true, layer: 1 })] }), railY = plan.runs[0]?.spots[0]?.y ?? 0
  assert.ok(railY > 5)
  const sides = (z: number) => mainRailAround(plan, { x: 0, z }).quads.filter(({ part }) => part === PART.girder), near = sides(0)
  const spanOf = ({ corners }: (typeof near)[number], of: (p: (typeof corners)[number]) => number): readonly [number, number] => { const all = corners.map(of); return [Math.min(...all), Math.max(...all)] }
  // 最外面竖着的那一片只有护栏和桥面板那么高，梁底收到桥面半宽的一半
  const plumb = near.filter((own) => { const [from, to] = spanOf(own, ({ x }) => Math.abs(x)); return to - from < 0.01 })
  assert.ok(plumb.length > 0 && plumb.every((own) => { const [low, top] = spanOf(own, ({ y }) => y - railY); return top - low < 1 }))
  const lowest = Math.min(...near.flatMap(({ corners }) => corners.map(({ y }) => y))), feet = near.flatMap(({ corners }) => corners.filter(({ y }) => y < lowest + 0.01)), widest = Math.max(...near.flatMap(({ corners }) => corners.map(({ x }) => Math.abs(x))))
  assert.ok(railY - lowest < 2 && feet.every(({ x }) => Math.abs(x) < widest * 0.55))
  assert.ok(!mainRailAround(planMainRail({ ...bare, tracks: [track(1, 0, -100, 100, { bridge: true, layer: 1 })] }), { x: 0, z: 0 }).quads.some(({ part }) => part === PART.girder), '没有高低资料的城照原来的画')
  assert.ok(sides(600).length > 0 && sides(600).length * 3 === near.length)
})
