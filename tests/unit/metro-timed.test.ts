import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { createJournalStore } from '../../src/app/journal-store.ts'
import type { DutySave, TripSetup } from '../../src/app/journal.ts'
import { planDuty } from '../../src/core/metro-duty.ts'
import { plannedRunS } from '../../src/core/metro-score.ts'
import { resetCity, type CityFile } from '../../src/line/city-facts.ts'
import { keepsHere } from '../../src/line/metro-cabs.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { dwellsOf, easesHere } from '../../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { limitsOf, tripLimits } from '../../src/line/metro-limits.ts'
import { planTraffic } from '../../src/line/metro-traffic.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { drivable, routes } from './metro-limits.shared.ts'
import { rideTimed } from './metro-timed.shared.ts'

// 参考时分的新算法和进站的门槛只对上海。别的城市、旧存档、旧录像都照旧。

afterEach(() => resetCity())
const FILES = ['metro-cabs', 'metro-doors', 'metro-fleets', 'metro-forms', 'metro-limits', 'metro-power', 'metro-stations', 'metro-traffic'] as const satisfies readonly CityFile[]
const sum = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12)

test('短区间才少留余量：理想驾驶 90 秒以上的和原来一样，越长的计划时分越长', () => {
  for (let ideal = 90; ideal < 1000; ideal += 0.5) assert.equal(plannedRunS(ideal, true), plannedRunS(ideal))
  for (let ideal = 20; ideal < 90; ideal += 0.5) assert.ok(plannedRunS(ideal, true) <= plannedRunS(ideal) && plannedRunS(ideal, true) >= ideal && plannedRunS(ideal + 0.5, true) >= plannedRunS(ideal, true), `${ideal}`)
})

test('上海：对向车、前车的时刻和自己的时刻表是同一种算法，新旧各自对得上', () => {
  for (const { id, loop } of drivable.filter((own) => !own.loop)) for (const eased of [false, true]) {
    const route = routes.route(id), plan = { ...planTrip(route), eased }, fleet = fleetOf(id)
    const own = planDuty({ ...plan, limits: tripLimits(limitsOf(id), plan, Boolean(loop)), lengthM: fleet.lengthM }, rulesOf(fleet), 0, 0, dwellsOf(routes, plan.stations))
    assert.deepEqual(planTraffic({ routes, route, plan, clockS: 36_000, departS: 36_030, seed: 7, eased }).ahead.run.arriveS.slice(1), own.stops.slice(1).map(({ arriveS }) => arriveS), id)
  }
})

test('同样的输入开两遍，走到最后逐位相同', () => {
  for (const weather of ['clear', 'rain'] as const) assert.equal(rideTimed(routes, '10-hongqiao-railway-station-to-jilong-road', { weather }).run.hash(), rideTimed(routes, '10-hongqiao-railway-station-to-jilong-road', { weather }).run.hash())
})

// 在 6eea170fe 上算出来的：时刻表、路上别的车的时刻、系统开完用了几步、最后的样子
for (const [city, id, stops, others, ticks, hash] of [
  ['beijing', '1-pingguoyuan-to-universal-resort', 'd645980acfd4', '2e55508d99cc', 257367, 'd80d9bcc4c9cebb3'],
  ['guangzhou', '1-xilang-to-guangzhou-east-railway-station', '0290304aba62', '5f54232f2f46', 104271, '529fb7258fa43461'],
  ['shenzhen', '1-airport-east-to-luohu', '9ef743b5f738', 'f95a0f342d7b', 209886, '813689448998fad4'],
  ['tokyo', 'asakusa-nishi-magome-to-oshiage', 'fd545f25ba94', '0622f6913232', 121386, '6faffa1f35a97097'],
  ['newyork', '1-south-ferry-to-van-cortlandt-park-242-st', 'effa81a2c201', '6415ed3ee90a', 194090, '2a4453ded0d8d980'],
  ['moscow', '1-bulvar-rokossovskogo-to-potapovo', '795542858cd5', '5731cb8247ae', 194369, 'abb2c2bf8bafcca4'],
] as const) test(`${city} 的计划时分和自动运行一个数都没变`, () => {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  resetCity({ id: city, files: Object.fromEntries(FILES.filter((name) => existsSync(url(name))).map((name) => [name, read(name)])) })
  const own = createShanghaiRoutes(read('network') as ShanghaiNetwork), { plan, duty, run } = rideTimed(own, id), traffic = planTraffic({ routes: own, route: own.route(id), plan, clockS: 35_970, departS: 36_000, seed: 7, ...easesHere() })
  assert.deepEqual([easesHere(), keepsHere()], [{}, {}])
  assert.deepEqual([sum(duty.stops), sum([traffic.ahead.run.arriveS, ...traffic.flows.map(({ options }) => options.run.arriveS)]), run.now.tick, run.hash()], [stops, others, ticks, hash])
})

test('旧存档没有这个记号，读回来照旧算；新存档带着它，坏的值不认', () => {
  const items = new Map<string, string>(), store = createJournalStore(() => ({ getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) }, removeItem: (key) => { items.delete(key) }, key: (i) => [...items.keys()][i] ?? null, get length() { return items.size }, clear: () => items.clear() }))
  const setup: TripSetup = { route: '10-hongqiao-railway-station-to-jilong-road', service: null, from: '10/hongqiao-railway-station', to: '10/jilong-road', train: 'a', mode: 'limits', isUsual: true, choosesSide: false, busy: 'calm', seed: 1, sky: { weather: 'clear', hour: 'day' } }
  const duty: DutySave = { setup, startS: 0, departS: 30, legs: [], tape: { key: 'k', text: '', hash: 'h' }, pilot: null, where: { line: '10', from: 'a', to: 'b', station: 'a', isAt: true, lateS: 0 } }
  for (const [eased, want] of [[undefined, undefined], [true, true], ['yes', undefined]] as const) {
    items.set('itrain:v1:duty', JSON.stringify({ ...duty, setup: { ...setup, ...(eased !== undefined && { eased }) } }))
    assert.equal((store.loadDuty() ?? assert.fail()).setup.eased, want)
  }
})
