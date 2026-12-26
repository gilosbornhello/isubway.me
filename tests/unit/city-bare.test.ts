import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { after, test } from 'node:test'
import { Mesh } from 'three'
import { SHENZHEN } from '../../src/line/cities/shenzhen.ts'
import { openEntry } from '../../src/line/city-entry.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { bareGround, dataCredit, loadNetwork } from '../../src/line/city-network-load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { streetProblems } from '../../src/line/street-scenes-check.ts'
import { createCity } from '../../src/world/city.ts'
import { scenesText } from '../../tools/city-scenes.ts'

// 没有江河、地标、公园资料的城：平地加示意街区照样搭得起来，不出现上海的东西。
const read = async (url: string): Promise<unknown> => JSON.parse(await readFile(new URL(url), 'utf8'))
resetCity()
// 地标的两份不交进去，就是一座没有地标资料的城
const { 'city-sights': _sights, 'sight-shapes': _shapes, ...files } = SHENZHEN.files
await openEntry({ ...SHENZHEN, files }, read)
const network = await loadNetwork(read)
after(() => resetCity())

test('线网照清单核对过才给；署名和下载入口是这座城的', async () => {
  assert.equal(network.lines.length, 17)
  const { attribution, files, version } = dataCredit()
  assert.deepEqual([attribution, version, files.map(({ name }) => name)], ['© OpenStreetMap contributors', network.version, ['network']])
  await assert.rejects(loadNetwork(async (url) => ({ ...await read(url) as object, version: '9' })), /shenzhen 的 network\.json 与程序不是同一版本/)
})

test('街景：每两站恰好登记一次，说法和线网对得上，和重推的一字不差', async () => {
  const text = await readFile(new URL('../../data/shenzhen/street-scenes.json', import.meta.url), 'utf8')
  assert.deepEqual(streetProblems(JSON.parse(text), { network, city: bareGround(network).city, routes: createShanghaiRoutes(network) }), [])
  assert.ok(scenesText('shenzhen', SHENZHEN) === text)
})

test('平地搭得完：没有地标、江河和过江桥，每个坐标都是数，车站周围有示意的楼', () => {
  const city = createCity({ network, ...bareGround(network), streets: null, decks: [] })
  while (!city.build(1000)) { /* 搭到完 */ }
  assert.deepEqual(city.places, [])
  assert.equal(city.bridge.size.lengthM, 0)
  assert.equal(city.bridge.carries({ x: 0, z: 0 }), false)
  const focus = { x: 5800, y: 0, z: 6300 }
  city.update({ focus, eye: { x: 5600, y: 260, z: 6500 }, distanceM: 400, pxPerRad: 1200 })
  const homes = city.buildings.count(focus, 1000)
  assert.ok(homes.bodies > 100, JSON.stringify(homes))
  city.group.traverse((own) => {
    if (!(own instanceof Mesh)) return
    const { position } = own.geometry.attributes as { position?: { array: ArrayLike<number> } }
    if (position) assert.ok(Array.from(position.array).every(Number.isFinite), `${own.name} 有不是数的坐标`)
    assert.ok(Number.isFinite(own.geometry.boundingSphere?.radius ?? 0), '范围不是数')
  })
  city.dispose()
})
