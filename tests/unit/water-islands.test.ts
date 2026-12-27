import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { resetCity } from '../../src/line/city-facts.ts'
import { bareGround } from '../../src/line/city-network-load.ts'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import type { Area, MetroNetwork } from '../../src/line/shanghai-schema.ts'
import { createStreetTiles, type StreetIndex } from '../../src/line/street-tiles-load.ts'
import { realBody, type Body } from '../../src/world/building-body.ts'
import { clearOf } from '../../src/world/building-yield.ts'
import { sightGrounds } from '../../src/world/city-sights-data.ts'

// 江海里的岛是水面外圈里的洞：岛上照常有楼，真在水里的地方没有。

after(() => { resetCity(null) })

const EMPTY = bareGround({ version: '', attribution: '', license: '', licenseUrl: '', dataUrl: '', origin: { lat: 0, lon: 0 }, tracks: [], routes: [] } as unknown as MetroNetwork) // 只借它的空底子
/** 边长 2 × halfM 的方块，米换成厘米的差分 */
const square = (halfM: number): number[] => [-halfM * 100, -halfM * 100, halfM * 200, 0, 0, halfM * 200, -halfM * 200, 0, 0, -halfM * 200]
const water = (halfM: number, ...holes: number[]): Area => ({ name: null, way: 0, points: square(halfM), holes: holes.map(square) })

test('水里的岛是地，岛上的湖还是水；岸边让开的宽度两边都算', () => {
  const mask = createCityMask(EMPTY.city, { ...EMPTY.corridor, water: [water(1000, 500), water(100)] }, { tracks: [] }), at = (x: number, marginM = 0) => mask.coverAt(x, 0, marginM)
  assert.deepEqual([at(1100), at(800), at(300), at(50)], ['open', 'water', 'open', 'water'])
  assert.deepEqual([at(499), at(499, 2), at(490, 2), at(1001, 2), at(101, 2)], ['open', 'water', 'open', 'water', 'water'])
})

const block = ({ x, z }: { readonly x: number; readonly z: number }): Body => { const ring = [[-8, -8], [8, -8], [8, 8], [-8, 8]].map(([dx = 0, dz = 0]) => ({ x: x + dx, z: z + dz })); return realBody({ id: 1, ring, holes: [], heightM: 20, minHeightM: 0, use: 'office' } as unknown as Parameters<typeof realBody>[0]) ?? assert.fail() } // 只填长形状用得到的几样
/** drawn：离这一点 400 米内画出来的楼。没有登记水面的 e1489a82 里曼哈顿这里画 520 座；不认岛的时候四处是 0、0、90、227。纽约 520 座里少的一座是帝国大厦，它另外画 */
const PLACES = [
  { name: '曼哈顿', city: 'newyork', x: -5404, z: 501, all: 520, drawn: 519, wet: { x: -4324, z: 771 } },
  { name: '广州二沙岛', city: 'guangzhou', x: -15400, z: -12450, all: 81, drawn: 81, wet: { x: -15400, z: -12120 } },
  { name: '北海琼华岛', city: 'beijing', x: 15594, z: -13982, all: 144, drawn: 136, wet: { x: 15594, z: -13982 } },
  { name: '东京江户川边', city: 'tokyo', x: 14965, z: 3442, all: 245, drawn: 242, wet: { x: 15085, z: 3352 } },
] as const
for (const { name, city, x, z, all, drawn, wet } of PLACES) test(`${name}有楼，旁边水里没有`, async () => {
  const at = (path: string) => new URL(`../../data/${city}/${path}`, import.meta.url), read = <T>(path: string): T => JSON.parse(readFileSync(at(path), 'utf8')) as T
  resetCity({ id: city, files: { 'city-sights': read('city-sights.json'), 'sight-shapes': read('sight-shapes.json') } })
  const network = read<MetroNetwork>('network.json'), { city: bare, corridor } = bareGround(network), mask = createCityMask(bare, { ...corridor, water: sightGrounds() }, network), isClear = clearOf(mask)
  const tiles = createStreetTiles(read<StreetIndex>('streets/index.json'), { tile: async (key) => { const file = readFileSync(at(`streets/tiles/${key}.bin`)); return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) } }, { nextFrame: async () => {} })
  await tiles.want(x, z, 100)
  const homes = tiles.near(x, z, 100).flatMap(({ buildings }) => buildings).flatMap((own) => { const body = realBody(own); return body && Math.hypot(body.x - x, body.z - z) <= 400 ? [body] : [] })
  assert.deepEqual([homes.length, homes.filter(isClear).length], [all, drawn])
  assert.equal(mask.coverAt(wet.x, wet.z), 'water')
  assert.equal(isClear(block(wet)), false)
})
