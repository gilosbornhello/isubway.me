import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createCityMask } from '../../src/line/shanghai-mask.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createBlocks, type Block, type Cell } from '../../src/world/city-blocks.ts'
import { createAreas, quartersAt } from '../../src/world/city-districts-areas.ts'
import { sightGrounds } from '../../src/world/city-sights-data.ts'

// 片区的样子：里弄矮而密，老公房六层一排排，高层小区和商务区高，工业区是厂房，郊外是田和村子。来回看都是同一片。

const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
const city: ShanghaiCity = read('city'), corridor: ShanghaiCorridor = read('corridor'), network: ShanghaiNetwork = read('network'), routes = createShanghaiRoutes(network)
const names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
const stops = network.routes.flatMap((r) => { const route = routes.route(r.id); return r.stops.map(({ m, station }) => { const { x, z } = route.poseAt(m); return { x, z, name: names.get(station) ?? '' } }) })
const mask = createCityMask(city, { ...corridor, water: [...corridor.water, ...sightGrounds()] }, network), areas = createAreas(quartersAt(stops))
const make = () => createBlocks({ mask, stops, areas })
const blocks = make(), at = (name: string) => stops.find((s) => s.name === name) ?? assert.fail(name)
const around = (name: string, radiusM = 700): Cell[] => { const { x, z } = at(name); return blocks.nearCells(x, z, radiusM) }
const homes = (cells: readonly Cell[]): Block[] => cells.flatMap((c) => c.blocks).filter(({ kind }) => kind !== 'crown' && kind !== 'podium')
const mean = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / list.length
const shareOf = (list: readonly Block[], kind: Block['kind']) => list.filter((b) => b.kind === kind).length / list.length

test('六种片区各有各的样子', () => {
  assert.ok(shareOf(homes(around('提篮桥', 600)), 'lane') > 0.6)
  const estate = homes(around('鞍山新村')), high = homes(around('春申路'))
  assert.ok(shareOf(estate, 'slab') > 0.8 && estate.filter(({ kind }) => kind === 'slab').every(({ heightM }) => heightM < 26))
  assert.ok(shareOf(high, 'tower') > 0.6 && mean(high.map(({ heightM }) => heightM)) > 1.6 * mean(estate.map(({ heightM }) => heightM)))
  assert.ok(shareOf(homes(around('五角场')), 'office') > 0.4)
  assert.ok(shareOf(homes(around('外高桥保税区北', 1200)), 'shed') > 0.7)
  const field = around('书院', 2200)
  assert.ok(field.length > 3 && homes(field).length > 0 && homes(field).every(({ kind, heightM }) => kind === 'house' && heightM < 10))
})

test('郊外稀，市区密', () => {
  const perKm2 = (name: string, radiusM: number) => around(name, radiusM).reduce((sum, { parcel }) => sum + (parcel && parcel.use !== 'village' ? 1 : 0), 0) / (Math.PI * (radiusM / 1000) ** 2)
  assert.ok(perKm2('鞍山新村', 800) > 6 * perKm2('书院', 2200))
})

test('同一片从哪边看都一样，重新搭一遍也一样', () => {
  const { x, z } = at('曹杨路'), again = make(), other = new Map(again.nearCells(x + 500, z - 300, 900).map((c) => [c.key, c]))
  const shared = blocks.nearCells(x, z, 900).filter(({ key }) => other.has(key))
  assert.ok(shared.length > 8)
  for (const cell of shared) assert.deepEqual(other.get(cell.key), cell)
})

test('给了片区以后，楼照样不压江、路、轨道和新地标', () => {
  for (const name of ['虹口足球场', '龙华', '陆家嘴', '南浦大桥', '东方体育中心']) for (const { blocks: own } of around(name, 1500)) for (const { x, z, eastWestM, northSouthM } of own) {
    assert.equal(mask.coverAt(x, z, Math.min(eastWestM, northSouthM) / 2), 'open', `${name} ${x} ${z}`)
  }
})

test('外滩一带是矮房子，不跟着对岸的摩天楼长高', () => {
  const own = createBlocks({ mask, stops, areas, cores: [{ x: 5066, z: -3937 }] }), bund = own.nearCells(4050, -3600, 350).flatMap((c) => c.blocks)
  assert.ok(bund.length > 0 && bund.every(({ heightM, baseM }) => heightM + baseM < 26), `${Math.max(...bund.map(({ heightM }) => heightM))}`)
})
