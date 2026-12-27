import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { looksFor } from '../../src/app/metro-stations.ts'
import { mostShownKmh } from '../../src/app/metro-limits-run.ts'
import { trainsOf } from '../../src/line/metro-cabs.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { fleetOf, rulesOf, servicesOf } from '../../src/line/metro-fleet.ts'
import { platformFormOf } from '../../src/line/metro-forms.ts'
import { powerOf, powerSourceOf } from '../../src/line/metro-power.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { doorLine } from '../../src/ui/metro-doors.ts'
import { trainName } from '../../src/ui/metro-fleet.ts'
import { deskOf } from '../../src/ui/metro-guide.ts'
import { bothSides } from '../../src/ui/metro-stations.ts'
import { powerNote, powerParts } from '../../src/ui/power-note.ts'
import { text } from '../../src/ui/text.zh.ts'
import { platformSides } from '../../src/world/exterior-path.ts'
import { supplyOf } from '../../src/world/power-supply.ts'
import { createMetroSim } from '../../src/core/metro.ts'

// 画面里推定、示意的东西，开车时和依据页上要照实说。

const { lines, routes } = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const drivable = routes.filter(({ line }) => lines.some(({ id }) => id === line))
const servicesFor = (route: string) => { const all = servicesOf(route).map(({ id }) => id); return all.length > 0 ? all : [undefined] }

test('开门侧未知的站，画面两边都有站台，开车那条就说两边都是示意；知道的不说', () => {
  const places = new Set<string>()
  for (const route of drivable) for (const service of servicesFor(route.id)) for (const { station } of route.stops) {
    const fact = doorOf(route.id, station, service), sides = platformSides({ looks: [looksFor(route, service).lookOf(station)] }, 0)
    for (const chooses of [false, true]) assert.equal(doorLine(fact, chooses).includes('两边站台都是示意'), fact.side === null, `${route.id} ${station}`)
    if (fact.side === null) { assert.deepEqual(sides, [-1, 1]); places.add(`${route.id} ${station}`) }
  }
  assert.equal(places.size, 7)
})

test('车站造型依据：开门侧未知的站都列出来，资料写岛式的 6 处另外说明', () => {
  const seen = new Map<string, boolean>()
  for (const { id, stops } of drivable) for (const service of servicesFor(id)) for (const { station, isIsland } of bothSides(id, stops.map((stop) => stop.station), service)) seen.set(`${id} ${station}`, isIsland)
  assert.equal(seen.size, 7)
  assert.equal([...seen.values()].filter(Boolean).length, 6)
  for (const [key, isIsland] of seen) assert.equal(isIsland, platformFormOf(key.split(' ')[1] ?? '').form === 'island', key)
  assert.match(text.metro.styles.bothSides('甲站', true), /甲站.*两边站台都是示意.*岛式/)
  assert.doesNotMatch(text.metro.styles.bothSides('甲站', false), /岛式/)
})

test('供电：画了接触网的说支柱和悬挂，有第三轨的才说第三轨，导向轨什么都不加', () => {
  for (const { id } of lines) {
    const own = powerParts(id), drawn = supplyOf(id)
    assert.equal(own?.name ?? null, drawn === 'catenary' ? '接触网' : drawn === 'third-rail' ? '第三轨' : null, id)
    assert.equal(own !== null && own.says.includes('断开'), powerOf(id)?.value === 'third-rail', id)
    if (own) assert.match(own.says, /示意/)
  }
  // 18 号线有定论了：不再说未知，说接触网，来源查得到。没有定论的说法见 power-doubt.test.ts
  assert.equal(powerNote('18'), null)
  assert.deepEqual([powerParts('18')?.name, powerSourceOf(powerOf('18')?.source ?? '').publisher], ['接触网', '人民日报'])
})

test('节数是推定的 14 条交路，车名里节数后面标推定；别的不标', () => {
  const guessed = drivable.filter(({ id }) => trainName(fleetOf(id)).includes('推定'))
  assert.equal(guessed.length, 14)
  for (const { id } of drivable) {
    const fleet = fleetOf(id), isGuess = fleet.facts.cars.level === 'inferred'
    assert.equal(trainName(fleet).startsWith(`${fleet.cars} 节${isGuess ? '（推定）' : ''}`), true, id)
    if (!isGuess) assert.equal(trainName(fleet), fleet.name)
  }
  assert.equal(trainName(fleetOf('4-inner')), '6 节（推定）A 型车')
})

test('换了一款车，节数、车长、门数和它们的等级都是这款车自己的，不照代表列车写', () => {
  const others = drivable.flatMap(({ id }) => trainsOf(id).slice(1))
  assert.deepEqual([...new Set(others.map(({ fleet }) => trainName(fleet)))].sort(), ['6 节 C 型车', '两列 3 节 A 型车连着开'].sort())
  for (const { fleet, facts } of others) {
    for (const key of ['cars', 'lengthM', 'doorsPerCar'] as const) {
      const own = facts?.[key]
      if (!own) continue
      assert.equal(fleet.facts[key].value, fleet[key], `${fleet.id} ${key}`)
      assert.equal(fleet.facts[key].level, own.level === 'inferred' || own.level === 'unknown' ? 'inferred' : 'public', `${fleet.id} ${key}`)
      assert.equal(fleet.facts[key].source, own.sources[0], `${fleet.id} ${key}`)
    }
  }
})

test('轻松开：驾驶台小窗的“最快”不高于限速牌；看守照旧不管', () => {
  const id = '4-inner', rules = rulesOf(fleetOf(id))
  const limits = [{ fromM: 0, toM: 5000, kmh: 50 }], stop = 779
  const start = createMetroSim([0, 1000], rules).snapshot(), now = { ...start, x: 1000 - stop, v: 10, door: { ...start.door, state: 'closed' as const }, stop: { ...start.stop, index: 1, distanceM: stop } }
  assert.equal(deskOf(now, 0, false, rules).next?.codeKmh, 80)
  assert.equal(deskOf(now, 0, false, rules, null, mostShownKmh(limits, now, 140, rules)).next?.codeKmh, 50)
})
test('依据的名字是英文时前面空一格，中文不空', () => {
  assert.equal(text.metro.doors.cited('OpenStreetMap contributors', false), '依据 OpenStreetMap contributors')
  assert.equal(text.metro.doors.cited('中文维基百科编者', true), '依据中文维基百科编者（二手）')
})
