import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import type { DoorSide } from '../../src/line/metro-doors.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { MetroNetwork, ShanghaiCity, ShanghaiCorridor, Structure } from '../../src/line/shanghai-schema.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import type { RealBuilding } from '../../src/line/street-tiles.ts'
import { checkIndex, createStreetTiles } from '../../src/line/street-tiles-load.ts'
import { realBody, type Body } from '../../src/world/building-body.ts'
import { clearOf, takenBy, tracksOf } from '../../src/world/building-yield.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'

// 楼离轨道多近才不画：各城一样，只让开轨道、桥边和站台真占的地方。

const done = <T>(work: Generator<void, T>): T => { for (;;) { const step = work.next(); if (step.done) return step.value } }
afterEach(() => { resetCity() })

/** 一条直线，向东；tracks 是每一股离正北多少米。坐标存成厘米，头一个是起点，后面是差 */
function network(tracks: readonly number[], structure: Structure, lengthM = 3000, stopM = 1500): MetroNetwork {
  return {
    tracks: tracks.map((northM) => ({ structure, points: [0, northM * 100, ...Array.from({ length: lengthM / 100 }, () => [10_000, 0]).flat()] })),
    routes: tracks.map((_, i) => ({ id: `r${i}`, opposite: `r${i}`, line: '1', tracks: [i], stops: [{ station: '1/a', m: stopM }], loop: null })),
  } as unknown as MetroNetwork // 只给让楼用得到的几样
}
const bare = { coverAt: () => 'open' as const }
/** 东西向 widthM、南北向 deepM 的一座楼，南墙在轨道北边 gapM */
const house = (x: number, gapM: number, widthM = 12, deepM = 12): Body => ({ x, z: -gapM - deepM / 2, walls: [], outer: [[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([i = 0, j = 0]) => ({ x: x + i * widthM / 2, z: -gapM - j * deepM })) } as unknown as Body)
const isShown = (own: MetroNetwork, side: DoorSide | null = null, isIsland = false) => clearOf(bare, done(tracksOf(own, createTrackHeights(own), () => ({ side, isIsland }))))
const abroad = (): void => { resetCity({ id: 'newyork', files: { 'metro-fleets': { routes: { r0: 't' }, fleets: { t: { lengthM: { value: 100 } } } } } }) }

test('区间里离中线 5 米以内不画，6 米就画', () => {
  abroad()
  const shown = isShown(network([0], 'elevated'))
  assert.equal(shown(house(600, 4)), false)
  assert.equal(shown(house(600, 6)), true)
})
test('三股并排：从最外侧那股量', () => {
  abroad()
  const shown = isShown(network([0, 4, 8], 'elevated'))
  assert.equal(shown(house(600, 12)), false)
  assert.equal(shown(house(600, 14)), true)
})
test('站台一段让到站台外沿再加 1 米，楼梯和地面站楼更宽', () => {
  abroad()
  const high = isShown(network([0], 'elevated')), low = isShown(network([0], 'surface'))
  // 100 米的车：站台从停车点往后 104 米、往前 10 米，正中在往后 47 米，站厅的楼梯在正中两头 17 到 39 米
  assert.equal(high(house(1410, 8)), false)
  assert.equal(high(house(1480, 10)), false)
  assert.equal(high(house(1480, 12)), true)
  assert.equal(low(house(1420, 19)), false)
  assert.equal(low(house(1420, 22)), true)
  assert.equal(low(house(1600, 9)), true)
})
test('岛式只让开门那一侧，背后照区间，高架站还有站厅的楼梯；侧式背后是对面那座站台', () => {
  abroad()
  // 向东走，北边是左手
  const north = isShown(network([0], 'surface'), 'left', true), south = isShown(network([0], 'surface'), 'right', true), hung = isShown(network([0], 'elevated'), 'right', true), across = isShown(network([0], 'surface'), 'right')
  assert.deepEqual([north, south, hung, across].map((shown) => shown(house(1480, 7))), [false, true, false, false])
  assert.deepEqual([south, across].map((shown) => shown(house(1480, 10))), [true, false])
})
test('轨道从外框里穿过、或者到头停在屋里的，外框再大也不画', () => {
  abroad()
  const shown = isShown(network([0], 'surface', 3000, 300))
  assert.equal(shown(house(1500, -100, 400, 200)), false)
  assert.equal(shown(house(3000, -100, 400, 200)), false)
  const ending = isShown(network([0], 'surface', 200, 150)), hall = house(100, -300, 900, 600)
  assert.ok(hall.outer.every(({ x, z }) => Math.hypot(Math.max(0, x - 260, -x - 260), z) > 100))
  assert.equal(ending(hall), false)
})
test('埋在地下的轨道上面照画', () => {
  abroad()
  assert.equal(isShown(network([0], 'underground'))(house(1450, 0)), true)
})

test('外框让开了、阳台却伸进桥边的，也不画', async () => {
  resetCity({ id: 'newyork', files: { 'metro-fleets': { routes: {}, fleets: {} } } })
  // 十层的板楼，外框离中线 5.4 米，阳台伸出来就过了 5 米
  const shown = isShown(network([0], 'elevated')), ring = [[600, -5.4], [652, -5.4], [652, -18], [600, -18]].map(([x = 0, z = 0]) => ({ x, z }))
  const bodies = Array.from({ length: 24 }, (_, i) => realBody({ id: i + 1, ring, holes: [], heightM: 30, minHeightM: 0, use: 'slab' } as unknown as RealBuilding) ?? assert.fail()) // 只填长形状用得到的几样
  assert.ok(bodies.every((body) => shown({ ...body, walls: [] })))
  assert.ok(bodies.some((body) => !shown(body)))
})
/** 一栋楼的轮廓写成一串字，从哪一点数起都一样 */
const placeOf = ({ ring }: Pick<RealBuilding, 'ring'>): string => ring.map(({ x, z }) => `${x.toFixed(1)},${z.toFixed(1)}`).sort().join(' ')
test('上海也按真占的地方让：不画的名单锁住，比照遮罩整格让的少', async () => {
  const at = (name: string) => new URL(`../../data/shanghai/${name}`, import.meta.url), read = <T>(name: string): T => JSON.parse(readFileSync(at(`${name}.json`), 'utf8')) as T
  const net = read<MetroNetwork>('network'), city = read<ShanghaiCity>('city'), corridor = read<ShanghaiCorridor>('corridor'), heights = createTrackHeights(net, read('track-rise')), keys = new Map<string, { x: number; z: number }>()
  const rulesOf = (own: MetroNetwork) => { const mask = createCityMask(city, corridor, own); return { mask, isClear: clearOf(mask, done(tracksOf(own, heights))), wasClear: clearOf(mask), hidden: new Set<string>(), before: new Set<string>() } }
  // 圆顺后的线，和地图上的原线。两份名单的差别只来自弯道圆顺
  const laid = rulesOf(net), raw = rulesOf({ ...net, hash: undefined } as unknown as MetroNetwork) // 不给 hash 就取原线，见 round-tracks.ts
  const tiles = createStreetTiles(checkIndex(read('streets/index')), { tile: async (key) => { const own = readFileSync(at(`streets/tiles/${key}.bin`)); return own.buffer.slice(own.byteOffset, own.byteOffset + own.byteLength) } }, { nextFrame: async () => {} })
  for (const { points } of net.tracks) for (const p of pathPoints(points)) keys.set(`${Math.floor(p.x / 1000)},${Math.floor(p.z / 1000)}`, p)
  for (const p of keys.values()) {
    await tiles.want(p.x, p.z, 10)
    for (const { buildings } of tiles.near(p.x, p.z, 10)) for (const own of buildings) for (const { mask, isClear, wasClear, hidden, before } of [laid, raw]) if (own.ring.some(({ x, z }) => mask.coverAt(x, z, 20) === 'track')) { const body = realBody(own); if (body && !isClear(body)) hidden.add(placeOf(own)); if (body && !wasClear(body)) before.add(placeOf(own)) }
  }
  const lockOf = (hidden: ReadonlySet<string>): string => `${hidden.size} ${createHash('sha256').update([...hidden].sort().join('|')).digest('hex').slice(0, 16)}`, { hidden, before } = laid
  // 照轮廓锁，不照楼号：楼号是 1 km 格里的顺序号，格里添一栋，后面的全要改号。轮廓取到分米，跨格的楼只记一次
  // 2026-12-27 两批改动合在一起，多的少的都逐栋核过。线路、楼的轮廓换版本时名单会变：先用原来的规则在新资料上算一遍，一样了再改这里
  // 原线 248 → 252：停车点往前挪少 1 栋、多 4 栋（徐泾北城两栋商铺一换一）；车场里没写用途的楼从住宅改当厂房，多梅陇车场旁一栋（34192359610），外框没动，离露天正线 5.7 米，墙上的东西伸进 5 米以内
  assert.equal(lockOf(raw.hidden), '252 9139515a36a353ed')
  // 圆顺后 248 → 263，原来的一栋没少：停车点 4 栋，站台拉直 10 栋，梅陇车场旁同一栋
  assert.equal(lockOf(hidden), '263 8a6201b95dd37baf')
  assert.ok(hidden.size < before.size / 2, `${before.size} → ${hidden.size}`)
})

test('对向挨得太近、画的时候往外让的，楼跟着多让；对向在资料里算地下的也让', () => {
  abroad()
  const pair = (structure: Structure, gapM: number): MetroNetwork => { const own = network([0, gapM], 'surface'); return { ...own, tracks: own.tracks.map((track, i) => (i ? { ...track, structure } : track)), routes: own.routes.map((route, i) => ({ ...route, opposite: `r${1 - i}` })) } as MetroNetwork }
  // 隔 2 m 的一对，对向画在 3.4 m 外：离它 5.5 m 的不画，离开 6.6 m 的画
  assert.ok(!isShown(pair('surface', 2))(house(300, 2 + 5.5)))
  assert.ok(isShown(pair('surface', 2))(house(300, 2 + 6.6)))
  assert.ok(isShown(pair('surface', 4))(house(300, 4 + 5.5)))
  assert.ok(!isShown(pair('underground', 4))(house(300, 4 + 4)))
})
test('路堑里的露天站不画站楼：两侧到挡墙外沿（离中线 6.2 米）为止的真楼都留；同一座站在地面上照旧让出站楼', () => {
  abroad()
  const own = network([0], 'surface'), at = (railM: number) => clearOf(bare, done(tracksOf(own, { ...createTrackHeights(own), along: () => () => railM }, () => ({ side: 'left', isIsland: false }))))
  for (const x of [1410, 1450, 1490]) {
    assert.ok(at(-4.9)(house(x, 6.4)), `${x} m`)
    assert.ok(!at(-4.9)(house(x, 5.9)), `${x} m`)
    assert.ok(!at(0.8)(house(x, 6.4)), `${x} m`)
  }
})
test('站里没有车走的那几股，楼也让开', () => {
  abroad()
  const own = { ...network([0], 'surface'), stationTracks: [{ structure: 'surface', usedBy: [], points: [20_000, 1200, 20_000, 0] }] } as unknown as MetroNetwork
  assert.ok(!isShown(own)(house(300, 12 + 4)))
  assert.ok(isShown(own)(house(300, 12 + 6)))
})
test('目录写着画全了的，格子没读到也让；读不到改口说没画全，示意的才回来', () => {
  let isFull = true
  const isTaken = takenBy({ near: () => [], want: async () => {}, covers: () => isFull, isBare: () => false, dispose: () => {} }, []), body = house(0, 0)
  assert.ok(isTaken(body))
  isFull = false
  assert.ok(!isTaken(body))
})
