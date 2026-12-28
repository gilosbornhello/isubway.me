import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ownedSections, placesIn } from '../../src/app/handbook-sections.ts'
import { EMPTY_JOURNAL } from '../../src/app/journal.ts'
import { parseJournal } from '../../src/app/journal-store.ts'
import { progressOf } from '../../src/app/passport.ts'
import { cityProblems, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { doorOf, doorSourceOf, stationFormOf } from '../../src/line/metro-doors.ts'
import { dwellsOf } from '../../src/line/metro-dwell.ts'
import { servicesOf } from '../../src/line/metro-fleet.ts'
import { disputesNow, interchangesNow, splitGroups, splitsNow, transferProblems, transferSourceOf, type InterchangeRow, type TransferFile } from '../../src/line/metro-transfers.ts'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroStation, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createStationFacts } from '../../src/line/station-facts.ts'
import { text } from '../../src/ui/text.zh.ts'
import { buildCityNetwork, splitStation, type CitySourceFile } from '../../tools/city-network.ts'
import { readCity, readFiles } from '../../tools/city-packs.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const fromDisk = (url: string) => Promise.resolve(JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as unknown)
const files = readFiles('tokyo'), network = files.network as ShanghaiNetwork, linked = read('tokyo/metro-transfers.json') as TransferFile // 由 data:check 核对
const plain = createShanghaiRoutes(network), routes = createShanghaiRoutes(network, linked.interchanges)
const linesAt = (own: typeof routes, station: string): string[] => [...new Set(own.transfersAt(station).map(({ line }) => line))]

test('赤坂见附能换到永田町的三条线，同名的在前；不给换乘资料就和以前一样只认同名站', () => {
  assert.deepEqual(linesAt(plain, 'ginza/akasaka-mitsuke'), ['ginza', 'marunouchi'])
  assert.deepEqual(linesAt(routes, 'ginza/akasaka-mitsuke'), ['ginza', 'marunouchi', 'yurakucho', 'hanzomon', 'namboku'])
  const before = plain.transfersAt('ginza/akasaka-mitsuke'), after = routes.transfersAt('ginza/akasaka-mitsuke')
  assert.deepEqual(after.slice(0, before.length), before)
  assert.ok(after.slice(before.length).every(({ walk, station }) => walk === 'inside' && station.endsWith('/nagatacho')))
  // 反过来也换得到
  assert.ok(linesAt(routes, 'hanzomon/nagatacho').includes('ginza'))
})
test('停站按能换几条线分档，要出站的不算', () => {
  const [open, lone] = ['yurakucho/yurakucho', 'yurakucho/yurakucho'].map((station, i) => dwellsOf(i === 0 ? routes : plain, [station], 'shanghai')[0])
  assert.equal(open, lone)
  assert.ok(linesAt(routes, 'yurakucho/yurakucho').length > 1)
  assert.deepEqual([dwellsOf(plain, ['ginza/tameike-sanno'], 'shanghai'), dwellsOf(routes, ['ginza/tameike-sanno'], 'shanghai')], [[40], [50]])
})
test('换乘资料写错的早报：没有这座站、本来就是一座、漏带同名的线、写重、太远、没有来源', () => {
  assert.deepEqual(transferProblems(linked, network), [])
  const [first] = linked.interchanges
  assert.ok(first)
  const spoil = (edit: Partial<InterchangeRow>, more: readonly InterchangeRow[] = []): string => transferProblems({ sources: linked.sources, interchanges: [{ ...first, ...edit }, ...more] }, network).join()
  assert.match(spoil({ stations: ['ginza/nowhere', 'mita/hibiya'] }), /没有车站 ginza\/nowhere/)
  assert.match(spoil({ stations: ['mita/hibiya', 'hibiya/hibiya', 'chiyoda/hibiya'] }), /本来就是同一座站/)
  assert.match(spoil({ stations: first.stations.slice(1) }), /没有带全/)
  assert.match(spoil({}, [first]), /写重了/)
  assert.match(spoil({ stations: ['ginza/shibuya', 'ginza/asakusa'] }), /超过 700 m/)
  assert.match(spoil({ spreadM: 1 }), /相距写 1 m/)
  assert.match(spoil({ source: 'x' }), /没有来源 x/)
  assert.match(spoil({ note: ' ' }), /没有写怎么换/)
})
test('同名不通的照线拆开：编号不变，各算各的；线对不上就停', () => {
  const pack = files.pack as CityPack, source = readCity('tokyo', 'source/metro') as CitySourceFile, usual = buildCityNetwork(source, pack), old = pack.transfers?.find(({ name }) => name === '日比谷') ?? assert.fail()
  const { mita = null, hibiya = null, chiyoda = null } = old.opened
  const splits = [{ name: '日比谷', groups: [['mita'], ['hibiya', 'chiyoda']], source: old.source, note: '只在用例里假设不通' }]
  const split = { ...pack, splits, transfers: [...(pack.transfers ?? []).filter((item) => item !== old), { ...old, opened: { hibiya, chiyoda } }] }, built = buildCityNetwork(source, split)
  assert.deepEqual(built.stations, usual.stations)
  assert.deepEqual(built.nameGroups.filter(({ name }) => name === '日比谷').map(({ stations }) => [...stations].sort()), [['chiyoda/hibiya', 'hibiya/hibiya']])
  assert.deepEqual(linesAt(createShanghaiRoutes(built as unknown as ShanghaiNetwork), 'mita/hibiya'), ['mita'])
  const said = (own: CityPack) => cityProblems({ ...files, pack: own, network: { ...built, hash: network.hash } as CityNetwork } as CityFiles).filter((problem) => problem.includes('日比谷'))
  assert.deepEqual(said(split), [])
  assert.match(said({ ...split, transfers: [...split.transfers, { ...old, opened: { mita } }] }).join(), /日比谷 不是几条线共用的/)
  assert.match(said({ ...split, splits: [{ name: '日比谷', groups: [['mita'], ['hibiya', 'chiyoda']], source: 'x', note: '' }] }).join(), /拆开的 日比谷 没有来源/)
  // 两座都还有几条线的，各要一条核对
  const at = (line: string): MetroStation => ({ id: `${line}/a`, line, name: { zh: '甲', en: 'A' }, nameEnLevel: 'public', aliases: [] }), four = ['1', '2', '3', '4'].map(at)
  const cut = (groups: string[][]) => splitStation('甲', four, [{ name: '甲', groups, source: 'x', note: 'x' }])
  assert.deepEqual(cut([['1', '2'], ['3', '4']]).map(([, own]) => own.map(({ line }) => line)), [['1', '2'], ['3', '4']])
  for (const groups of [[['1', '2'], ['3']], [['1', '2'], ['2', '3', '4']], [['1', '2', '3', '4']]]) assert.throws(() => cut(groups), /拆开写的是/)
})
test('英文站名改对了，编号照旧', () => {
  for (const [city, id, en] of [['beijing', 'batong/guaanzhuang', 'Guanzhuang'], ['beijing', '10/fengtaizhan', 'Fengtai Railway Station'], ['beijing', '14/outer-yongdingmen', 'Yongdingmenwai'], ['guangzhou', 'f3/yayi-park-under-construction', 'Yayi Park'], ['guangzhou', '11/longkouxi', 'Longkou West'], ['guangzhou', 'gf/nangui-road', 'Nangui Lu']] as const) {
    assert.equal((read(`${city}/network.json`) as ShanghaiNetwork).stations.find((station) => station.id === id)?.name.en, en, id)
  }
  const pack = readCity('beijing', 'pack') as CityPack, source = readCity('beijing', 'source/metro') as CitySourceFile, [first] = pack.renames ?? []
  assert.ok(first)
  assert.throws(() => buildCityNetwork(source, { ...pack, renames: [{ ...first, from: 'Guan Zhuang' }] }), /现在不叫 Guan Zhuang/)
})

const doors = { doorOf, doorSourceOf, stationFormOf, servicesOf }
test('车站介绍：站名不同的另起一条，写明到哪座站、怎么走、出自哪里', () => {
  const own = read('shanghai/network.json') as ShanghaiNetwork, facts = createStationFacts({ whole: { network: own, doors, linked: { interchanges: interchangesNow(), sourceOf: transferSourceOf } }, written: [] })
  const [only, ...rest] = facts.cardOf('14/south-pudong-road').facts.transfers
  assert.deepEqual([rest.length, only?.value, only?.level], [0, ['2'], 'public'])
  assert.match(only?.note ?? '', /同名的另一座站，相距约 642 m，要出站走过去/)
  assert.match(only?.source?.url ?? '', /oldid=93028843/)
  const tokyo = createStationFacts({ whole: { network: network, doors: { ...doors, doorOf: () => ({ side: null, level: 'unknown', source: null, note: null, why: 'absent' }), stationFormOf: () => null, servicesOf: () => [] }, linked: { interchanges: linked.interchanges, sourceOf: (key) => linked.sources[key] ?? null } }, written: [] })
  const both = tokyo.cardOf('ginza/akasaka-mitsuke').facts.transfers
  assert.deepEqual(both.map(({ scope, value }) => [scope, value]), [['到永田町', ['yurakucho', 'hanzomon', 'namboku']], ['同名站', ['marunouchi']]])
})
test('界面写出那边叫什么，要出站的说出站', () => {
  assert.equal(text.atlas.transferVia('半藏门线', '永田町', false), '半藏门线（永田町）')
  assert.equal(text.atlas.transferVia('9 号线', '红岭南', true), '9 号线（出站到红岭南）')
})
test('到过几站按站数：同名连通的几条线算一座，隔得远的同名站各算各的，线网里没有的不数', () => {
  const own = read('shanghai/network.json') as ShanghaiNetwork
  assert.equal(placesIn(own, ['1/xujiahui', '9/xujiahui', '11/xujiahui']), 1)
  assert.equal(placesIn(own, ['2/south-pudong-road', '14/south-pudong-road', '1/nowhere']), 2)
  assert.ok(placesIn(own, own.stations.map(({ id }) => id)) < own.stations.length)
})

test('上海四座同名站要出站才能换：拆开后写明出站，站内能换的照旧，线网文件和哈希不动', async () => {
  const raw = read('shanghai/network.json') as ShanghaiNetwork, own = await loadNetwork(fromDisk), all = createShanghaiRoutes(own, interchangesNow())
  const wayOf = (station: string) => Object.fromEntries(all.transfersAt(station).filter((other) => other.station !== station).map(({ line, walk }) => [line, walk ?? 'same']))
  assert.deepEqual([wayOf('1/shanghai-railway-station'), wayOf('3/shanghai-railway-station')], [{ 3: 'outside', 4: 'outside' }, { 1: 'outside', 4: 'same' }])
  assert.deepEqual([wayOf('2/west-nanjing-road'), wayOf('12/west-nanjing-road')], [{ 12: 'outside', 13: 'outside' }, { 2: 'outside', 13: 'outside' }])
  assert.deepEqual([wayOf('7/changqing-road'), wayOf('14/caoyang-road'), wayOf('11/caoyang-road')], [{ 13: 'outside' }, { 3: 'outside', 4: 'outside', 11: 'outside' }, { 3: 'same', 4: 'same', 14: 'outside' }])
  // 站内通道 2010 年就有，不能跟着拆；虹桥2号航站楼往市区方向能同台换，也不拆
  assert.deepEqual([wayOf('9/yishan-road'), wayOf('2/hongqiao-airport-terminal-2')], [{ 3: 'same', 4: 'same' }, { 10: 'same', airport: 'same' }])
  // 市域机场线后来加开，站和交路接在最后，中春路、景洪路因此多了两组同名站
  assert.deepEqual([own.hash, own.stations.slice(0, raw.stations.length), own.routes.slice(0, raw.routes.length)], [raw.hash, raw.stations, raw.routes])
  assert.ok([...own.stations.slice(raw.stations.length), ...own.routes.slice(raw.routes.length)].every(({ line }) => line === 'airport'))
  assert.equal(own.nameGroups.length, raw.nameGroups.length - 2 + 2)
  // 换乘的人不在这个站台上挤，停站按站内能换的线数算
  const before = createShanghaiRoutes(raw), at = ['2/west-nanjing-road', '1/shanghai-railway-station', '11/caoyang-road', '9/yishan-road'], lone = dwellsOf(all, ['1/hengshan-road'], 'shanghai')[0]
  assert.deepEqual(dwellsOf(all, at, 'shanghai').slice(0, 2), [lone, lone])
  assert.deepEqual(dwellsOf(all, at, 'shanghai').slice(2), dwellsOf(before, at, 'shanghai').slice(2))
  assert.equal(placesIn(own, ['3/caoyang-road', '11/caoyang-road', '14/caoyang-road']), 2)
})
test('上海拆站写错的早报：没有这座站、线对不上、没有来源、没写怎么出站', () => {
  const raw = read('shanghai/network.json') as ShanghaiNetwork, own = read('shanghai/metro-transfers.json') as TransferFile, splits = splitsNow(), [first] = splits, cut = splitGroups(raw, splits)
  assert.ok(first)
  assert.deepEqual(transferProblems(own, cut), [])
  assert.throws(() => splitGroups(raw, [{ ...first, name: '浦东南路' }]), /浦东南路 不是几条线共用的站/)
  assert.throws(() => splitGroups(raw, [{ ...first, groups: [['1'], ['3']] }]), /拆开写的是/)
  assert.match(transferProblems({ ...own, splits: [{ ...first, source: 'x' }] }, cut).join(), /拆开的 上海火车站 没有来源 x/)
  assert.match(transferProblems({ ...own, interchanges: own.interchanges.filter(({ stations }) => !stations.includes('1/shanghai-railway-station')) }, cut).join(), /上海火车站 没有写怎么出站换乘/)
  // 忘了拆就报：线网里还是一座
  assert.match(transferProblems(own, raw).join(), /本来就是同一座站/)
})
test('上海车站介绍：要出站的写明出站，和站内能换的分成两条', async () => {
  const own = await loadNetwork(fromDisk), facts = createStationFacts({ whole: { network: own, doors, linked: { interchanges: interchangesNow(), sourceOf: transferSourceOf } }, written: [] })
  const said = facts.cardOf('11/caoyang-road').facts.transfers
  assert.deepEqual(said.map(({ value, level }) => [value, level]).sort(), [[['14'], 'public'], [['3', '4'], 'inferred']])
  assert.match(said.find(({ level }) => level === 'public')?.note ?? '', /要出站走过去/)
})

test('莫斯科：阿尔巴特、斯摩棱斯克的 3 号线和 4、4А 不互换；和中央环线一律要出站；没有直接通道的两对不写', () => {
  const own = readCity('moscow', 'network') as ShanghaiNetwork, { interchanges, sources } = read('moscow/metro-transfers.json') as TransferFile, all = createShanghaiRoutes(own, interchanges)
  assert.deepEqual(transferProblems({ interchanges, sources }, own), [])
  assert.deepEqual(['3/smolenskaya', '4/smolenskaya', '4a/arbatskaya'].map((id) => linesAt(all, id).sort()), [['3'], ['4', '4a'], ['4', '4a']])
  assert.deepEqual(linesAt(all, '3/arbatskaya').sort(), ['1', '3', '4', '4a', '9'])
  assert.deepEqual([linesAt(all, '9/borovitskaya').sort(), linesAt(all, '1/okhotny-ryad').sort()], [['1', '3', '9'], ['1', '2']])
  for (const { stations, walk } of interchanges) assert.equal(walk === 'outside', stations.some((id) => id.startsWith('mcc/')), stations.join())
})
test('虹桥2号航站楼：介绍里两种说法各占一条、各有来源，仍照站内能换算；别的站没有这几条', async () => {
  const own = await loadNetwork(fromDisk), facts = createStationFacts({ whole: { network: own, doors, linked: { interchanges: interchangesNow(), disputes: disputesNow(), sourceOf: transferSourceOf } }, written: [] })
  for (const [id, other] of [['2/hongqiao-airport-terminal-2', '10'], ['10/hongqiao-airport-terminal-2', '2']] as const) {
    const said = facts.cardOf(id).facts.transfers.filter(({ level }) => level === 'public')
    assert.deepEqual(said.map(({ scope, value }) => [scope, value]), [['官方名单', [other]], ['站条目', [other]]])
    assert.match(said[0]?.note ?? '', /要出站/)
    assert.match(said[1]?.note ?? '', /往市区方向.*同台换乘，不用出站；其他方向要出站/)
    assert.equal(new Set(said.map(({ source }) => source?.url)).size, 2)
    assert.ok(said.every(({ source, checked }) => source !== null && checked !== null))
  }
  assert.ok(facts.cardOf('1/xujiahui').facts.transfers.every(({ scope }) => scope !== '官方名单'))
  // 写错的早报
  const file = read('shanghai/metro-transfers.json') as TransferFile, [first] = disputesNow()
  assert.ok(first)
  const spoil = (edit: Partial<typeof first>): string => transferProblems({ ...file, disputes: [{ ...first, ...edit }] }, splitGroups(read('shanghai/network.json') as ShanghaiNetwork, splitsNow())).join() // 资料照线网包核对，和 data:check 一样；后来加开的线自己带换乘
  assert.equal(spoil({}), '')
  assert.match(spoil({ stations: ['2/hongqiao-airport-terminal-2', '10/xujiahui'] }), /要正好是同名连通的那几座站/)
  assert.match(spoil({ claims: first.claims.slice(0, 1) }), /至少写两种/)
  assert.match(spoil({ claims: first.claims.map((claim) => ({ ...claim, source: 'x' })) }), /没有来源 x/)
})
test('旧存档：四座站拆开以后，到过的站数、点亮的区间和盖章都不倒退', async () => {
  const raw = read('shanghai/network.json') as ShanghaiNetwork, own = await loadNetwork(fromDisk), sections = ownedSections(own.routes)
  const names = new Set(splitsNow().map(({ name }) => name)), split = own.stations.filter(({ name }) => names.has(name.zh)).map(({ id }) => id)
  assert.equal(names.size, 4)
  assert.equal(split.length, 12)
  // 四座站的每一种到过法，都带上一座没拆的换乘站和一个线网里没有的旧编号
  for (let mask = 0; mask < 2 ** split.length; mask += 1) {
    const been = ['1/xujiahui', '9/xujiahui', '1/old-name', ...split.filter((_, i) => (mask >> i) % 2 === 1)], before = placesIn(raw, been), after = placesIn(own, been)
    if (after < before) assert.fail(`${been.join('、')}：${before} 站变成 ${after} 站`)
  }
  assert.deepEqual([placesIn(raw, ['1/shanghai-railway-station']), placesIn(own, ['1/shanghai-railway-station'])], [1, 1])
  assert.deepEqual([placesIn(raw, ['2/west-nanjing-road', '12/west-nanjing-road', '13/west-nanjing-road']), placesIn(own, ['2/west-nanjing-road', '12/west-nanjing-road', '13/west-nanjing-road'])], [1, 3])
  // 从存储里读旧的一份：经过这四座站的区间全点亮，一次一条线
  for (const line of ['1', '2', '3', '7', '11', '12', '13', '14']) {
    const lit = Object.fromEntries(sections.filter((section) => section.line === line).map(({ id }) => [id, 1])), stations = Object.fromEntries(split.filter((id) => id.startsWith(`${line}/`)).map((id) => [id, 2]))
    const saved = JSON.stringify({ ...EMPTY_JOURNAL, lit, stations, lines: { [line]: { stop: { errorM: 0.1, station: '1' }, gap: null, trip: null } } }), loaded = parseJournal(JSON.parse(saved))
    assert.deepEqual([loaded.lit, loaded.stations], [lit, stations])
    // 磁浮和市域机场线是后来加开的，只在新的线网里有，旧存档里一段都没点亮
    const now = progressOf(loaded, own)
    assert.deepEqual(now.filter((one) => one.line !== 'maglev' && one.line !== 'airport'), progressOf(loaded, raw))
    assert.deepEqual(now.filter((one) => one.line === 'maglev' || one.line === 'airport').map(({ line: added, left, sections: all }) => [added, left, all]), [['maglev', 1, 1], ['airport', 6, 6]])
    assert.equal(progressOf(loaded, own).find((one) => one.line === line)?.kind, 'own')
  }
})
