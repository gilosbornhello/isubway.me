import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Box3, Mesh, SpotLight, type BufferGeometry } from 'three'
import { ROOM_A, createSolids, solidsOfRoom, type CabRoom, type Placement, type SolidKind } from '../../src/world/cab.ts'
import { CLEAR, createGrime, grimeAt } from '../../src/world/cab-parts-glass.ts'
import { createCabGlow } from '../../src/world/cab-parts-glow.ts'
import { addRoomParts, WING_Y } from '../../src/world/cab-parts-room.ts'
import { cabStyleOf } from '../../src/world/cab-styles.ts'
import { WIPER } from '../../src/world/weather-rain.ts'
import { ROOM_C, ROOM_OPEN, ROOM_VIEW } from '../../src/world/cab-rooms.ts'

// 驾驶室小件：不挡窗、不挤台面，玻璃当中是干净的，灯只跟天色走。

const ROOMS = [ROOM_A, ROOM_C, ROOM_OPEN, ROOM_VIEW]
type Solids = ReturnType<typeof createSolids>
/** 每个零件各自的包围盒，已经放到位 */
function boxesOf(room: CabRoom, hasFoldedSeat = false): Box3[] {
  const real = createSolids(), boxes: Box3[] = []
  const add = (kind: SolidKind, hex: number, geometry: BufferGeometry, at?: Placement): void => {
    const own = createSolids()
    own.add(kind, hex, geometry, at)
    const plain = Object.fromEntries((['plastic', 'metal', 'rubber', 'dark'] as const).map((key) => [key, new Mesh().material])) as Parameters<Solids['build']>[0]
    for (const { geometry: placed } of own.build(plain)) { placed.computeBoundingBox(); if (placed.boundingBox) boxes.push(placed.boundingBox.clone()) }
  }
  addRoomParts({ ...real, add }, room, { hasFoldedSeat })
  return boxes
}

test('台翼上的东西不高过窗台那条视线，也不碰中间的台面', () => {
  for (const room of [ROOM_A, ROOM_C]) {
    const onWing = boxesOf(room).filter(({ min, max }) => min.z > room.frontM + 0.02 && min.y > WING_Y - 0.03 && max.y < 0 && max.z < -0.62)
    assert.ok(onWing.length > 100, `${onWing.length}`)
    const sill = WING_Y / (room.frontM + 0.01)
    for (const { min, max } of onWing) {
      // 从眼睛看过去，最高的一点仍在台翼远端的边以下
      assert.ok(max.y / min.z >= sill - 0.012 && max.y / max.z >= sill - 0.012, `${room.id} 挡住窗了 ${JSON.stringify({ min, max })}`)
      assert.ok(min.x > 0.66 || max.x < -0.66, `${room.id} 挤到台面 ${JSON.stringify({ min, max })}`)
      assert.ok(min.x > room.leftM && max.x < room.rightM, `${room.id} 出了墙`)
    }
  }
})

test('前窗正前方没有任何小件；都是数，没有坏点', () => {
  for (const room of ROOMS) for (const { min, max } of boxesOf(room)) {
    assert.ok([min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite))
    const isRim = max.x - min.x > 2 // 窗框里的压条绕着窗一圈
    const isAhead = max.z < -0.2 && min.y / -max.z < 0.5 && max.y / -min.z > -0.2 && min.x / -max.z < 0.6 && max.x / -max.z > -0.6
    assert.ok(isRim || !isAhead || min.y > room.windshield.top - 0.01 || max.y < room.windshield.bottom + 0.02, `${room.id} ${JSON.stringify({ min, max })}`)
  }
})

test('四壁仍是四个网格，不多一次绘制；连台面一共不到 6 万个三角形', () => {
  const material = new Mesh().material as never, of = { plastic: material, metal: material, rubber: material, dark: material }
  for (const room of ROOMS) {
    const meshes = solidsOfRoom(room).build(of), triangles = meshes.reduce((sum, { geometry }) => sum + (geometry.attributes.position?.count ?? 0) / 3, 0)
    assert.equal(meshes.length, 4)
    assert.ok(triangles < 27_000, `${room.id} ${triangles}`)
  }
})

test('平时没有司机的车座椅折在柜体里，有司机的另有一张；观景车头两样都没有', () => {
  assert.deepEqual([['screen', false], ['lid', false], ['lid', true], ['open', false], ['view', false]].map(([kind, narrow]) => cabStyleOf(kind as 'lid', narrow as boolean)?.hasFoldedSeat ?? false), [false, true, true, true, false])
  assert.notEqual(boxesOf(ROOM_A).length, boxesOf(ROOM_A, true).length)
  assert.equal(boxesOf(ROOM_VIEW).length, boxesOf(ROOM_VIEW, true).length)
})

test('玻璃：正前方一点灰都不加，边上才有，角上最多', () => {
  const [w, h] = [2.645, 1.165]
  for (let u = 0.5 - CLEAR.u + 0.001; u < 0.5 + CLEAR.u; u += 0.02) for (let v = 0.5 - CLEAR.v + 0.001; v < 0.5 + CLEAR.v; v += 0.02) assert.equal(grimeAt(u, v, w, h), 0)
  const mean = (u: number, v: number): number => { let sum = 0; for (let i = 0; i < 100; i++) sum += grimeAt(u + (i % 10) * 0.002, v + Math.floor(i / 10) * 0.002, w, h); return sum / 100 }
  assert.ok(mean(0.002, 0.002) > mean(0.002, 0.5) && mean(0.002, 0.5) > 0.2 && mean(0.12, 0.5) < 0.12)
  for (const room of ROOMS) { const grime = createGrime(room); grime.mesh.geometry.computeBoundingBox(); assert.ok((grime.mesh.geometry.boundingBox?.min.z ?? 0) >= room.frontM - 0.02); grime.dispose() }
})

test('雨刮停下时整根在前窗下沿以下，刮起来不碰窗框上面的帘子和两边立柱', () => {
  for (const { id, windshield: { left, right, bottom, top } } of ROOMS) {
    const longM = Math.min(WIPER.longestM, (top - bottom) * WIPER.ofHeight), heightAt = (rad: number) => longM * Math.cos(rad) - WIPER.belowM
    assert.ok(heightAt(WIPER.parkRad) < 0 && Math.cos(WIPER.parkRad) < 0, `${id} 停下还露在玻璃上`)
    assert.ok(heightAt(0) < top - bottom - 0.066, `${id} 刮到帘子`)
    assert.ok(longM < (right - left) / 2, `${id} 刮到立柱`)
  }
})

test('背光和阅读灯只跟天色走：白天只剩表罩的反光，越黑越亮；没有台翼的车头没有阅读灯', () => {
  const well = { x: 0, y: 0, widthM: 0.1, heightM: 0.05 }
  for (const room of ROOMS) {
    const glow = createCabGlow(room, [well], well), lamp = glow.room.find((item) => item instanceof SpotLight)
    assert.equal(lamp !== undefined, !room.build)
    const levels = [0, 0.5, 1].map((dark) => { glow.set(dark); return [glow.desk.geometry.getAttribute('color').getX(0), lamp?.intensity ?? 0] as const })
    assert.ok(levels[0]?.[0] === 0 && (levels[1]?.[0] ?? 0) > 0 && (levels[2]?.[0] ?? 0) > (levels[1]?.[0] ?? 0))
    if (lamp) assert.ok(levels[0]?.[1] === 0 && (levels[1]?.[1] ?? 0) > 0 && (levels[2]?.[1] ?? 0) > (levels[1]?.[1] ?? 0))
    glow.dispose()
  }
})
