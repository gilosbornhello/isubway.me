import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { evenAt, flowAt, reachOf, type Flowing } from '../../src/core/metro-traffic.ts'
import { resetCity, type CityFile } from '../../src/line/city-facts.ts'
import { doorOf } from '../../src/line/metro-doors.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { planTraffic, serviceOf, zonesOf, type Traffic } from '../../src/line/metro-traffic.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { berthOf, createRoutePath } from '../../src/world/exterior.ts'
import { mateBreaks, SIGHT_M, withMate } from '../../src/world/exterior-path.ts'
import { readRise } from '../../tools/city-rise.ts'

// G3 补：别的城市的班次间隔怎么读；两股道是同一股、上下叠着的地方，对向车整列都不进去。
afterEach(() => resetCity())
const AM = 8 * 3600, FLAT = 11 * 3600
function visit(city: string, traffic?: unknown, more: Partial<Record<CityFile, unknown>> = {}) {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  const files = Object.fromEntries((['metro-cabs', 'metro-doors', 'metro-fleets', 'metro-forms', 'metro-limits', 'metro-power'] as const).flatMap((name): [CityFile, unknown][] => (existsSync(url(name)) ? [[name, read(name)]] : [])))
  resetCity({ id: city, files: { ...files, ...(traffic !== undefined && { 'metro-traffic': traffic }), ...more } })
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city))
  const plan = (id: string, clockS: number, breaks?: ReturnType<typeof mateBreaks>): Traffic => { const route = routes.route(id); return planTraffic({ routes, route, plan: { stations: route.info.stops.map(({ station }) => station) }, clockS, departS: clockS + 30, seed: 5, breaks }) }
  const pathOf = (id: string) => { const route = routes.route(id), back = routes.route(route.info.opposite); return withMate(createRoutePath(route, heights.along(id), berthOf(shapeOf(fleetOf(id))), route.info.stops.map(({ station }) => ({ side: doorOf(id, station).side }))), route, back, heights.along(back.id)) }
  return { network, routes, plan, pathOf }
}
const OUT = '1-xilang-to-guangzhou-east-railway-station', BACK = '1-guangzhou-east-railway-station-to-xilang'
const bare = (station: string) => station.slice(station.indexOf('/') + 1)
/** 广州 1 号线分三段，中间一段的早高峰照给的写 */
function guangzhou(am: unknown, more: object = {}) {
  const stops = visit('guangzhou').routes.route(OUT).info.stops.map(({ station }) => bare(station)), [a = '', b = '', c = '', d = ''] = [stops[0], stops[5], stops[10], stops.at(-1)]
  const zone = (from: string, to: string, own: unknown) => ({ between: [from, to], am: own, flat: 300, pm: 200, other: 400 })
  return visit('guangzhou', { lines: { 1: { hours: [7, 9, 17, 19], level: 'derived', zones: [zone(a, b, 240), zone(b, c, am), zone(c, d, 240)], ...more } } })
}
/** 一小时里在第 from 到第 to 站之间看见过几趟。两头各 400 m 不算，收车的车开到站外 380 m 才撤 */
function seen({ flows }: Traffic, clockS: number, from: number, to: number): number {
  const ids = new Set<string>()
  flows.forEach(({ options }, i) => { const { stopsM } = options.run; for (let s = 0; s < 3600; s += 20) for (const { x, id } of flowAt(options, clockS + s)) if (x > (stopsM[from] ?? 0) + 400 && x < (stopsM[to] ?? 0) - 400) ids.add(`${i} ${id}`) })
  return ids.size
}

test('没有这份文件、这条线写在 unknown 里：整条线用示意，写明未查', () => {
  for (const own of [visit('guangzhou'), visit('guangzhou', { lines: {}, unknown: { 1: '没查到' } })]) {
    const { basis, isPatched, headwayS } = own.plan(OUT, AM)
    assert.deepEqual([basis, isPatched, headwayS], ['unknown', false, 180])
  }
})

test('null 是没查到：只有那一格换成示意，别的格照用，另外标出来', () => {
  const { plan, routes } = guangzhou(null), { zones, basis, guessed } = zonesOf(routes.route(OUT), AM)
  // 示意的数早高峰是 180，旁边查到的是 240，照 240
  assert.deepEqual(zones.map(({ headwayS }) => headwayS), [240, 240, 240])
  assert.deepEqual([basis, guessed], ['derived', [5]])
  assert.deepEqual([plan(OUT, AM).basis, plan(OUT, AM).isPatched], ['derived', true])
  // 平峰那一格查到了，不标
  assert.equal(plan(OUT, FLAT).isPatched, false)
})

test('0 是查到了没有车：不出车，不换成示意；只有一个方向是 0，另一个方向照开', () => {
  const { plan, routes } = guangzhou([200, 0]), out = plan(OUT, AM), back = plan(BACK, AM), count = routes.route(OUT).info.stops.length
  assert.deepEqual(zonesOf(routes.route(OUT), AM).zones.map(({ headwayS }) => headwayS), [240, 200, 240])
  assert.deepEqual(zonesOf(routes.route(BACK), AM).zones.map(({ headwayS }) => headwayS), [240, 240])
  assert.ok(!out.isPatched && !back.isPatched)
  // 往外开时看到的对向车是往回的：中间那一段一趟也没有，两头各开各的
  assert.equal(out.flows.length, 2)
  assert.equal(seen(out, AM, count - 11, count - 6), 0)
  assert.ok(seen(out, AM, 0, count - 11) >= 10 && seen(out, AM, count - 6, count - 1) >= 10)
  assert.ok(seen(back, AM, 5, 10) >= 14)
  for (const { flows } of [out, back]) for (const { options } of flows) for (let s = 0; s < 3000; s += 50) for (const { x, v, door } of flowAt(options, AM + s)) assert.ok([x, v, door].every(Number.isFinite))
})

test('整条线这个方向都是 0：对向一趟也没有；自己这个方向是 0，前车也没有', () => {
  const stops = visit('guangzhou').routes.route(OUT).info.stops, zones = [{ between: [bare(stops[0]?.station ?? ''), bare(stops.at(-1)?.station ?? '')], am: [200, 0], flat: 300, pm: 200, other: 0 }]
  const { plan } = visit('guangzhou', { lines: { 1: { hours: [7, 9, 17, 19], level: 'public', zones } } })
  assert.deepEqual([plan(OUT, AM).flows.length, plan(OUT, AM).headwayS, plan(OUT, AM).basis], [0, 200, 'official'])
  assert.deepEqual([plan(BACK, AM).flows.length, plan(BACK, AM).headwayS, plan(BACK, AM).isPatched], [1, 0, false])
  assert.deepEqual([plan(OUT, 21 * 3600).flows.length, plan(OUT, 21 * 3600).headwayS], [0, 0])
})

test('首末班车：过了末班就不再从起点开；通宵的不限', () => {
  const at = (trains: object[]) => { const { plan, routes } = guangzhou(200, { trains }); return { out: plan(OUT, FLAT), limit: serviceOf(routes.route(BACK)) } }
  const stops = visit('guangzhou').routes.route(OUT).info.stops.map(({ station }) => bare(station)), way = { from: stops.at(-1), to: stops[0] }
  const last = at([{ ...way, first: '06:00', last: '11:10' }]), whole = at([{ ...way, allDay: true }])
  assert.deepEqual([last.limit, whole.limit], [{ firstS: 21600, lastS: 40200 }, undefined])
  const ids = (t: Traffic, s: number): Flowing[] => t.flows.flatMap(({ options }) => flowAt(options, s))
  assert.ok(ids(last.out, FLAT).length > 3)
  assert.equal(ids(last.out, FLAT + 9000).length, 0)
  assert.ok(ids(whole.out, FLAT + 9000).length > 3)
  assert.equal(at([{ ...way, first: '18:00', last: '24:30' }]).out.flows.flatMap(({ options }) => flowAt(options, 87000)).length > 0, true, '过半夜照样有')
})

const zone = (from: string, to: string, am: unknown, flat: unknown = 300, pm: unknown = 200, other: unknown = 400) => ({ between: [from, to], am, flat, pm, other }), HOURS = [7, 9, 17, 19]
const gaps = (plan: Traffic): number[][] => plan.flows.flatMap(({ options: { zones } }) => zones.map(({ from, to, headwayS }) => [from, to, Math.round(headwayS)]))

test('曼谷蓝线在塔帕停两次：各段照停站先后接着往后找，后一次不盖掉前一次', () => {
  const { routes } = visit('bangkok', { lines: { blue: { hours: HOURS, level: 'derived', kind: 'average', zones: [zone('lak-song', 'tha-phra', [300, 310]), zone('tha-phra', 'sukhumvit', [275, 260]), zone('sukhumvit', 'tha-phra', [225, 230])] } } })
  const out = routes.route('blue-lak-song-to-tha-phra'), back = routes.route(out.info.opposite), at = (route: typeof out, name: string) => route.info.stops.flatMap(({ station }, i) => (station === `blue/${name}` ? [i] : [])), last = out.info.stops.length - 1
  const [first = -1, second = -1, ...rest] = at(out, 'tha-phra'), [middle = -1] = at(out, 'sukhumvit')
  assert.deepEqual([at(out, 'lak-song'), second, rest, first < middle && middle < last], [[0], last, [], true])
  assert.deepEqual(zonesOf(out, AM).zones, [{ from: 0, to: first, headwayS: 300 }, { from: first, to: middle, headwayS: 275 }, { from: middle, to: last, headwayS: 225 }])
  assert.deepEqual(zonesOf(back, AM).zones, [{ from: 0, to: last - middle, headwayS: 230 }, { from: last - middle, to: last - first, headwayS: 260 }, { from: last - first, to: last, headwayS: 310 }])
})

const readTraffic = (city: string) => JSON.parse(readFileSync(new URL(`../../data/${city}/metro-traffic.json`, import.meta.url), 'utf8')) as { readonly lines: Readonly<Record<string, { readonly zones: readonly { readonly between: readonly [string, string] }[]; readonly trains?: readonly { readonly from: string; readonly to: string }[] }>> }

test('大江户线的真资料：绕一圈再到光丘，都厅前两座站台编号不同，各段间隔没有落错、没有漏掉', () => {
  const { routes } = visit('tokyo', readTraffic('tokyo')), out = routes.route('oedo-tochomae-to-hikarigaoka'), back = routes.route(out.info.opposite)
  const spans = (route: typeof out, clockS: number) => { const { zones, guessed } = zonesOf(route, clockS); return [zones.map(({ from, to, headwayS }) => [bare(route.info.stops[from]?.station ?? ''), bare(route.info.stops[to]?.station ?? ''), headwayS]), guessed] }
  assert.deepEqual(spans(out, AM), [[['tochomae', 'kiyosumi-shirakawa', 275], ['kiyosumi-shirakawa', 'hikarigaoka', 225]], []])
  assert.deepEqual(spans(back, AM), [[['hikarigaoka', 'kiyosumi-shirakawa', 230], ['kiyosumi-shirakawa', 'tochomae', 260]], []])
  assert.deepEqual(spans(back, 22 * 3600), [[['hikarigaoka', 'kiyosumi-shirakawa', 365], ['kiyosumi-shirakawa', 'tochomae', 410]], []])
  // 由头到尾接得上，第二次停的都厅前在后一段里
  const { zones } = zonesOf(out, AM), again = out.info.stops.findIndex(({ station }) => station === 'oedo/tochomae-2')
  assert.deepEqual([zones[0]?.from, zones[0]?.to === zones[1]?.from, zones[1]?.to], [0, true, out.info.stops.length - 1])
  assert.ok(again > (zones[1]?.from ?? Infinity) && again < (zones[1]?.to ?? 0))
  assert.deepEqual([serviceOf(out)?.firstS, serviceOf(back)?.firstS], [(5 * 60 + 8) * 60, 5 * 3600])
})

test('十三座城的班次文件：每个站名、每一段的两头，在这条线的交路里都找得到', () => {
  const wrong: string[] = []
  for (const city of ['bangkok', 'beijing', 'guangzhou', 'hongkong', 'kualalumpur', 'london', 'moscow', 'newyork', 'osaka', 'shanghai', 'shenzhen', 'singapore', 'tokyo']) {
    const { routes } = JSON.parse(readFileSync(new URL(`../../data/${city}/network.json`, import.meta.url), 'utf8')) as ShanghaiNetwork
    for (const [line, { zones, trains = [] }] of Object.entries(readTraffic(city).lines)) {
      const own = routes.filter((route) => route.line === line), names = own.map(({ stops }) => stops.map(({ station }) => bare(station)))
      // 环线不写站名，写内圈、外圈
      const has = (a: string, b: string) => (own.some(({ loop }) => loop) && a === 'inner' && b === 'outer') || names.some((all) => all.includes(a) && all.lastIndexOf(b) > all.indexOf(a))
      for (const { between: [a, b] } of zones) if (!has(a, b)) wrong.push(`${city} ${line} ${a} 到 ${b}`)
      for (const { from, to } of trains) if (!own.some(({ loop }) => loop === from) && !names.some((all) => all.includes(from) && all.includes(to))) wrong.push(`${city} ${line} 首末班 ${from} 到 ${to}`)
    }
  }
  assert.deepEqual(wrong, [])
})

test('资料写的是最密时的间隔：排车放宽两成，另报原来的数；不比平峰还稀；mixed 只管早晚高峰', () => {
  const read = (more: object, clockS: number) => { const { routes, plan } = guangzhou(200, more), { zones } = zonesOf(routes.route(OUT), clockS); return [zones.map(({ headwayS }) => headwayS), plan(OUT, clockS).leastS] }
  assert.deepEqual(read({ kind: 'average' }, AM), [[240, 200, 240], null])
  assert.deepEqual(read({ kind: 'mixed' }, AM), [[288, 240, 288], 240])
  assert.deepEqual(read({ kind: 'mixed' }, FLAT), [[300, 300, 300], null])
  assert.deepEqual(read({ kind: 'least' }, FLAT), [[360, 360, 360], 300])
  assert.deepEqual(guangzhou(280, { kind: 'mixed' }).plan(BACK, AM).flows[0]?.options.zones[1]?.headwayS, 300)
})

test('示意的数不比查到的还密', () => {
  const stops = visit('guangzhou').routes.route(OUT).info.stops.map(({ station }) => bare(station)), [a = '', b = '', c = ''] = [stops[0], stops[5], stops.at(-1)]
  const { routes } = visit('guangzhou', { lines: { 1: { hours: HOURS, level: 'secondary', kind: 'average', zones: [zone(a, b, 600, null, 540, null), zone(b, c, null, 420, null, null)] } } }), at = (clockS: number) => zonesOf(routes.route(OUT), clockS).zones.map(({ headwayS }) => headwayS)
  assert.deepEqual(at(AM), [600, 600])
  assert.deepEqual(at(FLAT), [600, 420])
})

test('共轨：车一样的合在一起排，车不一样的不画、记下来，已经算过的和只是上下叠着的不加', () => {
  const line = (from: string, to: string, am: number, more: object = {}) => ({ hours: HOURS, level: 'derived', kind: 'average', zones: [zone(from, to, am)], ...more })
  const lines = { 2: line('wakefield-241-st', 'flatbush-av-brooklyn-college', 400), 3: line('harlem-148-st', 'new-lots-av-new-lots', 400), 4: line('woodlawn', 'crown-hts-utica-av', 300), 5: line('eastchester-dyre-av', 'flatbush-av-brooklyn-college', 600), 6: line('pelham-bay-park', 'brooklyn-bridge-city-hall', 200) }
  const four = visit('newyork', { lines }).plan('4-woodlawn-to-crown-hts-utica-av', AM)
  // 5 号线和 4 号线一样的车：共轨的一段一小时 12 + 6 趟。6 号线在另一层，不算
  assert.deepEqual([four.joined, four.undrawn], [['5'], []])
  assert.deepEqual([...new Set(gaps(four).map(([, , s]) => s))].sort(), [200, 300])
  const three = visit('newyork', { lines }).plan('3-harlem-148-st-to-new-lots-av-new-lots', AM)
  assert.deepEqual([three.joined, [...three.undrawn].sort(), gaps(three)], [[], ['2', '5'], [[0, 33, 400]]])
  const known = visit('newyork', { lines: { ...lines, 4: { ...lines[4], merged: ['5'] } } }).plan('4-woodlawn-to-crown-hts-utica-av', AM)
  assert.deepEqual([known.joined, known.undrawn, gaps(known)], [[], [], [[0, 27, 300]]])
  // 5 号线没查到间隔：不拿示意的数加进来
  const unread = visit('newyork', { lines: { 4: lines[4] } }).plan('4-woodlawn-to-crown-hts-utica-av', AM)
  assert.deepEqual([unread.joined, unread.undrawn, gaps(unread)], [[], ['5'], [[0, 27, 300]]])
})

test('共轨的车一不一样照画出来的算：型号名不同、尺寸车头一样就合在一起；宽、门数或车头差了就不画', () => {
  const line = (from: string, to: string, am: number) => ({ hours: HOURS, level: 'derived', kind: 'average', zones: [zone(from, to, am)] }), traffic = { lines: { 4: line('woodlawn', 'crown-hts-utica-av', 300), 5: line('eastchester-dyre-av', 'flatbush-av-brooklyn-college', 600) } }
  type Facts = Record<string, Record<string, { value: unknown }>>
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../data/newyork/${name}.json`, import.meta.url), 'utf8')) as { readonly fleets: Facts; readonly lines: Facts }, id = '4-woodlawn-to-crown-hts-utica-av'
  const types = read('metro-fleets').fleets
  assert.notEqual(types['4-r142a']?.['type']?.value, types['5-r142']?.['type']?.value)
  const drawnWith = (key: string, value: unknown): boolean => {
    const fleets = read('metro-fleets'), cabs = read('metro-cabs'), own = key === 'front' ? cabs.lines['5'] : fleets.fleets['5-r142']
    if (!own?.[key]) return assert.fail(key)
    own[key].value = value
    const { joined, undrawn } = visit('newyork', traffic, { 'metro-fleets': fleets, 'metro-cabs': cabs }).plan(id, AM)
    assert.deepEqual([...joined, ...undrawn], ['5'])
    return joined.length === 1
  }
  assert.deepEqual([drawnWith('type', 'R142'), drawnWith('widthM', 2.68), drawnWith('doorsPerCar', 4), drawnWith('cars', 8), drawnWith('front', 'slant')], [true, false, false, false, false])
})

test('合在一起排的车各写各的线号：只写它走过的每一段都有的线，几条线的车都看得到，同一趟不变', () => {
  const met = new Map<string, Set<string>>()
  for (const city of ['shenzhen', 'newyork', 'tokyo', 'beijing', 'guangzhou', 'moscow']) {
    const { network, routes, plan } = visit(city, readTraffic(city))
    for (const { id, line } of network.routes) for (const clockS of [AM, FLAT]) {
      const { flows: [flow], joined } = plan(id, clockS)
      if (!flow) continue
      const seenLines = met.get(`${city} ${line}`) ?? new Set<string>()
      for (let n = 0; n < 60; n++) {
        const own = flow.lineOf(n), { from, to } = reachOf(flow.options.zones, n)
        assert.equal(flow.lineOf(n), own)
        seenLines.add(own)
        if (own === line) continue
        // 别的线的车，走过的每一段中点上都要有它的轨道
        const theirs = network.routes.filter((other) => other.line === own).map((other) => routes.route(other.id)), { stops } = flow.route.info
        for (let at = from; at < to; at++) {
          const { x, z } = flow.route.poseAt(((stops[at]?.m ?? 0) * 0.6 + (stops[at + 1]?.m ?? 0) * 0.4))
          assert.ok(theirs.some((other) => other.project(x, z).offsetM < 0.5), `${city} ${id} 第 ${n} 趟写着 ${own}，第 ${at} 段上没有它`)
        }
      }
      if (joined.length === 0 && flow.options.zones.length === 1) assert.ok(seenLines.has(line))
      met.set(`${city} ${line}`, seenLines)
    }
  }
  assert.deepEqual([[...met.get('newyork 4') ?? []].sort(), [...met.get('newyork 5') ?? []].sort()], [['4', '5'], ['4', '5']])
})

test('十二座城的班次文件都读得进来：早高峰每条交路的对向车不重叠，数都算得出', () => {
  for (const city of ['bangkok', 'beijing', 'guangzhou', 'hongkong', 'kualalumpur', 'london', 'moscow', 'newyork', 'osaka', 'shenzhen', 'singapore', 'tokyo']) {
    const { network, plan } = visit(city, JSON.parse(readFileSync(new URL(`../../data/${city}/metro-traffic.json`, import.meta.url), 'utf8')))
    let known = 0
    for (const { id } of network.routes) {
      const { basis, flows } = plan(id, AM)
      if (basis !== 'unknown') known++
      for (const { route, options } of flows) for (let s = 0; s < 600; s += 60) flowAt(options, AM + s).forEach(({ x }, i, all) => {
        const next = all[i + 1]
        assert.ok(Number.isFinite(x) && (!next || next.x - x > fleetOf(route.id).lengthM), `${city} ${id} ${s}：${x} 和 ${next?.x}`)
      })
    }
    assert.ok(known > network.routes.length / 4, `${city} 只有 ${known} 条交路有数`)
  }
})

/** 对向车从头看到尾：看得见的时候，整列都不在同一股的那段里；没有一下子跳走的 */
function watchOne(city: string, id: string): { readonly shown: number; readonly cut: ReturnType<typeof mateBreaks> } {
  const { plan, routes, pathOf } = visit(city), route = routes.route(id), back = routes.route(route.info.opposite), path = pathOf(id), trainM = fleetOf(back.id).lengthM, cut = mateBreaks(path, route, back, trainM), { mate } = path
  const flow = plan(id, FLAT, cut).flows[0] ?? assert.fail(), last = new Map<number, Flowing>()
  let shown = 0
  for (let s = 0; s < 4000; s += 1) for (const own of flowAt(flow.options, FLAT + s)) {
    const before = last.get(own.id)
    if (before && (before.shown ?? 1) > 0.6 && (own.shown ?? 1) > 0.6) assert.ok(own.x - before.x < 40 && own.x >= before.x - 1e-6, `${id} ${s}：${before.x} 跳到 ${own.x}`)
    last.set(own.id, own)
    if ((own.shown ?? 1) === 0) continue
    for (let by = 0; by <= trainM; by += trainM / 4) {
      const m = mate?.ownOf(own.x - by, 0) ?? null, one = m === null ? null : mate?.oneAt(m)
      if (m === null || m < 0 || m > route.lengthM || path.groundY - path.frame.at(m).y > SIGHT_M) continue
      shown++
      assert.ok(!one, `${city} ${id} ${s} 秒：车在 ${m.toFixed(0)}，同一股是 ${one?.fromM} 到 ${one?.toM}`)
    }
  }
  return { shown, cut }
}
test('同一股的一段对向车不进去：单线终点、叠着的半路、跨好几站的', () => {
  for (const [city, id] of [['guangzhou', OUT], ['guangzhou', BACK], ['moscow', '4-kuntsevskaya-to-aleksandrovsky-sad'], ['moscow', '4-aleksandrovsky-sad-to-kuntsevskaya'], ['beijing', 'xijiao-bagou-to-fragrant-hills'], ['beijing', 's1-pingguoyuan-to-shichang'], ['beijing', 's1-shichang-to-pingguoyuan'], ['newyork', '7x-flushing-main-st-to-34-st-hudson-yards'], ['newyork', '3-new-lots-av-new-lots-to-harlem-148-st'], ['tokyo', 'chiyoda-yoyogi-uehara-to-kita-ayase'], ['tokyo', 'chiyoda-kita-ayase-to-yoyogi-uehara']] as const) {
    const { shown, cut } = watchOne(city, id)
    assert.ok(cut.size > 0 && shown > 50, `${city} ${id}：${cut.size} 处，看见 ${shown} 次`)
  }
})

test('本线独走的一段最疏时，外面共轨的一段照样有别的线的车：5 号线和 2 号线共轨处两种号都看得到，次数照各自的间隔，也不撞上', () => {
  const { plan } = visit('newyork', readTraffic('newyork')), out = '5-flatbush-av-brooklyn-college-to-eastchester-dyre-av', { flows } = plan('5-eastchester-dyre-av-to-flatbush-av-brooklyn-college', AM), [main] = flows
  assert.ok(main && main.route.id === out)
  const { stops } = main.route.info, at = stops.findIndex(({ station }) => bare(station) === 'prospect-av-white-plains-rd'), m = ((stops[at]?.m ?? 0) + (stops[at + 1]?.m ?? 0)) / 2, trains = new Map<string, Set<string>>()
  assert.ok(at > 0)
  for (let s = 0; s < 14400; s += 5) {
    const near = flows.flatMap(({ options, lineOf }, i) => flowAt(options, AM + s).flatMap(({ x, id }) => (Math.abs(x - m) < 150 ? [{ x, line: lineOf(id), key: `${i} ${id}` }] : [])))
    assert.ok(near.length < 2, '一个区间里不会两趟叠着')
    for (const { line, key } of near) trains.set(line, (trains.get(line) ?? new Set()).add(key))
  }
  const [two = 0, five = 0] = ['2', '5'].map((line) => trains.get(line)?.size ?? 0)
  assert.ok(two > 0 && five > 0, `四小时里 2 号线 ${two} 趟，5 号线 ${five} 趟`)
  // 几小时里只有二三十趟，零头太大；次数对不对要看很多格
  const guest = flows.find(({ options: { fill, zones: [zone] } }) => fill && zone && at >= zone.from && at < zone.to) ?? assert.fail('没有补'), [zone] = guest.options.zones, { fill } = guest.options, cells = 40_000
  assert.ok(zone && fill)
  const least = Math.min(...fill.zones.map(({ headwayS }) => headwayS))
  let mine = 0, theirs = 0
  for (let n = 0; n < cells; n++) { const { from, to } = reachOf(fill.zones, n), u = evenAt(n); if (from < zone.to && to > zone.from) mine++; else if (u >= fill.low && u < fill.high) theirs++ }
  assert.deepEqual([guest.lineOf(0), Math.abs(least * cells / theirs / 520 - 1) < 0.01, Math.abs(least * cells / mine / 380 - 1) < 0.01], ['2', true, true], `2 号线 ${least * cells / theirs} 秒，5 号线 ${least * cells / mine} 秒`)
})

test('补进空格子里的车和原来的合起来看：纽约每条交路都不重叠，只写真在那一段上的线', () => {
  const { network, routes, plan } = visit('newyork', readTraffic('newyork'))
  let filled = 0
  for (const { id } of network.routes) {
    const { flows } = plan(id, AM), own = flows.filter(({ route }) => route === flows[0]?.route), route = own[0]?.route
    if (!route) continue
    const longM = fleetOf(route.id).lengthM, { stops } = route.info
    for (const { options: { fill, zones: [zone] }, lineOf } of own) if (fill && zone) {
      filled++
      const theirs = network.routes.filter(({ line }) => line === lineOf(0)).map((other) => routes.route(other.id))
      for (let at = zone.from; at < zone.to; at++) { const { x, z } = route.poseAt((stops[at]?.m ?? 0) * 0.6 + (stops[at + 1]?.m ?? 0) * 0.4); assert.ok(theirs.some((other) => other.project(x, z).offsetM < 0.5), `${id} 第 ${at} 段没有 ${lineOf(0)}`) }
    }
    for (let s = 0; s < 2400; s += 10) own.flatMap(({ options }) => flowAt(options, AM + s)).sort((a, b) => a.x - b.x).forEach(({ x, shown = 1 }, i, all) => {
      const before = all[i - 1]
      if (before && shown === 1 && (before.shown ?? 1) === 1) assert.ok(x - before.x > longM, `${id} ${s} 秒：${Math.round(before.x)} 和 ${Math.round(x)}`)
    })
  }
  assert.ok(filled > 0)
})
