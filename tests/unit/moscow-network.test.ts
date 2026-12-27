import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMetroSim, startOf } from '../../src/core/metro.ts'
import { cityProblems, cityRulesOf, sideCounts, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { contentHash } from '../../src/line/hash.ts'
import { isCitedAt, type LimitPack } from '../../src/line/metro-limits.ts'
import { wayRanges } from '../../tools/city-caps.ts'
import { settledStructure } from '../../tools/city-network.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles } from '../helpers/city.ts'
import { plainCity } from '../helpers/plain-network.ts'

// 莫斯科全网，中央环线（mcc）单列。每条线一行，用例照着表循环；4 号线自己的细账在 moscow.test.ts。
const files = readFiles('moscow'), pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files)

/** 手算和核对用的数单独抄一遍。sides 是开门侧核定、推定、未知各几站；runs 是几条交路，小交路也算 */
interface Row { readonly line: string; readonly ends: readonly [string, string]; readonly stations: number; readonly cars: string; readonly sides: readonly [number, number, number]; readonly runs: number; readonly emergencyMs2: number; readonly serviceMs2: number; readonly topKmh: number }
const row = (line: string, from: string, to: string, stations: number, cars: string, sides: Row['sides'], runs = 2, emergencyMs2 = 1.3, serviceMs2 = 1.1, topKmh = 80): Row => ({ line, ends: [from, to], stations, cars, sides, runs, emergencyMs2, serviceMs2, topKmh })
const ROWS: readonly Row[] = [
  row('4', 'Кунцевская', 'Александровский сад', 11, '6×81-765.2', [0, 11, 0]),
  row('1', 'Бульвар Рокоссовского', 'Потапово', 27, '8×81-765.4', [27, 0, 0]),
  row('2', 'Ховрино', 'Алма-Атинская', 24, '8×81-775.2', [0, 24, 0], 4),
  row('3', 'Пятницкое шоссе', 'Щёлковская', 22, '5×81-740.4', [0, 22, 0], 4),
  row('4a', 'Александровский сад', 'Москва-Сити', 6, '6×81-765.2', [0, 6, 0]),
  row('5', 'Парк культуры', 'Киевская', 12, '7×81-775', [12, 0, 0]),
  row('6', 'Медведково', 'Новоясеневская', 24, '8×81-760', [0, 24, 0], 6, 1.48, 1.3),
  row('7', 'Планерная', 'Котельники', 23, '8×81-765', [0, 23, 0], 6),
  row('8', 'Третьяковская', 'Новокосино', 8, '8×81-760', [0, 8, 0], 2, 1.48, 1.3),
  row('8a', 'Деловой центр', 'Аэропорт Внуково', 14, '8×81-760', [0, 14, 0], 4, 1.48, 1.3),
  row('9', 'Алтуфьево', 'Бульвар Дмитрия Донского', 25, '8×81-760', [25, 0, 0], 6, 1.48, 1.3),
  row('10', 'Физтех', 'Зябликово', 26, '8×81-717.6', [26, 0, 0]),
  row('11', 'Савёловская', 'Марьина Роща', 29, '8×81-775', [0, 29, 0]),
  row('12', 'Битцевский парк', 'Бунинская аллея', 7, '3×81-740.1', [0, 7, 0]),
  row('15', 'Нижегородская', 'Некрасовка', 8, '8×81-765.4', [0, 8, 0]),
  row('16', 'ЗИЛ', 'Новомосковская', 11, '8×81-775.2', [0, 11, 0]),
  row('17', 'Деловой центр', 'Бульвар Генерала Карбышева', 5, '8×81-775.2', [0, 5, 0]),
  row('mcc', 'Окружная', 'Лихоборы', 31, '5×ЭС2Г', [0, 31, 0], 2, 1, 0.8, 110),
]
const routesOf = (line: string) => network.routes.filter((route) => route.line === line)
const fullOf = (line: string, stations: number) => routesOf(line).filter(({ stops }) => stops.length === stations)
type Facts = Record<string, { value: unknown; level: string; source: string }>
const carOf = (route: string): Facts => { const fleets = files.fleets as { routes: Record<string, string>; fleets: Record<string, Facts> }; return fleets.fleets[fleets.routes[route] ?? ''] ?? assert.fail(route) } // cityProblems 已核对

test('每条线两头、站数、编组、最高速度、交路数都对，全程两个方向各一条', () => {
  assert.deepEqual(network.lines.map(({ id }) => id).sort(), ROWS.map(({ line }) => line).sort())
  for (const { line, ends, stations, cars, runs, topKmh } of ROWS) {
    const order = pack.lines[line]?.stationOrder.value ?? []
    assert.deepEqual([order[0], order.at(-1), order.length], [...ends, stations], line)
    assert.deepEqual([routesOf(line).length, fullOf(line, stations).length], [runs, 2], line)
    for (const { id } of routesOf(line)) assert.deepEqual([`${String(carOf(id).cars?.value)}×${String(carOf(id).type?.value)}`, carOf(id).topKmh?.value], [cars, topKmh], id)
  }
})

test('站名三种都有：俄文原文、英文、中文；中文全写推定并注明是译名，英文是罗马字母', () => {
  for (const [line, { names = [] }] of Object.entries(pack.lines)) for (const { local, zh, en, level, note } of names) {
    assert.ok(/[а-яё]/i.test(local) && /[\u4e00-\u9fff]/.test(zh) && /^[\x20-\x7e]+$/.test(en), `${line} ${local} ${zh} ${en}`)
    assert.ok(level === 'inferred' && note?.startsWith('译名，推定'), `${line} ${local}`)
  }
})

test('环线两个方向都从起点开满一圈，站序互为倒序；内圈是顺时针', () => {
  const rings = network.routes.filter(({ loop }) => loop !== null)
  assert.deepEqual(rings.map(({ id }) => id).sort(), ['5', '11', 'mcc'].filter((line) => pack.lines[line]).flatMap((line) => [`${line}-inner`, `${line}-outer`]).sort())
  for (const { id, stops, lengthM, opposite, loop, tracks } of rings) {
    assert.deepEqual(city.stopsOf(opposite), [...city.stopsOf(id)].reverse(), id)
    assert.ok(stops[0]?.m === 0 && lengthM - (stops.at(-1)?.m ?? 0) > 500, `${id} 末一站到首站要另走一段`)
    // 平面 x 向东、y 向北，绕一圈围成的面积顺时针是负的
    const path = tracks.flatMap((index) => { const { points = [] } = network.tracks[index] ?? {}; let [x = 0, y = 0] = points; const own = [[x, y] as const]; for (let i = 2; i < points.length; i += 2) { x += points[i] ?? 0; y += points[i + 1] ?? 0; own.push([x, y]) } return own })
    const area = path.reduce((sum, [x, y], i) => { const [nextX, nextY] = path[(i + 1) % path.length] ?? [x, y]; return sum + x * nextY - nextX * y }, 0)
    assert.equal(area < 0 ? 'inner' : 'outer', loop, id)
  }
})

test('小交路：两头照条目写的折返站，另一头是推的，等级写推定', () => {
  const shorts = Object.entries(pack.lines).flatMap(([line, { services = [] }]) => services.map(({ kind, level, value }) => ({ line, kind, level, ends: value?.join('—') })))
  assert.ok(shorts.every(({ kind, level }) => kind === 'short' && level === 'inferred'))
  assert.equal(shorts.length * 2, ROWS.reduce((sum, { runs }) => sum + runs - 2, 0))
  assert.ok(shorts.some(({ line, ends }) => line === '2' && ends === 'Ховрино—Красногвардейская'))
})

test('4А 支线按实际开的写：从亚历山大公园开到莫斯科城，前四站和主线共用；没有车内信号，两人驾驶', () => {
  const branch = pack.lines['4a'] ?? assert.fail(), main = pack.lines['4']?.stationOrder.value ?? []
  assert.deepEqual(branch.stationOrder.value?.slice(0, 4), [...main].reverse().slice(0, 4))
  assert.deepEqual([branch.cabSignal.value, branch.crew.value, branch.crew.level], [false, 2, 'public'])
  // 共用的站，两条线同方向的车开同一侧
  for (const station of ['aleksandrovsky-sad', 'arbatskaya', 'smolenskaya', 'kiyevskaya']) assert.equal(city.sideOf('4a-aleksandrovsky-sad-to-moskva-city', `4a/${station}`), city.sideOf('4-aleksandrovsky-sad-to-kuntsevskaya', `4/${station}`), station)
})

test('开门侧：每条线核定、推定、未知几站和手抄的一样，都过半，没有只能看的线', (t) => {
  for (const { line, sides: [verified, inferred, unknown] } of ROWS) {
    assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
    assert.ok(verified + inferred >= unknown && pack.lines[line]?.viewOnly === undefined, line)
    t.diagnostic(`${line}：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
  }
  // 条目写环线全在左边上下车；2 号线的科技园是侧式
  assert.deepEqual([city.at('5-inner', 'left').length, city.at('5-outer', 'left').length], [12, 12])
  assert.equal(city.sideOf('2-khovrino-to-alma-atinskaya', '2/tekhnopark'), 'right')
})

test('同站台换乘的站，进城和出城开的不是同一侧；车站条目写明开哪边的照写', () => {
  const both = (line: string, a: string, b: string, station: string) => [city.sideOf(`${line}-${a}-to-${b}`, `${line}/${station}`), city.sideOf(`${line}-${b}-to-${a}`, `${line}/${station}`)]
  assert.deepEqual(both('6', 'medvedkovo', 'novoyasenevskaya', 'kitay-gorod'), ['right', 'left'])
  assert.deepEqual(both('6', 'medvedkovo', 'novoyasenevskaya', 'tretyakovskaya'), ['right', 'left'])
  assert.deepEqual(both('7', 'planernaya', 'kotelniki', 'kitay-gorod'), ['left', 'right'])
  assert.deepEqual(both('8', 'tretyakovskaya', 'novokosino', 'tretyakovskaya'), ['right', 'left'])
  // 条目写 9 号线只有这站往弗拉德基诺方向在右边
  assert.deepEqual(both('9', 'altufyevo', 'bulvar-dmitriya-donskogo', 'petrovsko-razumovskaya'), ['left', 'right'])
  assert.deepEqual(both('7', 'planernaya', 'kotelniki', 'polezhayevskaya'), ['right', 'left'])
})

test('中央环线是干线铁路：接触网、车内信号，最高速度几种说法并列；同名的地铁站不并成一座', () => {
  const ring = pack.lines['mcc'] ?? assert.fail(), power = (files.power as { lines: Record<string, { value: unknown }> }).lines
  assert.deepEqual([power['mcc']?.value, ring.cabSignal.value, ring.maxSpeedKmh.value, ring.maxSpeedKmh.claims?.map(({ value }) => value)], ['catenary', true, null, [80, 110, 110, 120]])
  for (const { line } of ROWS) if (line !== 'mcc') assert.equal(power[line]?.value, 'third-rail', line)
  // 同名的地铁站在 700 m 外，不当一座站
  assert.equal(network.stations.find(({ id }) => id === 'mcc/dubrovka-mcc')?.name.local, 'Дубровка')
  assert.equal(network.nameGroups.some(({ stations }) => stations.includes('mcc/dubrovka-mcc')), false)
})

test('没有一项车的数取自上海；推定的都写了理由', () => {
  for (const { line } of ROWS) for (const [key, fact] of Object.entries(carOf(routesOf(line)[0]?.id ?? assert.fail(line)))) if (typeof fact === 'object') assert.ok(!String(fact.source).startsWith('shanghai') && !/上海/.test(JSON.stringify(fact)), `${line} ${key}`)
})

test('满力到多快是由公开的加速时间倒推的：开出来 0 到 60、0 到 80 km/h 的秒数和条目差不到一成', (t) => {
  for (const [line, to60, to80] of [['9', 21, 32], ['7', 20, 35]] as const) {
    // 快到运营最高速度时内核会自己收力，比的是车的本事，所以上限先放到设计速度 90 km/h，阻力跟着换算
    const own = cityRulesOf(files.fleets, routesOf(line)[0]?.id ?? assert.fail(line)), free = { ...own, topSpeedMs: 90 / 3.6, dragAtTopMs2: own.dragAtTopMs2 * (90 / 80) ** 2 }
    const sim = createMetroSim([0, 5000], free, { ...startOf([0, 5000]), door: 'closed' }), at: number[] = []
    for (let i = 0; i < 20_000 && at.length < 2; i++) { sim.step({ handle: 1000, emergency: false, creep: false, door: 'none', assist: false }); if (sim.snapshot().v * 3.6 >= (at.length === 0 ? 60 : 80)) at.push(sim.snapshot().timeS) }
    t.diagnostic(`${line}：0 到 60 用 ${at[0]?.toFixed(1)} 秒，条目 ${to60}；0 到 80 用 ${at[1]?.toFixed(1)} 秒，条目 ${to80}`)
    for (const [i, said] of [to60, to80].entries()) assert.ok(Math.abs((at[i] ?? NaN) / said - 1) <= 0.1, `${line} ${at[i]} ${said}`)
  }
})

test('停车距离：每条线内核开出来的和手算差不到 1%', (t) => {
  for (const { line, serviceMs2, emergencyMs2, topKmh } of ROWS) {
    const gap = city.brakeGap(routesOf(line)[0]?.id ?? assert.fail(line), { topKmh, serviceMs2, emergencyMs2 }, [topKmh, 40], () => {})
    assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
    t.diagnostic(`${line}：最多差 ${(gap * 100).toFixed(2)}%`)
  }
})

test('每条线两个方向自动开完，停得准，两遍逐位相同；环线开满一圈，回到起点再开一次门', (t) => {
  for (const { id, stops, lengthM, loop } of network.routes) {
    const first = city.ride(id)
    assert.deepEqual(city.ride(id), first, id)
    assert.equal(first.opened, loop ? stops.length : stops.length - 1, id)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    t.diagnostic(`${id}：${(lengthM / 1000).toFixed(1)} km，${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
})

test('地图轨道上写的限速用上了：套到的地方不比它快，标成地图写的，不算公开', (t) => {
  for (const [line, own] of Object.entries(pack.lines)) for (const { kind, value, ways = [], level } of own.caps ?? []) {
    assert.deepEqual([kind, level], ['track', 'inferred'], line)
    for (const route of routesOf(line)) for (const way of ways) for (const { fromM, toM } of wayRanges(route.tracks.flatMap((index) => network.tracks[index] ?? []), route.lengthM).get(way) ?? []) {
      const limits = city.limits.routes[route.id] ?? assert.fail(route.id), row = limits.rows.find(([end]) => (fromM + toM) / 2 < end) ?? assert.fail(route.id)
      assert.ok(row[1] <= Math.min(value ?? NaN, limits.topKmh) && !isCitedAt(limits, (fromM + toM) / 2), `${route.id} ${way}`)
    }
  }
  const onMap = (id: string): number => (city.limits.routes[id]?.rows ?? []).reduce((sum, [toM, , , source], i, all) => sum + (source === 'map-cap' ? toM - (all[i - 1]?.[0] ?? 0) : 0), 0) / 1000
  // 8 号线全线都写了，弯道推定更低的地方还是推定的
  assert.ok(onMap('8-tretyakovskaya-to-novokosino') > 14)
  for (const id of ['7-planernaya-to-kotelniki', '8-tretyakovskaya-to-novokosino', '8a-delovoy-tsentr-to-aeroport-vnukovo']) t.diagnostic(`${id}：按地图写的开 ${onMap(id).toFixed(1)} km`)
})

// 哈希原由只有 4 号线那一版（5f187e1）算出。W14 换过一次：站间里程改成推定、满力到 23 km/h、missing 去掉已做的 4А，别的没变
test('4 号线钉住：站、轨道、开门侧、站台、配车、供电、限速不会跟着别的线变', async () => {
  const own = lineFiles({ ...files, network: plainCity('moscow', network.hash) }, '4'), of = (value: unknown) => value as Record<string, Record<string, unknown>> // 只取来算哈希，不看里面是什么
  const { lines, stations, routes, tracks } = own.network as CityNetwork, { routes: limits } = own.limits as LimitPack
  const digest = await contentHash({ pack: (own.pack as CityPack).lines, lines, stations, routes: routes.map((route) => ({ ...route, tracks: route.tracks.map((index) => tracks[index]) })), doors: of(own.doors).lines, forms: of(own.forms).lines, fleets: of(own.fleets).fleets, power: of(own.power).lines, limits })
  assert.equal(digest, '3dcba1b323e9bf593052468048d0c8ea06271b7409754e3431840f2e5675d6ce')
})

type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (own: Loose) => void): string => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }
test('换乘站在各线的名字、位置、开通日期不一致就报错', () => {
  assert.deepEqual(cityProblems(files), [])
  assert.equal(pack.transfers?.length, network.nameGroups.length)
  const NAME = '帕维列茨', groupOf = (own: Loose): Loose => own.network.nameGroups.find((group: Loose) => group.name === NAME), entryOf = (own: Loose): Loose => own.pack.transfers.find((item: Loose) => item.name === NAME)
  const stationOf = (own: Loose): Loose => own.network.stations.find((station: Loose) => station.line === '5' && station.name.zh === NAME)
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['英文名不同', /换乘站 帕维列茨 在各线的英文名不同/, (own) => { stationOf(own).name.en = 'Paveletskaya Ring' }],
    ['位置隔太远', /换乘站 帕维列茨 在各线的位置相距 900 m/, (own) => { groupOf(own).spreadM = 900 }],
    ['开通日期对不上', /换乘站 帕维列茨 的 5 开通日期，站表写 1950-01-01，另一份写 1950-01-02/, (own) => { entryOf(own).opened['5'] = '1950-01-02' }],
    ['没另找资料', /换乘站 帕维列茨 没有另找资料核对开通日期/, ({ pack: own }) => { own.transfers = own.transfers.filter((item: Loose) => item.name !== NAME) }],
    ['漏一条线', /换乘站 帕维列茨 有 .*核对开通日期的写了/, (own) => { delete entryOf(own).opened['5'] }],
    ['一座站两个中文名', /英文名都是 Paveletskaya/, (own) => { stationOf(own).name.zh = '巴维列茨' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})

test('1 号线波塔波沃那两股道按登记的依据算地面，推定；别的轨道都没有动', () => {
  const settled = network.tracks.filter(({ note }) => note?.startsWith('推定是地面段'))
  assert.deepEqual(settled.map(({ way, structure, level }) => [way, structure, level]), [[852231876, 'surface', 'inferred'], [506857827, 'surface', 'inferred']])
  const drawn = { structure: 'unknown', level: 'unknown', note: '' } as const, own = { element: 'way/7', tag: 'structure', from: null, value: 'surface', source: 'osm-tags', note: '推定' }
  assert.equal(settledStructure(8, drawn, [own]), drawn)
  assert.throws(() => settledStructure(7, { structure: 'underground', level: 'public' }, [own]), /已经看得出是 underground/)
  assert.throws(() => settledStructure(7, drawn, [{ ...own, value: '路堑' }]), /不认识/)
})

test('小交路、只能看、地图更正写坏了说得出来', () => {
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['小交路的站不在站表上', /2 的第 1 种交路的两头不在 2 的站表上/, ({ pack: own }) => { own.lines['2'].services[0].value = ['Ховрино', 'Кунцевская'] }],
    ['够一半却标只能看', /5 的开门侧.*不用标只能看/, ({ pack: own }) => { own.lines['5'].viewOnly = true }],
    ['地图更正没写理由', /地图更正 .* 没有写全/, ({ pack: own }) => { delete own.corrections[0].note }],
    ['轨道的更正没写推定', /地图更正 way\/852231876 没有写全/, ({ pack: own }) => { own.corrections.find(({ element }: Loose) => element === 'way/852231876').note = '地面' }],
    ['轨道改了别的标签', /地图更正 way\/852231876 没有写全/, ({ pack: own }) => { own.corrections.find(({ element }: Loose) => element === 'way/852231876').tag = 'layer' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})
