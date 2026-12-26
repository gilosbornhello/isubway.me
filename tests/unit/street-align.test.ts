import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { test } from 'node:test'
import { cityProjection, createProjection, packLine, type CityOrigin } from '../../src/line/shanghai-geo.ts'
import type { OsmPack, Tags } from '../../tools/street-pbf.ts'
import { alignmentOf, isAligned, offRuns } from '../../tools/street-align.ts'
import { laidLines, openTracksOf } from '../../tools/street-open.ts'

const DATA = new URL('../../data/', import.meta.url)
const originOf = (path: string): CityOrigin => (JSON.parse(readFileSync(new URL(path, DATA), 'utf8')) as { origin: CityOrigin }).origin
const TOKYO: CityOrigin = { lat: 35.7, lon: 139.72, metresPerDegree: { lat: 110953.5, lon: 90503.9 } }

test('换算：写了一度多少米就照它，早先四座城照上海那套，别的没写就报错', () => {
  const { toLocal, toGeo } = cityProjection(TOKYO), far = { lat: 35.8, lon: 139.95 }, at = toLocal(far)
  assert.ok(Math.abs(at.x - 0.23 * 90503.9) < 1e-6 && Math.abs(at.y - 0.1 * 110953.5) < 1e-6)
  assert.ok(Math.abs(toGeo(at).lon - far.lon) < 1e-12)
  const beijing = { lat: 39.8, lon: 116.2 }
  assert.deepEqual(cityProjection(beijing).toLocal({ lat: 39.9, lon: 116.3 }), createProjection(beijing).toLocal({ lat: 39.9, lon: 116.3 }))
  assert.throws(() => cityProjection({ lat: 35.7, lon: 139.72 }), /没有写一度多少米/)
})

test('换算：每座城的线网、街道、地标用同一个原点，都换算得了', () => {
  const cities = readdirSync(DATA).filter((city) => existsSync(new URL(`${city}/network.json`, DATA)))
  assert.ok(cities.length >= 5)
  for (const city of cities) {
    const own = originOf(`${city}/network.json`)
    cityProjection(own)
    for (const file of ['streets/index.json', 'streets/rails.json', 'city-sights.json']) if (existsSync(new URL(`${city}/${file}`, DATA))) {
      const other = originOf(`${city}/${file}`)
      if (other) assert.deepEqual(other, own, `${city}/${file}`) // 上海的地标没有写原点
    }
  }
})

test('对位：换算不同的两份，最远的地方先看得出来', () => {
  const line = Array.from({ length: 200 }, (_, i) => ({ lat: 35.7 + (i % 100) * 0.0008, lon: 139.72 + (i < 100 ? 0 : 0.23) })), flat = (toLocal: ReturnType<typeof createProjection>['toLocal']) => [line.map((p) => { const { x, y } = toLocal(p); return { x, z: -y } })]
  const right = flat(cityProjection(TOKYO).toLocal), wrong = flat(createProjection(TOKYO).toLocal)
  assert.ok(isAligned(alignmentOf(right, right)))
  assert.equal(alignmentOf(right, right).mostM, 0)
  assert.equal(isAligned(alignmentOf(right, wrong)), false)
  assert.equal(isAligned(alignmentOf(right, [])), false, '一条轨道都没有不算对上')
})

test('没写地下还是地上的轨道：照同一处的地图轨道分开，附近没有的跟着前面', () => {
  const nodes = [[0, 0], [100_000, 0], [200_000, 0]] as const, tags = (own: Tags) => ({ railway: 'subway', ...own })
  const pack: OsmPack = { nodes: [], relations: [], ways: [{ id: 1, refs: [0, 1], tags: tags({ tunnel: 'yes' }) }, { id: 2, refs: [1, 2], tags: tags({ bridge: 'yes' }) }], at: (id) => { const own = nodes[id]; return own ? { lat: own[1], lon: own[0] } : null } }
  const tracks = [{ points: packLine([[0, 500], [200_000, 500]]), structure: 'unknown' as const }, { points: packLine([[0, 0], [5, 5]]), structure: 'underground' as const }]
  const opened = openTracksOf({ tracks }, pack, ({ lat, lon }) => [lon, lat]), lines = laidLines({ tracks }, opened).filter(({ isOpen }) => isOpen)
  assert.equal(lines.length, 1)
  assert.deepEqual([lines[0]?.points[0]?.x, lines[0]?.points.at(-1)?.x], [1000, 2000])
  assert.equal(laidLines({ tracks }, null).filter(({ isOpen }) => isOpen).length, 1, '没给就照原来当露天')
})

test('错开的露天股道：横着偏的和多画一截的分得开，重复列的只算一次', () => {
  const street = [[{ x: 0, z: 0 }, { x: 1000, z: 0 }]], aside = [{ x: 100, z: 7 }, { x: 300, z: 7 }, { x: 301, z: 0 }], longer = [{ x: 900, z: 0 }, { x: 1020, z: 0 }]
  const [beside, end, ...rest] = offRuns([aside, aside, longer], street)
  assert.equal(rest.length, 0)
  assert.deepEqual([beside?.isEnd, Math.round(beside?.mostM ?? 0)], [false, 7])
  assert.ok(Math.abs((beside?.lengthM ?? 0) - 200) <= 10)
  assert.deepEqual([end?.isEnd, (end?.mostM ?? 0) <= 20], [true, true])
  assert.deepEqual(offRuns(street, street), [])
})
