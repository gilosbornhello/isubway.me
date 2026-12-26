import assert from 'node:assert/strict'
import test from 'node:test'
import type { OsmNode, OsmPack, OsmWay } from '../../tools/street-pbf.ts'
import { joinStrip } from '../../tools/street-seam.ts'

// 提取包收全了北纬 55 度以北；补的一条从 55 度往南，也带着一点北边的
const BOX = { south: 55, west: 37, north: 56, east: 38 }
type At = readonly [lat: number, lon: number]
function packOf(places: Readonly<Record<number, At>>, ways: readonly OsmWay[], nodes: readonly OsmNode[] = []): OsmPack {
  return { nodes, ways, relations: [], at: (id) => { const own = places[id]; return own ? { lat: own[0], lon: own[1] } : null } }
}
const geosOf = (pack: OsmPack, { refs }: OsmWay) => refs.map((ref) => pack.at(ref)?.lat)

test('接缝：包里已有的边不再收，剩下的接在包里同一个点上', () => {
  const main = packOf({ 71: [55.01, 37.5], 72: [54.99, 37.5] }, [{ id: 7, tags: { highway: 'primary' }, refs: [71, 72] }])
  const strip = packOf({ 1: [55.01, 37.5], 2: [54.99, 37.5], 3: [54.98, 37.5] }, [{ id: 1, tags: { highway: 'primary' }, refs: [1, 2, 3] }])
  const pack = joinStrip(main, strip, BOX), [, added] = pack.ways
  assert.equal(pack.ways.length, 2)
  assert.ok(added)
  assert.equal(added.refs[0], 72)
  assert.deepEqual(geosOf(pack, added), [54.99, 54.98])
})

test('接缝：股道和路坐标相同也不接到一起，两头都在里面的不收', () => {
  const main = packOf({ 71: [55.01, 37.5], 72: [54.99, 37.5] }, [{ id: 7, tags: { highway: 'primary' }, refs: [71, 72] }])
  const strip = packOf({ 2: [54.99, 37.5], 3: [54.98, 37.5], 4: [55.2, 37.6], 5: [55.3, 37.6] }, [{ id: 1, tags: { railway: 'subway' }, refs: [2, 3] }, { id: 2, tags: { highway: 'service' }, refs: [4, 5] }])
  const pack = joinStrip(main, strip, BOX)
  assert.equal(pack.ways.length, 2)
  assert.ok(pack.ways.every(({ refs }, i) => i === 0 || !refs.includes(72)))
})

test('接缝：有一角在里面的楼不收，外面的收；单独的点只收外面的、没有的', () => {
  const main = packOf({ 80: [54.97, 37.2] }, [], [{ id: 80, lat: 54.97, lon: 37.2, tags: { highway: 'bus_stop' } }])
  const strip = packOf({ 1: [55.001, 37.5], 2: [54.999, 37.5], 3: [54.999, 37.501], 4: [54.9, 37.5], 5: [54.9, 37.501], 6: [54.901, 37.501] },
    [{ id: 1, tags: { building: 'yes' }, refs: [1, 2, 3, 1] }, { id: 2, tags: { building: 'yes' }, refs: [4, 5, 6, 4] }],
    [{ id: 7, lat: 54.97, lon: 37.2, tags: { highway: 'bus_stop' } }, { id: 8, lat: 54.96, lon: 37.2, tags: { natural: 'tree' } }, { id: 9, lat: 55.5, lon: 37.2, tags: { natural: 'tree' } }])
  const pack = joinStrip(main, strip, BOX)
  assert.deepEqual(pack.ways.map((way) => geosOf(pack, way)[0]), [54.9])
  assert.deepEqual(pack.nodes.map(({ lat }) => lat), [54.97, 54.96])
})
