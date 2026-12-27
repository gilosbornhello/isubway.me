import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Color, MeshBasicMaterial, Vector3 } from 'three'
import { shapeOfTrain, trainOf } from '../../src/line/metro-cabs.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createOtherTrains } from '../../src/world/exterior-others.ts'
import { createExteriorWay } from '../../src/world/exterior-way.ts'
import { CONTACT, contactHeightAt } from '../../src/world/power-draw.ts'
import { createBores, TOUCH_M } from '../../src/world/rail-bore.ts'
import { TUNNEL_LAMPS } from '../../src/world/ride-light.ts'
import { TROUGH } from '../../src/world/exterior-path.ts'
import { cities, isCut, look, pathsOf } from './rail-bore.shared.ts'

/** 一条假想的线：第 0 格进洞，cutCells 格以后又出来 */
const boresOf = (cutCells: number, offM: number | ((cell: number) => number | null), rooms: (cell: number) => boolean = () => false) =>
  createBores({ isCut: (cell) => cell >= 0 && cell < cutCells, isRoom: rooms, offOf: (cell) => (typeof offM === 'number' ? offM : offM(cell)) })
const spelled = (bores: ReturnType<typeof boresOf>, to: number): string => { const out: string[] = []; for (let cell = -1; cell < to; cell++) { const own = bores.boreOf(cell); if (out.at(-1)?.split(' ')[0] === own) out[out.length - 1] = `${own} ${Number(out.at(-1)?.split(' ')[1]) + 1}`; else out.push(`${own} 1`) } return out.join('，') }

test('洞口往里：先是 72 m 方箱，两股拉开成两根圆管，再往里只剩自己这根', () => {
  const near = boresOf(400, -4)
  assert.equal(spelled(near, 60), 'open 1，box 12，mouth 8，alone 40')
  assert.equal(near.spreadAt(0), 0)
  for (const m of [72, 100, 119]) assert.ok(4 + near.spreadAt(m) > TOUCH_M, `${m}`)
  assert.equal(near.spreadAt(200), 0)
  // 慢慢拉开，不折
  for (let m = 0; m < 200; m += 2) assert.ok(Math.abs(near.spreadAt(m + 2) - near.spreadAt(m)) < 0.2)
  // 另一头的洞口一样
  for (const m of [10, 60, 130]) assert.ok(Math.abs(near.spreadAt(2400 - m) - near.spreadAt(m)) < 1e-9)
})
test('本来就离得够远的照旧两根圆管；短洞从头到尾一个箱子；进站、断开、换边的箱子到那里为止，不硬拉', () => {
  assert.equal(spelled(boresOf(400, 8), 60), 'open 1，pair 60')
  assert.equal(spelled(boresOf(15, -4), 17), 'open 1，box 15，open 2')
  const byRoom = boresOf(400, -4, (cell) => cell >= 7)
  assert.equal(spelled(byRoom, 9), 'open 1，box 7，room 2')
  assert.equal(byRoom.spreadAt(40), 0)
  assert.equal(spelled(boresOf(400, (cell) => (cell < 5 ? 3 : null)), 12), 'open 1，box 5，alone 7')
  assert.equal(boresOf(400, (cell) => 5 - cell).spreadAt(60), 0)
})
test('站在露天、站台头伸进洞口一两格的，洞从那后头算起，照样先走方箱；整座站都在洞里的不算洞口', () => {
  // 伦敦艾奇韦尔路就是这样：不认这个洞口，两根相隔 3.9 米的圆管就一直插到站边上
  const edge = boresOf(400, -3.9, (cell) => cell < 2)
  assert.equal(spelled(edge, 60), 'open 1，room 2，box 12，mouth 8，alone 38')
  assert.equal(edge.spreadAt(12), 0)
  assert.equal(spelled(boresOf(400, -3.9, (cell) => cell < 9), 60), 'open 1，room 9，alone 51')
})
test('刚拉开就到站的，一直拉开到站台头那条线上，不在最后一圈管片上缩回来', () => {
  const bores = boresOf(400, -4, (cell) => cell >= 20)
  assert.equal(spelled(bores, 22), 'open 1，box 12，mouth 8，room 2')
  assert.ok(4 + bores.spreadAt(120) > TOUCH_M)
  assert.equal(bores.spreadAt(121), 0)
})
test('全部城市里，和引道分界用的是同一处：有对向的地下格子不会说成露天', () => {
  for (const city of ['tianjin', 'newyork']) for (const { path, lengthM } of pathsOf(city)) for (let m = 3; m < lengthM; m += 60) { const bore = path.mate?.boreAt(m) ?? 'open'; assert.equal(bore !== 'open', isCut(path, m) || path.groundY - path.frame.at(m).y >= TROUGH.deepM, `${city} ${m} ${bore}`) }
  assert.equal(cities.length, 50)
})
test('关掉规则，照老办法两根圆管各画各的，上海、天津、纽约、东京都要不过', () => {
  for (const city of ['shanghai', 'tianjin', 'newyork', 'tokyo']) {
    const { spots, wrong } = look(city, 20_000, (path) => (path.mate ? { ...path, mate: { ...path.mate, boreAt: () => 'pair' } } : path))
    assert.ok(wrong.length > spots / 10, `${city} ${wrong.length} / ${spots}`)
  }
})
test('方箱里的灯和接触线都在顶以下、墙里面', () => {
  assert.ok(TUNNEL_LAMPS.heightM + 0.07 < 4.6 && CONTACT.underM < 4.6)
  for (const { path } of pathsOf('tianjin').slice(0, 4)) for (let m = 0; m < 3000; m += 30) if (path.mate?.boreAt(m) === 'box') assert.ok(contactHeightAt(path, m) < 4.6, `${m} ${contactHeightAt(path, m)}`)
})
test('从方箱望进对向那根管子：只画一截，尽头是黑的，不透出天', () => {
  const { path } = pathsOf('tianjin').find(({ id }) => id === '6-nansunzhuang-to-lushuidao') ?? assert.fail(), { mate } = path, dark = new Color(0x14181a)
  if (!mate) assert.fail()
  let m = 0
  while (mate.boreAt(m) !== 'box') m += 6
  while (mate.boreAt(m) === 'box') m += 6
  const way = createExteriorWay(path, new MeshBasicMaterial()), atM = m - 40, origin = path.frame.at(atM)
  way.update({ fromM: atM - 20, toM: atM + 300 }, origin, 6.2, false, { atM, isCab: true })
  const { geometry } = way.mesh, at = geometry.getAttribute('position'), colour = geometry.getAttribute('color'), wide: number[] = []
  for (let i = 0; i < geometry.drawRange.count / 6 * 4; i++) {
    if (Math.abs(colour.getX(i) - dark.r) + Math.abs(colour.getY(i) - dark.g) + Math.abs(colour.getZ(i) - dark.b) > 0.002) continue
    const endM = m + 48, own = path.frame.at(endM), dx = at.getX(i) + origin.x - own.x, dz = at.getZ(i) + origin.z - own.z
    // 就在画到头的那个断面上、对向自己的中线两边
    if (Math.abs(dx * Math.sin(own.heading) - dz * Math.cos(own.heading)) < 1) wide.push(dx * Math.cos(own.heading) + dz * Math.sin(own.heading) - (mate.offsetAt(endM) ?? assert.fail()))
  }
  assert.ok(Math.min(...wide) < -2.4 && Math.max(...wide) > 2.4, wide.map((x) => x.toFixed(1)).join())
  way.dispose()
})
test('对向的车从方箱开进自己的洞：一节也不露在我这根管子旁边，箱子里那截照样看得见', () => {
  const id = '9-shanghai-songjiang-railway-station-to-caolu', shape = shapeOfTrain(trainOf(id, null), '9'), { path } = pathsOf('tianjin').find((own) => own.id === '6-nansunzhuang-to-lushuidao') ?? assert.fail(), { mate } = path
  if (!mate) assert.fail()
  const others = createOtherTrains(path, new MeshBasicMaterial(), createCityUniforms())
  let first = 0
  while (mate.boreAt(first * 6 + 3) !== 'box') first++
  const mouthM = first * 6, frontM = mouthM - 40, origin = path.frame.at(frontM)
  let inBox = 0, cutShort = 0
  for (let at = mouthM - 60; at < mouthM + 420; at += 7) {
    others.update({ trains: [{ fleet: '示意', shape, way: 'opposite', frontM: mate.thereOf(at) ?? assert.fail(), speedMs: 10, door: 0, doorSide: null, shown: 1 }], frontM, origin, toM: frontM + 420, glare: 0, isDark: true })
    for (const { cars } of others.shown()) for (const { matrix, lengthM } of cars) {
      if (lengthM < 18) cutShort++
      for (const by of [-0.5, 0, 0.5]) {
        const spot = new Vector3(0, 0, by * lengthM).applyMatrix4(matrix)
        let bestM = 0, best = Infinity
        for (let m = mouthM - 200; m < mouthM + 500; m += 2) { const own = path.frame.at(m), awayM = Math.hypot(spot.x + origin.x - own.x, spot.z + origin.z - own.z); if (awayM < best) { best = awayM; bestM = m } }
        assert.notEqual(mate.boreAt(bestM - 3), 'alone', `车头在 ${at} 时，有一节在 ${bestM}`)
        if (mate.boreAt(bestM) === 'box') inBox++
      }
    }
  }
  assert.ok(inBox > 100 && cutShort > 5, `${inBox} ${cutShort}`)
  others.dispose()
})
