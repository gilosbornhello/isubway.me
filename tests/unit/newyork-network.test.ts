import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityFleetOf, cityProblems, sideCounts, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { contentHash } from '../../src/line/hash.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles } from '../helpers/city.ts'
import { plainCity } from '../helpers/plain-network.ts'

// 纽约全网。每个车次一行，只算工作日白天的走法；7 号线慢车自己的细账在 newyork.test.ts，开车在 newyork-ride.test.ts。
const files = readFiles('newyork'), pack = files.pack as CityPack, network = files.network as CityNetwork, limits = files.limits as LimitPack, city = cityOf(files)

/** 手抄一遍。sides 是开门侧核定、推定、未知各几站 */
interface Row { readonly line: string; readonly division: string; readonly ends: readonly [string, string]; readonly calls: number; readonly cars: string; readonly sides: readonly [number, number, number]; readonly missing: string }
const row = (line: string, division: string, from: string, to: string, calls: number, cars: string, sides: Row['sides'], missing: string): Row => ({ line, division, ends: [from, to], calls, cars, sides, missing })
const ROWS: readonly Row[] = [
  row('a', 'B', '英伍德-207 街', '臭氧公园-莱弗茨林荫路', 30, '10×R211', [1, 29, 0], 'branch,branch,short'),
  row('af', 'B', '英伍德-207 街', '远洛克威-莫特大道', 36, '10×R211', [1, 35, 0], 'branch,short,short'),
  row('c', 'B', '168 街', '欧几里得大道', 40, '8×R179', [1, 39, 0], 'short'),
  row('e', 'B', '牙买加中心-约克学院', '世界贸易中心', 20, '10×R160', [0, 20, 0], 'short,short'),
  row('b', 'B', '贝德福德公园林荫路', '布莱顿海滩', 37, '10×R211', [0, 36, 1], 'short,short'),
  row('d', 'B', '诺伍德-205 街', '康尼岛-斯提威尔大道', 36, '8×R68', [0, 36, 0], 'express,short'),
  row('f', 'B', '牙买加-179 街', '康尼岛-斯提威尔大道', 45, '10×R160', [1, 44, 0], 'express,short'),
  row('fx', 'B', '牙买加-179 街', '康尼岛-斯提威尔大道', 39, '10×R160', [1, 38, 0], 'express'),
  row('m', 'B', '森林小丘-71 大道', '中村-大都会大道', 36, '8×R160', [1, 35, 0], 'short'),
  row('g', 'B', '法庭广场', '教堂大道（卡尔弗线）', 21, '5×R211', [0, 21, 0], 'short'),
  row('j', 'B', '牙买加中心-约克学院', '宽街', 30, '8×R160', [0, 29, 1], 'express,short'),
  row('z', 'B', '牙买加中心-约克学院', '宽街', 21, '8×R160', [0, 19, 2], 'express'),
  row('l', 'B', '第八大道（卡纳西线）', '卡纳西-洛克威公园道', 24, '8×R143', [0, 24, 0], 'short'),
  row('n', 'B', '阿斯托利亚-迪特马斯林荫路', '康尼岛-斯提威尔大道', 28, '8×R68', [0, 28, 0], 'branch,short'),
  row('q', 'B', '96 街（第二大道）', '康尼岛-斯提威尔大道', 29, '8×R68', [0, 29, 0], 'short'),
  row('r', 'B', '森林小丘-71 大道', '湾脊-95 街', 45, '10×R160', [0, 45, 0], 'short'),
  row('w', 'B', '阿斯托利亚-迪特马斯林荫路', '白厅街-南码头', 23, '8×R68', [0, 22, 1], 'through,short'),
  row('gs', 'A', '时报广场-42 街', '大中央-42 街', 2, '6×R62A', [0, 2, 0], ''),
  row('fs', 'B', '富兰克林大道', '展望公园', 4, '2×R68', [0, 4, 0], ''),
  row('h', 'B', '宽水道', '洛克威公园-海滩 116 街', 5, '5×R211', [0, 5, 0], ''),
  row('1', 'A', '范科特兰公园-242 街', '南码头', 38, '10×R62A', [0, 38, 0], 'short'),
  row('2', 'A', '威克菲尔德-241 街', '夫拉特布什大道-布鲁克林学院', 49, '10×R142', [0, 49, 0], 'short,short'),
  row('3', 'A', '哈莱姆-148 街', '新罗特斯大道（新罗特斯线）', 34, '10×R62', [0, 34, 0], 'short'),
  row('4', 'A', '伍德罗恩', '皇冠高地-犹提卡大道', 28, '10×R142A', [1, 27, 0], 'short,short'),
  row('5', 'A', '伊斯彻斯特-代里大道', '夫拉特布什大道-布鲁克林学院', 36, '10×R142', [1, 35, 0], 'short,express,short'),
  row('6', 'A', '佩勒姆湾公园', '布鲁克林大桥-市政府', 38, '10×R62A', [0, 38, 0], 'express,short'),
  row('6x', 'A', '佩勒姆湾公园', '布鲁克林大桥-市政府', 29, '10×R62A', [1, 25, 3], 'express'),
  row('7x', 'A', '法拉盛-缅街', '34 街-哈德逊城市广场', 12, '11×R188', [0, 9, 3], 'express'),
  row('si', 'SIR', '圣乔治', '托滕维尔', 21, '5×R211', [0, 21, 0], 'express'),
]
const lineOf = (line: string) => pack.lines[line] ?? assert.fail(line), routesOf = (line: string) => network.routes.filter((route) => route.line === line)
const englishOf = new Map(network.stations.map(({ id, name }) => [id, name.en]))
/** 这个车次两个方向在这座站各开哪一侧，头一个是离开站表头一站的方向 */
const sidesAt = (line: string, station: string) => routesOf(line).map(({ id, stops }) => city.sideOf(id, stops.find((stop) => englishOf.get(stop.station) === station)?.station ?? assert.fail(`${line} ${station}`)))

// 7 号线后来只多了地图轨道上写的限速，和按位置套上去的隧道、桥（对着没套之前的线网核）。头一个哈希不含限速，由没做全网之前那一版的资料照同一算法算出
test('7 号线慢车除了限速都和原来一字不差：站、轨道、开门侧、站台、配车、供电', async () => {
  const own = lineFiles({ ...files, network: plainCity('newyork', network.hash) }, '7'), of = (value: unknown) => value as Record<string, unknown> // 只取来算哈希，不看里面是什么
  const { lines, stations, routes, tracks } = own.network as CityNetwork, { caps, missing, ...rest } = lineOf('7')
  // 后来补写的一条说明：往法拉盛因为施工跳过两站。摘出来，别的照旧比
  const [first, closed, ...others] = missing ?? [], facts = { ...rest, missing: [first] }
  assert.match(closed?.what ?? '', /往法拉盛的慢车因为施工跳过 52 街和 69 街/)
  assert.equal(others.length, 0)
  const kept = { pack: facts, lines, stations, routes: routes.map((route) => ({ ...route, tracks: route.tracks.map((index) => tracks[index]) })), doors: of(own.doors).lines, forms: { lines: of(own.forms).lines, notes: of(own.forms).notes }, fleets: of(own.fleets).fleets, power: of(own.power).lines }
  assert.equal(await contentHash(kept), '3802f3774ccafedab7e1da3103ab2db1584ddf38153af5ee3ff91bc2e212336a')
  assert.equal(await contentHash({ caps, limits: of(own.limits).routes }), '31e989033955e7a2279f488d5408f00c9cd1f4e42eb019657f5c239527c7f8a5')
})

test('每个车次两头、站数、编组、没做的都对，两个方向各一条，照站表倒过来走', () => {
  assert.deepEqual(cityProblems(files), [])
  assert.deepEqual(network.lines.map(({ id }) => id).sort(), ['7', ...ROWS.map(({ line }) => line)].sort())
  for (const { line, ends, calls, cars, missing } of ROWS) {
    const own = lineOf(line), runs = routesOf(line)
    assert.equal(runs.length, 2, line)
    assert.deepEqual([own.gaugeMm.value, own.runningSide.value, own.viewOnly, (own.missing ?? []).map(({ kind }) => kind).join()], [1435, 'right', undefined, missing], line)
    for (const [i, { id, opposite }] of runs.entries()) {
      const names = city.stopsOf(id).map(city.nameOf), car = cityFleetOf(files.fleets, id)
      assert.deepEqual([names[0], names.at(-1), names.length], [...(i === 0 ? ends : [...ends].reverse()), calls], id)
      assert.deepEqual(city.stopsOf(opposite), city.stopsOf(id).reverse(), id)
      assert.equal(`${String(car.cars?.value)}×${String(car.type?.value)}`, cars, id)
    }
  }
})

test('A 分部是窄车，B 分部和斯塔滕岛是宽车，走的干线都是同一种分部', () => {
  for (const { line, division } of ROWS) {
    const runs = lineOf(line).runs ?? assert.fail(line)
    assert.deepEqual([...new Set(runs.map(({ trunk }) => pack.trunks?.[trunk]?.value))], [division], line)
    const widthM = Number(cityFleetOf(files.fleets, routesOf(line)[0]?.id ?? '').widthM?.value)
    assert.ok(division === 'A' ? widthM === 2.621 : widthM > 2.9 && widthM < 3.1, `${line} 宽 ${widthM}`)
  }
})

test('四股道的线段按车次分外侧和里面，快车跳过慢车的站', () => {
  const lane = (line: string, station: string): string | null => {
    const { runs = [], stationOrder } = lineOf(line), order = stationOrder.value ?? [], at = order.indexOf(station)
    assert.ok(at >= 0, `${line} ${station}`)
    return runs.find(({ between: [from, to] }) => order.indexOf(from) <= at && order.indexOf(to) >= at)?.value ?? null
  }
  for (const [station, slow, fast] of [['Times Sq-42 St', ['1'], ['2', '3']], ['Grand Central-42 St', ['6', '6x'], ['4', '5']], ['59 St-Columbus Circle', ['b', 'c'], ['a', 'af', 'd']], ['Forest Hills-71 Av', ['m', 'r'], ['e', 'f', 'fx']], ['14 St-Union Sq', ['r', 'w'], ['n', 'q']]] as const) {
    for (const line of slow) assert.equal(lane(line, station), 'outer', `${line} ${station}`)
    for (const line of fast) assert.equal(lane(line, station), 'inner', `${line} ${station}`)
  }
  assert.equal(lane('7x', 'Junction Blvd'), 'middle')
  const calls = (line: string) => new Set(lineOf(line).stationOrder.value)
  for (const [fast, slow, station] of [['2', '1', '50 St (Bway-7 Av)'], ['4', '6', '33 St'], ['a', 'c', '23 St (8 Av)'], ['7x', '7', '46 St-Bliss St'], ['z', 'j', 'Hewes St'], ['6x', '6', 'Elder Av']] as const) {
    assert.ok(!calls(fast).has(station) && calls(slow).has(station), `${fast} ${slow} ${station}`)
  }
})

test('Z 照现行时刻表停 21 站，两个方向互为倒序；和 J 错开的站不停', () => {
  assert.deepEqual(lineOf('z').stationOrder.value?.map((name) => name.replace(/ \((Jamaica|Broadway\/Lexington|Manhattan)\)$/, '')), ['Jamaica Center-York College', 'Sutphin Blvd-Archer Av-JFK Airport', '121 St', '104 St', 'Woodhaven Blvd', '75 St-Elderts Ln', 'Crescent St', 'Norwood Av', 'Van Siclen Av', 'Alabama Av', 'Broadway Junction', 'Chauncey St', 'Gates Av', 'Myrtle Av', 'Marcy Av', 'Delancey St-Essex St', 'Bowery', 'Canal St', 'Chambers St', 'Fulton St', 'Broad St'])
  for (const station of lineOf('z').stationOrder.value ?? []) if (station !== 'Myrtle Av') assert.deepEqual(sidesAt('z', station), sidesAt('j', station), station)
})

test('自动化等级：只有 7 和 L 推为 GoA2，别的整线推为 GoA1，只装了一段的写明是哪一段', () => {
  for (const [line, { automation }] of Object.entries(pack.lines)) {
    assert.deepEqual([automation.value, automation.level], [['7', '7x', 'l'].includes(line) ? 2 : 1, 'inferred'], line)
    if (['e', 'f', 'fx', 'm', 'r'].includes(line)) assert.match(automation.note ?? '', /只有皇后林荫路线西段.*装好了 CBTC.*2024 年 3 月.*整线推为 GoA1/, line)
  }
})

test('同一座岛式站台，外侧慢车开左、里面快车开右；侧式站台开右', () => {
  for (const [line, station, side] of [['1', 'Times Sq-42 St', 'left'], ['2', 'Times Sq-42 St', 'right'], ['3', 'Times Sq-42 St', 'right'], ['6', 'Grand Central-42 St', 'left'], ['4', 'Grand Central-42 St', 'right'], ['5', 'Grand Central-42 St', 'right'], ['c', '59 St-Columbus Circle', 'left'], ['a', '59 St-Columbus Circle', 'right'], ['1', '50 St (Bway-7 Av)', 'right'], ['l', 'Bedford Av', 'left']] as const) {
    assert.deepEqual(sidesAt(line, station), [side, side], `${line} ${station}`)
  }
})

test('开门侧：每个车次核定、推定、未知几站和手抄的一样；没有一个不过半；推定、未知都写理由', (t) => {
  for (const { line, sides: [verified, inferred, unknown], calls } of ROWS) {
    assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
    assert.equal(verified + inferred + unknown, calls, line)
    assert.ok((verified + inferred) * 2 > calls, line)
    t.diagnostic(`${line}：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
  }
  for (const { level, note } of Object.values((files.doors as { lines: Record<string, { level: string; note?: string }[]> }).lines).flat()) assert.ok(level === 'public' || note)
})

test('靠右行车：每个车次对向的轨道都量得在行车方向左边', () => {
  const routes = createShanghaiRoutes(network)
  for (const { id, line, opposite, lengthM } of network.routes) {
    const own = routes.route(id), other = routes.route(opposite)
    let right = 0, left = 0
    for (let s = 200; s < lengthM - 200; s += 100) {
      const here = own.poseAt(s), ahead = own.poseAt(s + 1), beside = other.project(here.x, here.z)
      if (beside.offsetM < 2 || beside.offsetM > 30) continue // 太近是上下叠，太远是两条隧道分开走
      const there = other.poseAt(beside.m)
      if ((ahead.x - here.x) * (there.z - here.z) - (ahead.z - here.z) * (there.x - here.x) > 0) right++; else left++
    }
    assert.ok(line === 'gs' || left / (right + left) >= 0.9, `${line} ${id} 右 ${right} 左 ${left}`)
  }
})

test('线路颜色是自己定的，互不相同，写明不是官方配色；7 号线慢车不改', () => {
  const colours = ROWS.map(({ line }) => {
    const colour = lineOf(line).colour ?? assert.fail(line)
    assert.ok(colour.level === 'inferred' && colour.note?.includes('不是官方配色'), line)
    assert.deepEqual(network.lines.find(({ id }) => id === line)?.colour.value, colour.value, line)
    return colour.value
  })
  assert.equal(new Set(colours).size, colours.length)
  assert.equal(lineOf('7').colour, undefined)
})

test('公开写过的区段限速用上了：只管一个方向的，另一个方向不受限', () => {
  const kmhIn = (id: string, one: string, other: string): readonly [number, string | undefined][] => {
    const stops = network.routes.find((route) => route.id === id)?.stops ?? assert.fail(id), at = (name: string): number => stops.find(({ station }) => englishOf.get(station) === name)?.m ?? assert.fail(`${id} ${name}`)
    const [from = 0, to = 0] = [at(one), at(other)].sort((a, b) => a - b), rows = limits.routes[id]?.rows ?? assert.fail(id)
    return rows.flatMap(([toM, kmh, , source], i) => ((rows[i - 1]?.[0] ?? 0) < to && toM > from ? [[kmh, source] as const] : [])).map(([kmh, source]) => [kmh, source])
  }
  // 线、两头、限速、只管开往哪一头
  const CAPS = [['r', '36 St (Queens Blvd)', 'Steinway St', 45, null], ['m', 'Steinway St', '46 St', 45, null], ['n', '30 Av', 'Astoria Blvd', 60, null], ['e', 'Jackson Hts-Roosevelt Av', 'Forest Hills-71 Av', 70, null], ['a', 'High St', 'Fulton St (Manhattan)', 70, 1], ['d', '7 Av (53 St)', '59 St-Columbus Circle', 50, 1], ['f', 'Church Av (Culver)', 'Ditmas Av', 35, 0]] as const
  for (const [line, from, to, most, only] of CAPS) {
    for (const [i, { id }] of routesOf(line).entries()) {
      const inside = kmhIn(id, from, to), isCapped = only === null || only === i
      if (isCapped) assert.ok(inside.every(([kmh]) => kmh <= most), `${id} ${JSON.stringify(inside)}`)
      // 地图轨道上写得更低的，那一段由地图的管
      const isPublic = inside.some(([kmh, source]) => kmh === most && source !== undefined && source !== 'inferred-cap' && source !== 'map-cap'), isLower = inside.every(([kmh, source]) => kmh < most && source === 'map-cap')
      assert.equal(isPublic, isCapped && !isLower, `${id} ${JSON.stringify(inside)}`)
    }
  }
  // 弯道限速：报道都写到 20；J 线这个弯地图轨道上写 10 mph，更低，取 15。市政府站两份都是 15 mph
  for (const [line, from, to, least] of [['j', 'Cypress Hills', 'Crescent St', 15], ['w', 'City Hall', 'Cortlandt St', 20]] as const) for (const { id } of routesOf(line)) assert.equal(Math.min(...kmhIn(id, from, to).map(([kmh]) => kmh)), least, id)
})

test('地图轨道上写的限速按位置套上了：只当推定，原数留着；J 线几乎全线都有，慢车快车各按各的股道', (t) => {
  let mapped = 0, whole = 0
  for (const { id, line, lengthM } of network.routes) {
    const rows = limits.routes[id]?.rows ?? assert.fail(id), own = rows.reduce((sum, [toM, , , source], i) => sum + (source === 'map-cap' ? toM - (rows[i - 1]?.[0] ?? 0) : 0), 0)
    if (line === 'j' || line === 'z' || line === 'si') assert.ok(own / lengthM > 0.9, `${id} 只套上 ${own.toFixed(0)} m`)
    mapped += own; whole += lengthM
  }
  t.diagnostic(`地图写的在管 ${(mapped / 1000).toFixed(0)} km，共 ${(whole / 1000).toFixed(0)} km`)
  assert.ok(mapped / whole > 0.3)
  const placed = Object.values(pack.lines).flatMap(({ caps = [] }) => caps.filter(({ atM }) => atM !== undefined))
  assert.ok(placed.length > 300 && placed.every(({ source, level, raw }) => source === 'map-cap' && level === 'inferred' && raw?.unit === 'mph'))
})

test('斯塔滕岛线两个方向各走各的股道，只有圣乔治站口合用', () => {
  const routes = createShanghaiRoutes(network), [out, back] = routesOf('si').map(({ id }) => routes.route(id))
  assert.ok(out && back)
  let shared = 0
  for (let m = 600; m < out.lengthM; m += 20) { const { x, z } = out.poseAt(m); if (back.project(x, z).offsetM < 1) shared += 20 }
  assert.ok(shared <= 100, `合用 ${shared} m`)
})

test('全长：公开了里程的车次，量得的和它差不到 3%；对不上的写未知', () => {
  for (const { line } of ROWS) {
    const { value, level, note } = lineOf(line).lengthKm
    if (value === null) { assert.ok(level === 'unknown' && note, line); continue }
    for (const { id, lengthM } of routesOf(line)) assert.ok(Math.abs(lengthM / 1000 / value - 1) < 0.03, `${id} 量得 ${(lengthM / 1000).toFixed(1)}，公开 ${value}`)
  }
})

test('停车距离：每个车次内核开出来的和手算差不到 1%', () => {
  for (const { line } of ROWS) {
    const gap = city.brakeGap(routesOf(line)[0]?.id ?? assert.fail(line), { topKmh: 85, serviceMs2: 1.341, emergencyMs2: 1.431 }, [85, 40], () => {})
    assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
  }
})
