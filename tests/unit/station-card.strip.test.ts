import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Line } from '../../src/line/schema.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { researchStations } from '../../tools/station-research.ts'
import { stripOfLine, stripOfRoute } from '../../src/line/station-facts-strip.ts'
import { stripWords } from '../../src/ui/provenance.ts'
import { formatSources, readPacks, sourceListOf, SOURCES_FILE } from '../../tools/station-sources.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const line: Line = read('lines/cn-shanghai-1/line.json'), network: ShanghaiNetwork = read('shanghai/network.json'), routes = createShanghaiRoutes(network)

test('三站的资料条照线路包：里程公开，限速、坡度、半径推定，数和包里对得上', () => {
  const at = (m: number, code = 80) => { const reading = stripOfLine(line, m, code); return { words: stripWords(reading), levels: [reading.mileageM.level, reading.limitKmh.level, reading.gradient.level, reading.bend.level] } }
  assert.deepEqual(at(11051.21), { words: { mileage: 'K11+051', limit: '80 km/h', gradient: '平坡', bend: '进出弯，右弯 500 m' }, levels: ['public', 'inferred', 'inferred', 'inferred'] })
  assert.deepEqual([at(11300).words.gradient, at(12000).words.gradient, at(12000).words.bend], ['下坡 3.0‰', '上坡 3.0‰', '直线'])
  assert.deepEqual([at(12700, 65).words.bend, at(13300, 65).words.bend, at(13300, 65).words.limit], ['左弯 539 m', '右弯 323 m', '65 km/h'])
})

test('全网的资料条：坡度总是未知，限速没有人给就是未知，给了照给的等级；44 条交路从头到尾都算得出', () => {
  const route = routes.route('4-inner'), plain = stripOfRoute(route, route.lengthM + 500)
  assert.deepEqual([plain.limitKmh, plain.gradient, plain.mileageM.level], [{ value: null, level: 'unknown' }, { value: null, level: 'unknown' }, 'inferred'])
  assert.equal(stripWords(plain).limit, '未知')
  assert.deepEqual(stripOfRoute(route, 900, () => ({ kmh: 60, level: 'inferred' })).limitKmh, { value: 60, level: 'inferred' })
  const lines = new Set(network.lines.map(({ id }) => id)), own = network.routes.filter((item) => lines.has(item.line))
  assert.equal(own.length, 44)
  for (const { id } of own) {
    const geometry = routes.route(id)
    for (let m = 0; m <= geometry.lengthM; m += 400) {
      const { mileageM, bend } = stripOfRoute(geometry, m)
      assert.ok(Number.isFinite(mileageM.value) && bend.value && (bend.value.radiusM === null || (bend.value.radiusM >= 50 && bend.value.radiusM <= 3000)), `${id} ${m}`)
    }
  }
})

test('逐站查来的资料：几种写法都认，没有来源、等级、日期或认不出的值只丢那一条并报出来', () => {
  const source = { title: '某站开通公告', publisher: '某局', url: 'https://example.org/a', published: '2000-06-11', accessed: '2026-12-24', scope: '只说这一站' }
  const { stations, problems } = researchStations({
    sources: { a: source },
    stations: { '2/lujiazui': { opened: { value: '2000-06-11', level: '公开二手', source: 'a' }, platformType: { value: '岛式', level: 'public', ...source }, structure: { value: '地下', level: '公开一手', source: 'a' }, depthM: { value: null, level: '未知' }, floors: { value: '地下三层', level: '公开' } } },
    lines: { 9: { stations: [{ id: '9/caolu', transfers: { value: ['14 号线'], level: '推定', source: 'a', note: '规划' }, opened: { value: '前年', level: '公开', source: 'a' }, power: { value: '接触网' } }] } },
  })
  const [lujiazui, caolu] = stations
  assert.deepEqual(lujiazui?.facts.map(({ field, value, level, hand, source: own, checked }) => [field, value, level, hand, own?.title, checked]), [
    ['opened', '2000-06-11', 'public', 'second', '某站开通公告', '2026-12-24'], ['platformType', 'island', 'public', undefined, '某站开通公告', '2026-12-24'], ['structure', 'underground', 'public', 'first', '某站开通公告', '2026-12-24'],
  ])
  assert.deepEqual(caolu?.facts.map(({ field, value, level }) => [field, value, level]), [['transfers', ['14'], 'inferred']])
  assert.deepEqual(problems, ['2/lujiazui 的 floors：没有来源', '9/caolu 的 opened：值 "前年" 不认得'])
})

test('一行一站的资料：值换成本站写法，说明留原文；开门侧、站台形式和在建的线不收', () => {
  const { stations, problems } = researchStations({
    accessed: '2026-12-24', sources: { wiki: { title: '11号线', url: 'https://example.org/11', accessed: '2026-12-24' } },
    lines: { 11: { facts: [], stations: [
      { id: '11/huaqiao', name: '花桥', structure: '高架', form: '高架三层侧式', doorsInLineTable: '左侧', opened: '2013年10月16日', transfer: '苏州地铁11号线', level: '公开二手', sources: ['wiki'] },
      { id: '11/a', structure: '地下', form: '地下二层一岛一侧式', doorsInLineTable: '左侧（甲方向）；右侧（乙方向）', opened: '2010年4月', transfer: '4号线   19号线（在建）', level: '公开二手', sources: ['wiki'] },
      { id: '11/c', kmM: '4395', opened: '1993年5月28日（原址）； 2004年10月30日（现址）', form: '高架二层岛式；（未来为一岛一侧式）', doorWiki: '外圈左侧，内圈右侧', transfers: '在建：21号线', level: '公开二手', source: 'wiki' },
      { id: '11/d', kmM: '0', opened: '很久以前', doorWiki: '右侧', transfers: null, level: '公开二手', source: 'wiki' },
      { id: '11/b', transfer: '—', level: '公开二手', sources: ['没登记'] },
    ] } },
  })
  assert.deepEqual(stations.map(({ id, facts }) => [id, ...facts.map(({ field, value, source }) => [field, value, source?.title])]), [
    ['11/huaqiao', ['opened', '2013-10-16', '11号线'], ['structure', 'elevated', '11号线']],
    ['11/a', ['opened', '2010-04', '11号线'], ['structure', 'underground', '11号线'], ['transfers', ['4'], '11号线']],
    ['11/c', ['opened', '2004-10-30', '11号线'], ['transfers', [], '11号线'], ['centreM', 4395, '11号线']],
  ])
  assert.match(stations[1]?.facts.at(-1)?.note ?? '', /19号线（在建）/)
  assert.deepEqual(problems, ['11/b 的 transfers：没有来源'])
})

test('来源总表：每份资料登记的来源都在，发布日期和查阅日期不混，和生成的文件一致', () => {
  const packs = readPacks(), list = sourceListOf(packs)
  assert.equal(readFileSync(SOURCES_FILE, 'utf8'), formatSources(list))
  assert.match(list.attribution, /OpenStreetMap/)
  assert.match(list.copyrightUrl, /openstreetmap\.org\/copyright/)
  const urls = new Set(list.sources.map(({ url }) => url))
  for (const path of ['lines/cn-shanghai-1/line.json', 'shanghai/network.json', 'shanghai/city.json', 'shanghai/metro-doors.json', 'shanghai/metro-fleets.json', 'shanghai/metro-stations.json', 'shanghai/minpu-bridge.json']) {
    for (const { url } of Object.values(read(path).sources as Record<string, { url: string }>)) assert.ok(urls.has(url), `${path} ${url}`)
  }
  const ginkgo = list.sources.find(({ title }) => title === '汶水路站外的银杏')
  assert.deepEqual([ginkgo?.published, ginkgo?.checked], ['2024-12-12', undefined])
  // 几份资料登记同一条来源，先读到的没写查阅日期，用后面的补上，已有的不改
  const same = { title: '甲', url: 'https://example.org/a' }
  assert.deepEqual(sourceListOf([{ file: 'x.json', data: { a: { ...same, date: '2014' } } }, { file: 'y.json', data: { a: { ...same, published: '2015', checked: '2026-12-24' } } }]).sources, [{ ...same, checked: '2026-12-24', published: '2014', used: ['x', 'y'] }])
  assert.ok(list.sources.every(({ used, title }) => used.length > 0 && title !== ''))
})
