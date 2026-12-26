import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, sideCounts, viewReasonsOf, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf, rideBoth } from './city.ts'

// 一座城的全网，每条线一行，用例照着表循环。各城自己特别的事写在各城的用例里。

/** 手算和核对用的数单独抄一遍。sides 是开门侧核定、推定、未知各几站；runs 是几条交路，小交路也算，贯通的算在头一条线上 */
export interface CityRow { readonly line: string; readonly ends: readonly [string, string]; readonly stations: number; /** 几节什么车 */ readonly cars: string; readonly topKmh: number; readonly sides: readonly [number, number, number]; readonly runs: number; readonly emergencyMs2: number; readonly serviceMs2: number }
export const cityRow = (line: string, from: string, to: string, stations: number, cars: string, topKmh: number, sides: CityRow['sides'], runs = 2, emergencyMs2 = 1.3, serviceMs2 = 1): CityRow => ({ line, ends: [from, to], stations, cars, topKmh, sides, runs, emergencyMs2, serviceMs2 })
interface Want {
  readonly rows: readonly CityRow[]
  /** 换乘站几座，其中有一条线查不到开通日期的几座 */
  readonly transfers: readonly [number, number]
  /** 先只能看的线 */
  readonly viewOnly?: readonly string[]
}

type Facts = Record<string, { value: unknown; level: string; source: string; note?: string }>

/** 每座城都要过的几样，返回资料供各城接着写自己的用例 */
export function testCityRows(id: string, { rows, transfers, viewOnly = [] }: Want) {
  const files = readFiles(id)
  assert.deepEqual(cityProblems(files), [])
  const pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files) // 上一行已核对
  const fleets = files.fleets as { routes: Record<string, string>; fleets: Record<string, Facts> }, carOf = (route: string): Facts => fleets.fleets[fleets.routes[route] ?? ''] ?? assert.fail(route)
  /** 停这条线车站的全程交路。贯通的线自己没有交路，用头一条线的 */
  const fullOf = (line: string) => { const calling = network.routes.filter(({ stops }) => stops.some(({ station }) => station.startsWith(`${line}/`))), sizeOf = ({ stops, skips = [] }: (typeof calling)[number]) => stops.length + skips.length, most = Math.max(...calling.map(sizeOf)); return calling.filter((route) => sizeOf(route) === most) } // 这个方向不停的站也算上，两个方向才一样多

  test('每条线两头、站数、编组、最高速度、交路数都对，全程两个方向各一条', () => {
    assert.deepEqual(network.lines.map(({ id: line }) => line).sort(), rows.map(({ line }) => line).sort())
    for (const { line, ends, stations, cars, runs, topKmh } of rows) {
      const order = pack.lines[line]?.stationOrder.value ?? [], full = fullOf(line)
      assert.deepEqual([order[0], order.at(-1), order.length], [...ends, stations], line)
      assert.deepEqual([network.routes.filter((route) => route.line === line).length, full.length], [runs, 2], line)
      for (const { id: route } of full) assert.deepEqual([`${String(carOf(route).cars?.value)}${String(carOf(route).type?.value)}`, carOf(route).topKmh?.value], [cars, topKmh], route)
    }
  })

  test('开门侧：每条线核定、推定、未知几站和手抄的一样；先只能看的线就是写明的几条', (t) => {
    for (const { line, sides: [verified, inferred, unknown] } of rows) {
      assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
      t.diagnostic(`${line}：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
    }
    assert.deepEqual(rows.map(({ line }) => line).filter((line) => viewReasonsOf(pack, network, line).length > 0), viewOnly)
  })

  test('换乘站：同名的站都另找资料核过开通日期，查不到的写了原因', () => {
    const entries = pack.transfers ?? [], blank = entries.filter(({ opened }) => Object.values(opened).includes(null))
    assert.deepEqual([network.nameGroups.length, entries.length, blank.length], [transfers[0], ...transfers])
    for (const { name, note } of blank) assert.ok(note, name)
  })

  test('没有一项车的数取自上海；推定的都写了理由', () => {
    for (const { id: route } of network.routes) for (const [key, fact] of Object.entries(carOf(route))) if (typeof fact === 'object') assert.ok(!fact.source.startsWith('shanghai') && !/上海/.test(JSON.stringify(fact)) && (fact.level !== 'inferred' || fact.note), `${route} ${key}`)
  })

  test('停车距离：每条线内核开出来的和手算差不到 1%', (t) => {
    for (const { line, serviceMs2, emergencyMs2, topKmh } of rows) {
      const gap = city.brakeGap(fullOf(line)[0]?.id ?? assert.fail(line), { topKmh, serviceMs2, emergencyMs2 }, [topKmh, 40], () => {})
      assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
      t.diagnostic(`${line}：最多差 ${(gap * 100).toFixed(2)}%`)
    }
  })

  test('每条线两个方向自动开完，停得准，两遍逐位相同', (t) => rideBoth(city, (words) => t.diagnostic(words)))
  return { files, pack, network, city, carOf }
}
