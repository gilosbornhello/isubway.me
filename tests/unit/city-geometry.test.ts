import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { BufferGeometry } from 'three'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { areaGeometry, deckGeometry, rampedDecks, ribbonGeometry, seaPixels } from '../../src/world/city-geometry.ts'
import { buildLandmarks } from '../../src/world/city-landmarks.ts'

// 城市的几何：带子、桥面、面和地标。都在 Node 里算，不需要显卡。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network')
const WHITE = [1, 1, 1] as const
const values = (g: BufferGeometry, name: string) => Array.from(g.getAttribute(name).array)
const points = (g: BufferGeometry) => { const p = values(g, 'position'); return Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3] ?? 0, p[i * 3 + 1] ?? 0, p[i * 3 + 2] ?? 0] as const) }
/** 水平投影面积；朝上为正 */
function areaOf(g: BufferGeometry): number {
  const at = points(g), index = Array.from(g.getIndex()?.array ?? [])
  let sum = 0
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at[index[i + k] ?? 0] ?? assert.fail())
    if (a && b && c) sum += ((b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2])) / 2
  }
  return sum
}

test('带子：每点左右各一个顶点，横向单位向量与走向垂直，急弯不会甩出尖角', () => {
  const g = ribbonGeometry([{ points: [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 101, z: 0 }], halfM: 5, color: WHITE }])
  assert.equal(points(g).length, 8)
  const across = values(g, 'across')
  assert.deepEqual([across[0], Math.abs(across[1] ?? 0)], [0, 1])
  for (let i = 0; i < across.length; i += 2) assert.ok(Math.hypot(across[i] ?? 0, across[i + 1] ?? 0) <= 2.01)
  assert.equal(g.getIndex()?.count, 18)
  assert.ok(values(g, 'halfM').every((h) => h === 5))
})

test('面：公园面积与轮廓相同，挖掉内环，全部朝上', () => {
  const ringArea = (packed: readonly number[]) => Math.abs(pathPoints(packed).reduce((s, p, i, all) => { const q = all[(i + 1) % all.length] ?? p; return s + p.x * q.z - q.x * p.z }, 0) / 2)
  for (const park of city.parks) {
    const g = areaGeometry([{ outer: pathPoints(park.points), holes: (park.holes ?? []).map(pathPoints), color: WHITE }])
    const want = ringArea(park.points) - (park.holes ?? []).reduce((s, h) => s + ringArea(h), 0)
    assert.ok(Math.abs(areaOf(g) / want - 1) < 1e-3, `${park.name} ${areaOf(g)} ${want}`)
  }
})

test('桥面：有厚度，左右等宽；高架路两头没有接续时落到地面，有接续时不塌', () => {
  const g = deckGeometry([{ points: [{ x: 0, y: 9, z: 0 }, { x: 50, y: 9, z: 0 }], halfM: 6, depthM: 1.5, color: WHITE }])
  const ys = points(g).map((p) => p[1]), zs = points(g).map((p) => p[2])
  assert.deepEqual([Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)], [7.5, 9, -6, 6])
  const line = (from: number, to: number) => [{ x: from, z: 0 }, { x: to, z: 0 }]
  const [first, second] = rampedDecks([line(0, 1000), line(1000, 2000)], 9)
  assert.ok(first && second)
  assert.ok((first[0]?.y ?? 9) < 1 && first.at(-1)?.y === 9 && second[0]?.y === 9 && (second.at(-1)?.y ?? 9) < 1)
  for (const deck of [first, second]) deck.forEach((p, i) => { const q = deck[i - 1]; if (q) assert.ok(Math.abs(p.y - q.y) / Math.hypot(p.x - q.x, p.z - q.z) < 0.09) })
})

test('海面贴图：东边是水，市区是岸，与遮罩逐点一致', () => {
  const mask = createCityMask(city, corridor, network), area = { westM: -60_000, eastM: 90_000, northM: -60_000, southM: 60_000 }
  const { width, height, data } = seaPixels(mask, area, 256)
  const at = (x: number, z: number) => data[Math.floor((z - area.northM) / (area.southM - area.northM) * height) * width + Math.floor((x - area.westM) / (area.eastM - area.westM) * width)] ?? 0
  assert.ok(at(0, 0) === 0 && at(80_000, 0) === 255)
  let wrong = 0
  for (let x = -50_000; x < 80_000; x += 3_000) for (let z = -35_000; z < 35_000; z += 3_000) if (at(x, z) > 127 !== mask.isSea(x, z)) wrong++
  assert.ok(wrong < 25, `${wrong}`)
})

test('地标：资料里有位置的都建，落在各自位置上，高度照公开值，没有的写明是示意', () => {
  const { geometry, places } = buildLandmarks(city.landmarks)
  const known = city.landmarks.filter((l) => l.at)
  assert.deepEqual(places.map((p) => p.id).sort(), known.map((l) => l.id).sort())
  assert.ok(places.some((p) => p.id === 'oriental-pearl') && places.some((p) => p.id === 'xujiahui-cathedral'))
  const all = points(geometry)
  for (const { id, x, z, topM, isHeightKnown } of places) {
    const landmark = known.find((l) => l.id === id) ?? assert.fail(), [xCm, yCm] = landmark.at ?? assert.fail()
    assert.deepEqual([x, z], [xCm / 100, -yCm / 100])
    assert.equal(isHeightKnown, landmark.heightM.value !== null)
    // 三座高楼挨着，量高度时只看楼身附近；体育场中间是空的，要看得宽些
    const own = all.filter((p) => Math.hypot(p[0] - x, p[2] - z) < (isHeightKnown ? 60 : 260)), top = Math.max(...own.map((p) => p[1]))
    if (landmark.heightM.value !== null) assert.ok(Math.abs(top - landmark.heightM.value) < 0.5 && topM === landmark.heightM.value, `${id} ${top}`)
    assert.ok(own.length > 0 && top > 5)
  }
  assert.ok(all.every((p) => p[1] >= -0.01), '地标插进了地里')
  assert.ok((geometry.getIndex()?.count ?? 0) / 3 < 14_000)
})
