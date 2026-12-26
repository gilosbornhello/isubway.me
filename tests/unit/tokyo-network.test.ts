import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, sideCounts, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { contentHash } from '../../src/line/hash.ts'
import type { LimitPack } from '../../src/line/metro-limits.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles } from '../helpers/city.ts'

// 东京地下铁和都营全网。每条线一行，用例照着表循环；三田线自己的细账在 tokyo.test.ts。
const files = readFiles('tokyo'), pack = files.pack as CityPack, network = files.network as CityNetwork, city = cityOf(files)

/** 手算和核对用的数单独抄一遍。sides 是开门侧核定、推定、未知各几站；减速度的原值是 km/h/s */
interface Row { readonly line: string; readonly ends: readonly [string, string]; readonly calls: number; readonly cars: string; readonly topKmh: number; readonly gaugeMm: number; readonly power: string; readonly sides: readonly [number, number, number]; readonly serviceMs2: number; readonly emergencyMs2: number; readonly missing: string }
const perSecond = (kmhPerS: number): number => Math.round(kmhPerS / 3.6 * 1000) / 1000
const row = (line: string, from: string, to: string, calls: number, cars: string, topKmh: number, gaugeMm: number, power: string, sides: Row['sides'], serviceMs2: number, emergencyMs2: number, missing: string): Row => ({ line, ends: [from, to], calls, cars, topKmh, gaugeMm, power, sides, serviceMs2, emergencyMs2, missing })
const ROWS: readonly Row[] = [
  row('mita', '目黑', '西高岛平', 27, '6×6300', 75, 1067, 'catenary', [25, 0, 2], perSecond(3.5), perSecond(4.5), 'through'),
  row('ginza', '涩谷', '浅草', 19, '6×1000', 65, 1435, 'third-rail', [17, 1, 1], perSecond(4), perSecond(4.5), ''),
  row('marunouchi', '荻洼', '池袋', 25, '6×2000', 75, 1435, 'third-rail', [21, 1, 3], perSecond(4), perSecond(5), 'through'),
  row('marunouchi-branch', '方南町', '中野坂上', 4, '6×2000', 65, 1435, 'third-rail', [2, 1, 1], perSecond(4), perSecond(5), 'through'),
  row('hibiya', '中目黑', '北千住', 22, '7×13000', 80, 1067, 'catenary', [21, 1, 0], perSecond(3.7), perSecond(4.5), 'through'),
  row('tozai', '中野', '西船桥', 23, '10×15000', 100, 1067, 'catenary', [18, 2, 3], perSecond(3.5), perSecond(5), 'express,through'),
  row('chiyoda', '代代木上原', '北绫濑', 20, '10×16000', 80, 1067, 'catenary', [19, 1, 0], perSecond(3.7), perSecond(4.7), 'through,short'),
  row('yurakucho', '和光市', '新木场', 24, '10×17000', 80, 1067, 'catenary', [23, 0, 1], perSecond(3.5), perSecond(4.5), 'through'),
  row('hanzomon', '涩谷', '押上', 14, '10×18000', 80, 1067, 'catenary', [13, 0, 1], perSecond(3.5), perSecond(4.5), 'through'),
  row('namboku', '目黑', '赤羽岩渊', 19, '6×9000', 80, 1067, 'catenary', [19, 0, 0], perSecond(3.5), 1.25, 'through'),
  row('fukutoshin', '和光市', '涩谷', 16, '8×17000', 80, 1067, 'catenary', [13, 3, 0], perSecond(3.5), perSecond(4.5), 'express,through'),
  row('asakusa', '西马込', '押上', 20, '8×5500', 70, 1435, 'catenary', [17, 3, 0], 1.1, 1.3, 'through,express'),
  row('shinjuku', '新宿', '本八幡', 21, '10×10-300', 75, 1372, 'catenary', [18, 1, 2], perSecond(4), 1.25, 'express,through'),
  row('oedo', '都厅前', '光丘', 39, '8×12-600', 70, 1435, 'catenary', [37, 0, 1], perSecond(3.5), perSecond(4.5), ''),
]
const routesOf = (line: string) => network.routes.filter((route) => route.line === line), rowed = ROWS.map(({ line }) => line)

test('每条线两头、站数、编组、最高速度、轨距、供电都对，两个方向各一条全程；没做的写进 missing', () => {
  assert.deepEqual(network.lines.map(({ id }) => id).sort(), [...rowed].sort())
  const fleets = files.fleets as { routes: Record<string, string>; fleets: Record<string, Record<string, { value: unknown }>> }, power = files.power as { lines: Record<string, { value: string }> } // cityProblems 已核对
  for (const { line, ends, calls, cars, topKmh, gaugeMm, power: supply, missing } of ROWS) {
    const own = pack.lines[line] ?? assert.fail(line), runs = routesOf(line)
    assert.equal(own.stationOrder.value?.length, calls, line)
    assert.equal(runs.length, 2, line)
    assert.deepEqual([own.gaugeMm.value, own.runningSide.value, power.lines[line]?.value, own.viewOnly], [gaugeMm, 'left', supply, undefined], line)
    assert.equal((own.missing ?? []).map(({ kind }) => kind).join(), missing, line)
    for (const [i, { id, opposite }] of runs.entries()) {
      const names = city.stopsOf(id).map(city.nameOf), car = fleets.fleets[fleets.routes[id] ?? '']
      assert.deepEqual([names[0], names.at(-1), names.length], [...(i === 0 ? ends : [...ends].reverse()), calls], id)
      assert.deepEqual(city.stopsOf(opposite), city.stopsOf(id).reverse(), id)
      assert.deepEqual([`${String(car?.cars?.value)}×${String(car?.type?.value)}`, car?.topKmh?.value], [cars, topKmh], id)
    }
  }
})

test('站名：日文原文、假名、英文、中文都有；三田线早先没写假名，不改它', () => {
  for (const line of rowed) for (const { local, kana, zh, en } of pack.lines[line]?.names ?? assert.fail(line)) {
    assert.ok(local && zh && en, `${line} ${local}`)
    assert.equal(kana === undefined, line === 'mita', `${line} ${local}`)
  }
})

test('靠左行车：每条线对向的轨道都量得在行车方向右边', () => {
  const routes = createShanghaiRoutes(network)
  for (const { id, line, opposite, lengthM } of network.routes) {
    const own = routes.route(id), other = routes.route(opposite)
    let right = 0, left = 0
    for (let s = 200; s < lengthM - 200; s += 100) {
      const here = own.poseAt(s), ahead = own.poseAt(s + 1), beside = other.project(here.x, here.z)
      // 太近是上下叠，太远是两条隧道分开走，都不看
      if (beside.offsetM < 2 || beside.offsetM > 30) continue
      const there = other.poseAt(beside.m)
      if ((ahead.x - here.x) * (there.z - here.z) - (ahead.z - here.z) * (there.x - here.x) > 0) right++; else left++
    }
    assert.ok(right >= 10 && right / (right + left) >= 0.95, `${line} ${id} 右 ${right} 左 ${left}`)
  }
})

test('开门侧：每条线核定、推定、未知几站和手抄的一样；推定的都写明是公开地图量得', (t) => {
  for (const { line, sides: [verified, inferred, unknown] } of ROWS) {
    assert.deepEqual(sideCounts(files.doors, network, line), { verified, inferred, unknown }, line)
    t.diagnostic(`${line}：核定 ${verified}，推定 ${inferred}，未知 ${unknown}`)
  }
  const rules = Object.values((files.doors as { lines: Record<string, { level: string; how?: string; note?: string }[]> }).lines).flat() // cityProblems 已核对
  for (const { how, note } of rules.filter(({ level }) => level === 'inferred')) assert.ok(how === 'map' && note?.includes('推定（公开地图量得）'))
})

test('大江户线是“6”字形，不是环线：都厅前停两次，两座站台各有编号，两次都开门；开门侧分站台写', () => {
  for (const { id, loop, stops, lengthM } of routesOf('oedo')) {
    const at = stops.flatMap(({ station }, i) => (city.nameOf(station) === '都厅前' ? [i] : []))
    assert.equal(loop, null, id)
    assert.deepEqual(at, id.startsWith('oedo-tochomae') ? [0, 28] : [10, 38], id)
    const [first, second] = at.map((i) => stops[i]?.m ?? NaN)
    assert.ok(Math.abs(Math.abs((second ?? NaN) - (first ?? NaN)) / 28_600 - 1) < 0.02, `${id} 绕一圈`)
    assert.ok(lengthM > 40_000)
    // 开门表：靠光丘那一头的站台开右，绕圈那一头的开左
    assert.deepEqual(at.map((i) => city.sideOf(id, stops[i]?.station ?? '')), id.startsWith('oedo-tochomae') ? ['left', 'right'] : ['right', 'left'], id)
    // 起点的门本来就开着，不算开过一次；中间那次和末一站都算
    assert.equal(city.ride(id).opened, stops.length - 1, id)
  }
  assert.deepEqual(pack.lines['oedo']?.twice?.map(({ station }) => station), ['都庁前'])
  assert.match(spoil((own) => { delete own.pack.lines.oedo.twice }), /oedo 的 stationOrder 的值不对/)
})

test('停车距离：每条线内核开出来的和手算差不到 1%', (t) => {
  for (const { line, topKmh, serviceMs2, emergencyMs2 } of ROWS) {
    const gap = city.brakeGap(routesOf(line)[0]?.id ?? assert.fail(line), { topKmh, serviceMs2, emergencyMs2 }, [topKmh, topKmh / 2], () => {})
    assert.ok(gap <= 0.01, `${line} 差 ${gap}`)
    t.diagnostic(`${line}：最多差 ${(gap * 100).toFixed(2)}%`)
  }
})

test('每条线两个方向自动开完，每站都停、停得准，两遍逐位相同', (t) => {
  for (const { id, stops, lengthM } of network.routes) {
    const first = city.ride(id)
    assert.deepEqual(city.ride(id), first, id)
    assert.equal(first.opened, stops.length - 1, id)
    assert.ok(first.worstM <= 0.5, `${id} 差 ${first.worstM}`)
    t.diagnostic(`${id}：${(lengthM / 1000).toFixed(1)} km，${(first.seconds / 60).toFixed(0)} 分，最快 ${first.topKmh.toFixed(0)} km/h，最大误差 ${first.worstM.toFixed(2)} m`)
  }
})

// W13 起三田线补了公开写明的弯道限速（日文条目：60、50、40），开门侧也注明了有没有佐证，旧哈希换成下面两个。
// 头一个不含限速，由补之前那一版（0a15696）的资料照同一算法算出：开门侧只比每站的侧、等级和来源
test('三田线除了限速都和以前一样：站、轨道、开门侧、站台、配车、供电', async () => {
  const own = lineFiles(files, 'mita'), of = (value: unknown) => value as Record<string, Record<string, unknown>> // 只取来算哈希，不看里面是什么
  const { lines, stations, routes, tracks } = own.network as CityNetwork, { mita } = (own.pack as CityPack).lines
  const { caps: _caps, sectionLimits: _said, ...facts } = mita ?? assert.fail('没有三田线')
  const doors = (of(own.doors).lines?.mita as { side: unknown; level: string; source: string; routes: string[]; stations: string[] }[]).flatMap(({ side, level, source, routes: runs, stations: at }) => runs.flatMap((run) => at.map((station) => [run, station, side, level, source].join(' ')))).sort()
  const kept = { pack: facts, lines, stations, routes: routes.map((route) => ({ ...route, tracks: route.tracks.map((index) => tracks[index]) })), doors, forms: of(own.forms).lines, fleets: of(own.fleets).fleets, power: of(own.power).lines }
  assert.equal(await contentHash(kept), '1ecdb8a03c3d3f2de4be305461a4777eea4553e5b89f5beee5b9e5b63cbf9a9a')
  assert.equal(await contentHash({ caps: _caps, limits: (own.limits as LimitPack).routes }), '8da66d40eb86b53aa534c13df535849ce15a59c194642665e56806f7bacaab5a')
})

type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (edit: (own: Loose) => void): string => { const own = structuredClone(files) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }
test('换乘站在各线的名字、位置、开通日期不一致就报错', () => {
  assert.deepEqual(cityProblems(files), [])
  assert.equal(pack.transfers?.length, network.nameGroups.length)
  const groupOf = (own: Loose, name: string): Loose => own.network.nameGroups.find((group: Loose) => group.name === name), entryOf = (own: Loose, name: string): Loose => own.pack.transfers.find((item: Loose) => item.name === name)
  const stationOf = (own: Loose, line: string, name: string): Loose => own.network.stations.find((station: Loose) => station.line === line && station.name.zh === name)
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['英文名不同', /换乘站 日比谷 在各线的英文名不同/, (own) => { stationOf(own, 'hibiya', '日比谷').name.en = 'Hibiya Park' }],
    ['位置隔太远', /换乘站 日比谷 在各线的位置相距 900 m/, (own) => { groupOf(own, '日比谷').spreadM = 900 }],
    ['开通日期对不上', /换乘站 日比谷 的 hibiya 开通日期，站表写 1964-08-29，另一份写 1964-08-30/, (own) => { entryOf(own, '日比谷').opened.hibiya = '1964-08-30' }],
    ['没另找资料', /换乘站 日比谷 没有另找资料核对开通日期/, ({ pack: own }) => { own.transfers = own.transfers.filter((item: Loose) => item.name !== '日比谷') }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil(edit), wanted, name)
})
