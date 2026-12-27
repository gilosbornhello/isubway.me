import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCityMask, isInside, isNearSegment, ringOf } from '../../src/line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor } from '../../src/line/shanghai-schema.ts'
import { packLine } from '../../src/line/shanghai-geo.ts'

// 点很多的公园和湖按横行分格来问，答案要和整圈走一遍一样。

/** 一圈锯齿，绕着 at，1500 个点 */
const jagged = (atX: number, atY: number, meanM: number): number[] => packLine(Array.from({ length: 1501 }, (_, i): [number, number] => {
  const turn = i % 1500 / 1500 * 2 * Math.PI, reachM = meanM * (1 + 0.3 * Math.sin(turn * 7) + 0.08 * Math.sin(turn * 131))
  return [Math.round((atX + reachM * Math.cos(turn)) * 100), Math.round((atY + reachM * Math.sin(turn)) * 100)]
}))

test('一千五百个点的公园、公园里的湖：随机两万处，和整圈逐边算的相同', () => {
  const outline = jagged(0, 0, 1800), hole = jagged(200, -100, 500), pond = jagged(3500, 900, 700)
  // 只有公园和水，别的都空着
  const city = { coast: [], rivers: [], expressways: [], landmarks: [], parks: [{ points: outline, holes: [hole] }] } as unknown as ShanghaiCity
  const corridor = { roads: [], parks: [], water: [{ points: pond }], buildingBounds: { westM: 9e6, eastM: 9e6, northM: 9e6, southM: 9e6 } } as unknown as ShanghaiCorridor
  const mask = createCityMask(city, corridor, { tracks: [] }), park = ringOf(outline), inner = ringOf(hole), lake = ringOf(pond), seen = new Map<string, number>()
  const isNear = ({ points }: typeof park, x: number, z: number, marginM: number): boolean => points.some((b, i) => { const a = points[i - 1]; return a !== undefined && isNearSegment(x, z, a.x, a.z, b.x, b.z, marginM) })
  let seed = 7
  const chance = (): number => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let i = 0; i < 20_000; i++) {
    const x = chance() * 8000 - 3000, z = chance() * 6000 - 3000, marginM = [0, 3, 14, 60][i % 4] ?? 0
    const isIn = (ring: typeof park): boolean => isInside(ring, x, z) || marginM > 0 && isNear(ring, x, z, marginM)
    const told = mask.coverAt(x, z, marginM), wanted = isIn(lake) ? 'water' : isIn(park) && !isInside(inner, x, z) ? 'park' : 'open'
    assert.equal(told, wanted, `${x} ${z} ${marginM}`)
    seen.set(told, (seen.get(told) ?? 0) + 1)
  }
  for (const own of ['water', 'park', 'open']) assert.ok((seen.get(own) ?? 0) > 300, own)
})
