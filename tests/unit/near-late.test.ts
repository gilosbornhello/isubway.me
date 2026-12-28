import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { Mesh, type BufferGeometry } from 'three'
import { withAdded } from '../../src/line/added-lines.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import type { ShanghaiCity, ShanghaiCorridor } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { createCity } from '../../src/world/city.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath } from '../../src/world/exterior-path.ts'
import { readRise } from '../../tools/city-rise.ts'
import { open, routes } from './airport.shared.ts'

// 跳站以后街道资料一格一格慢慢到。到一格，下一幅画面就该有那一格的国铁站台和雨棚，不能过一会儿才冒出来。

after(() => { resetCity(null) })
const at = (path: string) => new URL(`../../data/shanghai/${path}`, import.meta.url), read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
const rest = (): Promise<void> => new Promise((go) => { setImmediate(go) })
const rise = readRise('shanghai'), heights = createTrackHeights(open, rise && withAdded(rise))
/** 站台正中的平面位置 */
function placeOf(station: string): { readonly x: number; readonly z: number } {
  const info = open.routes.find(({ stops }) => stops.some((stop) => stop.station === station)) ?? assert.fail(station), route = routes.route(info.id), { x, z } = createRoutePath(route, heights.along(info.id)).frame.at(route.info.stops.find((stop) => stop.station === station)?.m ?? assert.fail())
  return { x, z }
}

/** 收着的格子一格一格放 */
const held: (() => void)[] = []
let isHeld = false
const streets = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => {
  if (isHeld) await new Promise<void>((go) => { held.push(go) })
  const file = readFileSync(at(`streets/tiles/${key}.bin`))
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
} }, { nextFrame: async () => {} })
const city = createCity({ network: open, city: read<ShanghaiCity>('city.json'), corridor: read<ShanghaiCorridor>('corridor.json'), streets, ...(rise && { rise: withAdded(rise) }) })
while (!city.build(1000)) await rest()
const see = (focus: { readonly x: number; readonly z: number }) => { city.update({ focus: { ...focus, y: 0 }, eye: { x: focus.x, y: 60, z: focus.z + 80 }, distanceM: 100, pxPerRad: 900 }) }
/** 国铁那一张网格，只有它的顶点既记股道又记部件 */
const railGeometry = (): BufferGeometry => {
  const found: BufferGeometry[] = []
  city.group.traverse((own) => { if (own instanceof Mesh && own.geometry.getAttribute('track') && own.geometry.getAttribute('part')) found.push(own.geometry) })
  assert.ok(found.length <= 1, '认不出哪一张是国铁')
  return found[0] ?? NONE
}
const NONE = new Mesh().geometry
const pointsNow = (): Float32Array => Float32Array.from(railGeometry().getAttribute('position')?.array ?? [])

for (const [name, station] of [['虹桥2号航站楼', open.stations.find(({ name: own }) => own.zh === '虹桥2号航站楼')?.id ?? ''], ['莘庄', '1/xinzhuang']] as const) test(`跳到${name}，街道资料一格一格到：到一格，下一幅就有那一格的国铁站台和雨棚`, async () => {
  // 先在别处停稳，附近都读齐
  const from = placeOf('1/shanghai-circus-world')
  isHeld = false
  for (const go of held.splice(0)) go()
  for (let i = 0; i < 40; i++) { see(from); await rest() }
  await streets.want(from.x, from.z, 1400)
  for (let i = 0; i < 40; i++) { see(from); await rest() }
  const to = placeOf(station), count = (): number => streets.near(to.x, to.z, 1400).length, sizes: number[] = []
  isHeld = true
  see(to)
  await rest()
  while (held.length > 0) {
    const before = count()
    held.shift()?.()
    for (let i = 0; i < 2000 && count() === before; i++) await rest()
    assert.equal(count(), before + 1, '放了一格却没到')
    see(to)
    const next = pointsNow()
    for (let i = 0; i < 60; i++) see(to)
    const later = pointsNow()
    assert.equal(next.length, later.length, `到第 ${before + 1} 格，下一幅只有 ${next.length / 12} 片，过一会儿才有 ${later.length / 12} 片`)
    assert.deepEqual(next, later)
    sizes.push(later.length / 12)
  }
  assert.ok(sizes.length >= 4 && new Set(sizes).size > 2 && (sizes.at(-1) ?? 0) > 3000, `没有慢慢到，量了也白量：${sizes.join(' ')}`)
})
