import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { sourceGaps } from '../../src/line/city-pack.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { stripOfRoute } from '../../src/line/station-facts-strip.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { hillOn, onSpan, railOn, SPAN_HALF_M } from '../../src/line/span-bridges.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { resample } from '../../src/world/city-geometry.ts'
import { createTrackRoom, lowTracks } from '../../src/world/street-clear.ts'
import { createTrackHeights, HEIGHT_M } from '../../src/world/city-heights.ts'
import { createRoutePath, withMate } from '../../src/world/exterior-path.ts'
import { GRADE, MOST_GRADE, OVER_M, settle, type Link, type Node } from '../../src/world/track-settle.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { spanSourceOf } from '../../tools/span-bridges.ts'
import { cityOf as cityOfFiles, lineFiles } from '../helpers/city.ts'

// H1：九座城的轨道高低。坡不超过各线查到的上限，站台放平，写着地面的站不沉进槽里，桥底下的路过得去。
const CITIES = ['beijing', 'guangzhou', 'hangzhou', 'moscow', 'nanjing', 'newyork', 'shanghai', 'shenzhen', 'tokyo'] as const
const url = (city: string, name: string): URL => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = <T>(city: string, name: string): T => JSON.parse(readFileSync(url(city, name), 'utf8')) as T
/** 只有这几座露天站可以在路面以下：地图把站台那一段股道标成路堑（cutting=yes）。右边是 OpenStreetMap 的股道编号，两个方向都列，2026-12-25 取自 BBBike 的纽约城市包 */
const CUT_STATIONS: Readonly<Record<string, readonly number[]>> = {
  'b/church-av-brighton': [510874600, 510874601],
  'b/prospect-park': [344702816, 344702817],
  'n/18-av-sea-beach': [813334602, 813334603],
  'n/8-av-sea-beach': [103320573, 247960474],
  'n/avenue-u-sea-beach': [813334665, 813335190],
  'n/bay-pkwy-sea-beach': [379499862, 742225923],
  'n/fort-hamilton-pkwy-sea-beach': [813334580, 813334582],
  'n/kings-hwy-sea-beach': [813334654, 813334662],
  'n/new-utrecht-av': [247960475, 379500314],
  'q/beverley-rd': [813457092, 813457093],
  'q/cortelyou-rd': [813457099, 813457102],
  'q/prospect-park': [344702816, 344702817],
}
/** 另外这几座，地图把站台头上的街标成隧道，英文维基百科写明站台在路堑里。依据和改动的里程在 source/supplements/track-cuttings.json */
const CHECKED_STATIONS = ['b/newkirk-plaza', 'n/20-av-sea-beach', 'n/86-st-sea-beach', 'q/newkirk-plaza']
function visit(city: string) {
  const network = read<ShanghaiNetwork>(city, 'network'), rise = read<TrackRise>(city, 'track-rise')
  return { network, rise, routes: createShanghaiRoutes(network), heights: createTrackHeights(network, rise) }
}
const of = new Map(CITIES.map((city) => [city, visit(city)] as const)), cityOf = (city: (typeof CITIES)[number]) => of.get(city) ?? assert.fail(city)

/** 一条直线：每 25 m 一个点 */
function line(kinds: readonly Node['structures'][number][], overM: Readonly<Record<number, number>> = {}, flat: readonly number[] = []): number[] {
  const nodes = kinds.map((kind, i): Node => ({ structures: [kind], overM: overM[i] ?? -Infinity })), links = kinds.slice(1).map((_, i): Link => ({ a: i, b: i + 1, longM: flat.includes(i) ? 0 : 25 }))
  return settle(nodes, links, HEIGHT_M)
}
const many = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value)

test('规则：地面段离洞口够远就在地面上，坡只留必要的一截', () => {
  const ys = line([...many(20, 'underground' as const), ...many(40, 'surface' as const)])
  assert.ok((ys[21] ?? 0) < 0)
  // 洞口 −5.4 m 爬到 0.8 m 要 207 m，9 格以后就该平了
  for (const y of ys.slice(30)) assert.equal(y, HEIGHT_M.surface)
  ys.slice(1).forEach((y, i) => assert.ok(Math.abs(y - (ys[i] ?? y)) <= 25 * GRADE + 1e-9))
})
test('规则：短桥底下有路就抬到够净高，没有路不抬；站台上没有坡', () => {
  const kinds = [...many(30, 'surface' as const), 'elevated' as const, 'elevated' as const, ...many(30, 'surface' as const)]
  assert.ok((line(kinds, { 30: OVER_M.car })[30] ?? 0) >= OVER_M.car - 1e-9)
  const flat = line(kinds, { 30: OVER_M.car }, [20, 21, 22, 23])
  assert.equal(flat[20], flat[24])
})
test('同样的输入两次结果一样', () => {
  const { network, rise, heights } = cityOf('beijing'), again = createTrackHeights(network, rise)
  for (const { id, lengthM } of network.routes) { const a = heights.along(id), b = again.along(id); for (let m = 0; m < lengthM; m += 200) assert.equal(a(m), b(m)) }
})

/** 只有这几座过江大桥上的股道可以高过平常的高架，最高到桥的资料里写的数。按桥名和位置认，不按线路放开 */
const HIGH_BRIDGES: Readonly<Partial<Record<(typeof CITIES)[number], readonly string[]>>> = { newyork: ['威廉斯堡大桥', '曼哈顿大桥'] }
const highOf = (city: (typeof CITIES)[number]) => (spanSourceOf(city)?.bridges ?? []).filter(({ name }) => HIGH_BRIDGES[city]?.includes(name)), highIn = new Map(CITIES.map((city) => [city, highOf(city)] as const))
type Pose = { readonly x: number; readonly z: number; readonly structure: string }
/** 这一处的桥面照资料该多高；不在桥上是 null */
function deckAt(city: (typeof CITIES)[number], { x, z, structure }: Pose): { readonly y: number; readonly s: number; readonly bridge: string } | null {
  if (structure === 'underground') return null
  for (const { rail, name, ...own } of highIn.get(city) ?? []) { const { s, off } = onSpan(own, { x, z }); if (Math.abs(off) < SPAN_HALF_M && s >= rail.from[0] && s <= rail.to[0]) return { y: railOn(rail, s), s, bridge: name } }
  return null
}
/** 引桥接上平常高架的地方，坡顶抹圆会比两条坡的交点高这么一点 */
const FILLET_M = 0.2
/** 画面前后各 20 m 取平均，坡脚抹圆会多出来这么一点；两头往外 45 m 以内也有（取平均 20 m，加两点之间连直线的一截） */
const SAG_M = 0.06
/** 正线从正线上面过的几处也可以高过平常的高架，只到 source/supplements/track-levels.json 里写的数。按位置认，离那股轨道 4 m 以内才算 */
const levelSpots = new Map(CITIES.map((city) => {
  const { network, rise } = cityOf(city)
  return [city, (rise.levels ?? []).flatMap(([track, line]) => {
    let m = 0
    return resample(pathPoints(network.tracks[track]?.points ?? []), 1, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })).flatMap((p, i, all) => {
      const q = all[i - 1] ?? p
      m += Math.hypot(p.x - q.x, p.z - q.z)
      const k = line.findIndex(([atM]) => atM >= m), b = line[k], a = line[k - 1] ?? b
      return a && b && m >= (line[0]?.[0] ?? 0) ? [{ x: p.x, z: p.z, y: a[1] + (b[1] - a[1]) * (m - a[0]) / (b[0] - a[0] || 1) }] : []
    })
  }).filter(({ y }) => y >= HEIGHT_M.elevated)] as const
}))
const levelAt = (city: (typeof CITIES)[number], { x, z }: Pose): number => (levelSpots.get(city) ?? []).reduce((most, p) => {
  const offM = Math.abs(p.x - x) < 45 ? Math.hypot(p.x - x, p.z - z) : 45
  return offM < 4 ? Math.max(most, p.y + SAG_M) : offM < 45 ? Math.max(most, HEIGHT_M.elevated + SAG_M) : most
}, 0)
const capAt = (city: (typeof CITIES)[number], pose: Pose): number => Math.max(HEIGHT_M.elevated, deckAt(city, pose)?.y ?? 0, levelAt(city, pose)) + 1e-9 + (deckAt(city, pose) ? FILLET_M : 0)
/** 纽约有几处高过许可，桥上江心有几处比资料低 1 m 或更多 */
function wrongIn(heightAt: (id: string, m: number, pose: Pose) => number): { readonly high: number; readonly low: number; readonly seen: ReadonlySet<string> } {
  const { network, routes } = cityOf('newyork'), seen = new Set<string>()
  let high = 0, low = 0
  for (const { id } of network.routes) { const route = routes.route(id); for (let m = 0; m <= route.lengthM; m += 20) { const pose = route.poseAt(m), y = heightAt(id, m, pose), deck = deckAt('newyork', pose); if (y > capAt('newyork', pose)) high++; if (deck && deck.y > (deck.bridge === '曼哈顿大桥' ? 24 : 35)) { seen.add(deck.bridge); if (y <= deck.y - 1) low++ } } }
  return { high, low, seen }
}
test('两座大桥照资料那么高；反例：桥外抬到 12 m、江心低 1 m，都不过', () => {
  const { heights } = cityOf('newyork'), at = (id: string, m: number): number => heights.along(id)(m), good = wrongIn((id, m) => at(id, m))
  assert.deepEqual([good.high, good.low, [...good.seen].sort()], [0, 0, ['威廉斯堡大桥', '曼哈顿大桥'].sort()])
  assert.ok(wrongIn((id, m, pose) => (deckAt('newyork', pose) ? at(id, m) : 12)).high > 1000)
  assert.ok(wrongIn((id, m, pose) => { const deck = deckAt('newyork', pose); return deck ? deck.y - 1 : at(id, m) }).low > 50)
})

/** 只有这一座桥可以陡过本线的上限：露天 35‰，进了洞 40‰。СП 120.13330.2012 第 5.3.9、5.3.10 条，2026-12-25 取自 files.stroyinf.ru。那是新建线路的上限，这座是老桥，所以画多陡是推定，不是 1 号线的实际坡度 */
const STEEP_BRIDGE = { city: 'moscow', name: '卢日尼基两层大桥', openGrade: 0.035, caveGrade: 0.04 } as const
const steepBridge = spanSourceOf(STEEP_BRIDGE.city)?.bridges.find(({ name }) => name === STEEP_BRIDGE.name) ?? assert.fail('没有这座桥')
/** 在那座桥的资料范围里就给出位置，按桥名和位置认，不看是哪条线 */
function onSteep(city: string, pose: { readonly x: number; readonly z: number }): { readonly s: number; readonly off: number } | null {
  if (city !== STEEP_BRIDGE.city) return null
  const { rail } = steepBridge, at = onSpan(steepBridge, pose)
  return Math.abs(at.off) < SPAN_HALF_M && at.s >= rail.from[0] && at.s <= rail.to[0] ? at : null
}
const isCave = (s: number): boolean => s > (steepBridge.hill?.face ?? Infinity)
const gradeCapAt = (city: string, pose: { readonly x: number; readonly z: number }, most: number): number => { const at = onSteep(city, pose); return at ? Math.max(most, isCave(at.s) ? STEEP_BRIDGE.caveGrade : STEEP_BRIDGE.openGrade) : most }
test('只有麻雀山那座桥能陡过 30‰；反例：桥外 36‰、桥上洞外 36‰、洞里 41‰，都不过', () => {
  const { network, routes } = cityOf('moscow'), seen = { away: 0, open: 0, cave: 0 }
  for (const { id } of network.routes.filter(({ line }) => line === '1')) for (let m = 0; m <= routes.route(id).lengthM; m += 10) {
    const pose = routes.route(id).poseAt(m), at = onSteep('moscow', pose), cap = gradeCapAt('moscow', pose, GRADE), isIn = at !== null && isCave(at.s)
    seen[at === null ? 'away' : isIn ? 'cave' : 'open']++
    assert.equal(0.036 <= cap, isIn, `${id} ${m}`)
    assert.ok(0.041 > cap)
  }
  assert.ok(seen.away > 5000 && seen.open > 80 && seen.cave > 40, JSON.stringify(seen))
})

for (const city of CITIES) {
  test(`${city}：资料写了来源，对得上现在的线网`, () => {
    const { network, rise } = cityOf(city)
    assert.deepEqual([rise.schema, rise.network], ['itrain.city-track-rise/1', network.hash])
    assert.deepEqual(sourceGaps(`${city}/track-rise.json`, rise), [])
    for (const [track, atM, road] of rise.roads) assert.ok(network.tracks[track] && atM >= 0 && road in OVER_M)
    for (const [track, fromM, toM] of rise.waters) assert.ok(network.tracks[track]?.structure !== 'underground' && toM > fromM)
  })
  test(`${city}：处处不超过这条线查到的坡度，没查到的不超过 30‰，一律不过 40‰；不高过高架、不低过隧道`, () => {
    const { network, rise, routes, heights } = cityOf(city)
    for (const { id, line } of network.routes) {
      const most = Math.min(MOST_GRADE, (rise.grades?.[line] ?? GRADE * 1000) / 1000), at = heights.along(id), { lengthM } = routes.route(id)
      for (let m = 10; m <= lengthM; m += 10) {
        const y = at(m)
        assert.ok(Math.abs(y - at(m - 10)) / 10 <= Math.max(...[m - 10, m].map((end) => gradeCapAt(city, routes.route(id).poseAt(end), most))) + 1e-6, `${id} ${m} ${Math.abs(y - at(m - 10)) * 100}‰`)
        assert.ok(y <= capAt(city, routes.route(id).poseAt(m)) && y >= HEIGHT_M.underground - 1e-9, `${id} ${m} ${y}`)
      }
    }
  })
  test(`${city}：查到的坡度都写了来源，和画面用的一致`, () => {
    const file = read<{ sources: Record<string, unknown>; lines: Record<string, { value: number; source: string }> }>(city, 'source/supplements/track-grades'), used = cityOf(city).rise.grades ?? {}
    assert.deepEqual(sourceGaps(`${city}/track-grades.json`, file), [])
    for (const [line, permille] of Object.entries(used)) assert.equal(permille, file.lines[line]?.value)
    for (const { source } of Object.values(file.lines)) assert.ok(source in file.sources, source)
  })
  test(`${city}：资料没写地下的站都不在槽里，地图标成路堑、另有资料写明路堑的除外`, () => {
    const { network, routes, heights } = cityOf(city)
    const sunk = new Set(network.routes.flatMap(({ id, stops }) => stops.flatMap(({ station, m }) => (routes.route(id).poseAt(m).structure !== 'underground' && heights.along(id)(m) < 0 ? [station] : []))))
    assert.deepEqual([...sunk].sort(), city === 'newyork' ? [...Object.keys(CUT_STATIONS), ...CHECKED_STATIONS].sort() : [])
    if (city === 'newyork') assert.deepEqual(read<{ stations: { station: string }[] }>(city, 'source/supplements/track-cuttings').stations.map(({ station }) => station).sort(), CHECKED_STATIONS)
  })
  test(`${city}：写着地下的轨道不露出地面`, () => {
    const { network, routes, heights } = cityOf(city)
    for (const { id, tracks } of network.routes) tracks.forEach((track) => {
      if (network.tracks[track]?.structure !== 'underground') return
      const at = heights.along(id), fromM = heights.startOf(id, track)
      for (let m = fromM + 10; m < routes.route(id).lengthM && routes.route(id).poseAt(m).structure === 'underground'; m += 10) {
        // 麻雀山的洞开在示意山坡里：高过地面的一截，上面要有盖得住洞顶（轨面上 5 m）的土
        const cave = onSteep(city, routes.route(id).poseAt(m)), topM = cave && isCave(cave.s) ? hillOn(steepBridge, cave.s, cave.off) - 5 : 0
        assert.ok(at(m) <= Math.max(0.5, topM), `${id} ${m} ${at(m)}`)
      }
    })
  })
}
test('并排的两股道一样高：北京 13 号线上地一带一股写桥、一股没写', () => {
  const { network, routes, heights } = cityOf('beijing'), id = '13-xizhimen-to-dongzhimen', route = routes.route(id), back = routes.route(route.info.opposite)
  const { mate } = withMate(createRoutePath(route, heights.along(id)), route, back, heights.along(back.id)), own = heights.along(id), other = heights.along(back.id)
  let checked = 0
  for (let m = 0; m < route.lengthM; m += 20) {
    const offM = mate?.offsetAt(m) ?? null, there = mate?.thereOf(m) ?? null
    if (offM === null || there === null || Math.abs(offM) > 8 || own(m) < -5) continue
    checked++
    assert.ok(Math.abs(own(m) - other(there)) < 0.5, `${m} ${own(m)} ${other(there)}`)
  }
  assert.ok(checked > 1000)
})
test('C12、C13、C15：西郊线、安河桥北回到地面，望京西后面三座桥底下过得了车', () => {
  const { network, heights } = cityOf('beijing'), route = (line: string) => network.routes.find((own) => own.line === line) ?? assert.fail(line)
  for (const { m } of route('xijiao').stops) assert.ok(Math.abs(heights.along(route('xijiao').id)(m) - HEIGHT_M.surface) < 0.01)
  const line4 = route('4'), north = line4.stops.find(({ station }) => station.endsWith('/anheqiaobei')) ?? assert.fail('没有安河桥北')
  assert.ok(Math.abs(heights.along(line4.id)(north.m) - HEIGHT_M.surface) < 0.01)
  assert.ok(heights.waters(line4.id).some(({ fromM }) => Math.abs(fromM - north.m) < 200))
  const at13 = heights.along('13-xizhimen-to-dongzhimen')
  for (const m of [35_009, 35_162, 35_336]) assert.ok(at13(m) >= 6.6, `${m} ${at13(m)}`)
})
test('上海：两份资料说法相反的短桥不抬，莲花路、外环路、莘庄照地面站画', () => {
  const { network, rise, heights } = cityOf('shanghai')
  assert.equal(rise.held?.length, 18)
  for (const own of network.routes.filter(({ line }) => line === '1')) for (const { station, m } of own.stops) if (/\/(lianhua-road|waihuanlu|xinzhuang)$/.test(station)) assert.ok(heights.along(own.id)(m) < 3, `${station} ${heights.along(own.id)(m)}`)
})
test('上海洞口边的横路从隧道顶上过，路不再断开；坡在洞外才爬，站台不动，坡不变陡', (t) => {
  const { network, rise, heights } = cityOf('shanghai'), topped = rise.topped ?? assert.fail(), { topped: _, ...before } = rise, old = createTrackHeights(network, before)
  const lines = new Set<string>()
  let mostM = 0
  for (const { id, line, stops, tracks, lengthM } of network.routes) {
    const now = heights.along(id), was = old.along(id)
    for (const [track, atM] of topped) if (tracks.includes(track)) {
      const m = heights.startOf(id, track) + atM
      lines.add(line)
      assert.ok(now(m) < -5.2, `${id} ${m} 高 ${now(m)}`)
      mostM = Math.max(mostM, was(m) - now(m))
    }
    for (const { m } of stops) assert.ok(Math.abs(now(m) - was(m)) < 0.01, `${id} 的站动了`)
    for (let m = 0; m + 25 < lengthM; m += 25) if (Math.abs(now(m) - was(m)) > 0.05) assert.ok(Math.abs(now(m + 25) - now(m)) <= 25 * GRADE + 0.01, `${id} ${m}`)
  }
  for (const line of ['3', '8', '9', '16', '17']) assert.ok(lines.has(line), `${line} 号线没有`)
  // 9 号线松江新城北边的文翔路，两幅车行道从左到右都不碰轨道的地盘。原来是断的
  const across = [-7, 8].flatMap((z) => [-6, 0, 6].map((off) => ({ x: -20450.5, z: 17957.5 + z + off }))), cutBy = (own: typeof heights) => { const room = createTrackRoom(lowTracks(network, own)); return across.filter((at) => room.touches(at)).length }
  assert.ok(cutBy(old) > 0, '原来就没断，量错了地方')
  assert.equal(cutBy(heights), 0)
  t.diagnostic(`横路底下最多低了 ${mostM.toFixed(1)} 米`)
  assert.ok(mostM > 3, '原来就够深，量错了地方')
  // 桥底下原来过得了车的路，现在照样过得了
  for (const { id, tracks } of network.routes) for (const [track, atM, road] of rise.roads) if (tracks.includes(track)) {
    const m = heights.startOf(id, track) + atM, now = heights.along(id)(m), was = old.along(id)(m)
    if (was >= OVER_M[road] - 0.35) assert.ok(now >= OVER_M[road] - 0.35, `${id} ${m} 只有 ${now}`)
  }
})
test('没有这一份资料的城照原来的画法', () => {
  assert.deepEqual(createTrackHeights(cityOf('shanghai').network).waters('1-xinzhuang-to-fujin-road'), [])
})
test('麻雀山桥上的坡只是画面：停车距离仍等于平路上手算的，资料条上这一段坡度仍写未知', () => {
  const { network, routes } = cityOf('moscow'), city = cityOfFiles(lineFiles(readFiles('moscow'), '1'))
  for (const { id, stops } of network.routes.filter(({ line }) => line === '1')) {
    assert.ok(city.brakeGap(id, { topKmh: 80, serviceMs2: 1.1, emergencyMs2: 1.3 }, [80, 60, 40], () => {}) <= 0.01)
    const stop = stops.find(({ station }) => station === '1/vorobyovy-gory') ?? assert.fail(id)
    for (let m = stop.m - 500; m <= stop.m + 500; m += 20) assert.deepEqual(stripOfRoute(routes.route(id), m).gradient, { value: null, level: 'unknown' })
  }
})
