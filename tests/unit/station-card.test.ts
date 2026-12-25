import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { doorOf, doorSourceOf, stationFormOf } from '../../src/line/metro-doors.ts'
import { servicesOf } from '../../src/line/metro-fleet.ts'
import type { StationPack } from '../../src/line/schema.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { allCardProblems, MOST_WORDS, stationProblems, wordsOf } from '../../src/line/station-facts-check.ts'
import { unpackResearch, type ResearchPack } from '../../src/line/station-facts-load.ts'
import { createStationFacts, mergeFacts, writtenStations, type CardFact } from '../../src/line/station-facts.ts'
import { formOf } from '../../src/line/station-form.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { stationText } from '../../src/ui/text.stations.zh.ts'
import { formatResearch, packResearch, readResearch, RESEARCH_FILE } from '../../tools/station-research.ts'

// 车站卡的资料：没有来源的过不了，三站和线路包、docs/03 一致，523 个分线站都拼得出一张卡。

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const network: ShanghaiNetwork = read('shanghai/network.json'), pack: StationPack = read('stations/cn-shanghai-1.json'), rawStyles = read('shanghai/metro-stations.json')
const known = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
const slim: ResearchPack = read('stations/research.json')
const styles = { factOf: createStationStyles(rawStyles).factOf, checked: rawStyles.accessed as string }
const facts = createStationFacts({ whole: { network, doors: { doorOf, doorSourceOf, stationFormOf, servicesOf } }, styles, written: [writtenStations(pack), unpackResearch(slim)] })
const lineStations = network.lines.flatMap(({ stations }) => stations)

test('三站资料合格；去掉来源、日期、等级，写成假未知、冒充公开、超字数，每一样都查得出', () => {
  assert.deepEqual(stationProblems(pack, known), [])
  type Loose = { sources: Record<string, unknown>; stations: { id: string; lead: Record<string, unknown>; facts: Record<string, Record<string, unknown>> }[] }
  const spoil = (change: (data: Loose) => void): string => { const copy = structuredClone(pack) as unknown as Loose; change(copy); return stationProblems(copy, known).join('\n') }
  const first = (data: Loose) => data.stations[0] ?? assert.fail(), opened = (data: Loose) => first(data).facts.opened ?? assert.fail()
  assert.match(spoil((data) => { delete opened(data).source }), /1\/xujiahui 的 opened：没有来源/)
  assert.match(spoil((data) => { opened(data).source = 'nobody' }), /来源 nobody 没有登记/)
  assert.match(spoil((data) => { delete opened(data).checked }), /没有核对日期/)
  assert.match(spoil((data) => { opened(data).level = 'sure' }), /等级 sure 不认得/)
  assert.match(spoil((data) => { opened(data).value = null }), /未知要写 null/)
  assert.match(spoil((data) => { opened(data).value = '九三年' }), /值 "九三年" 不对/)
  assert.match(spoil((data) => { opened(data).source = 'design' }), /不能标公开/)
  assert.match(spoil((data) => { delete (first(data).facts.platformLengthM ?? {}).note }), /推定要写理由/)
  assert.match(spoil((data) => { delete first(data).lead.source }), /一句话：没有来源/)
  assert.match(spoil((data) => { first(data).lead.value = '长'.repeat(MOST_WORDS + 1) }), /超过 180/)
  assert.match(spoil((data) => { first(data).id = '1/nowhere' }), /没有车站 1\/nowhere/)
  assert.match(spoil((data) => { data.sources.osm = { title: 'x' } }), /来源 osm 缺 url/)
  for (const station of pack.stations) assert.ok(wordsOf(station) > 0 && wordsOf(station) <= MOST_WORDS)
})

test('三站与线路包、docs/03 一致：日期、站台、开门侧、里程、换乘相同，站层和深度仍是未知', () => {
  const doc = readFileSync(new URL('../../docs/03-资料与证据.md', import.meta.url), 'utf8')
  assert.match(doc, /公开里程 \| 10957 \/ 12430 \/ 13586 m \| public/)
  assert.match(doc, /站台有效长 \| 186 m \| inferred/)
  assert.match(doc, /车站深度、站层 \| 未知/)
  const { stations } = read('lines/cn-shanghai-1/line.json') as { stations: { id: string; name: { zh: string; en: string }; [key: string]: unknown }[] }
  assert.deepEqual(pack.stations.map(({ id }) => id), stations.map(({ id }) => `1/${id}`))
  for (const own of stations) {
    const card = facts.cardOf(`1/${own.id}`), only = (field: keyof typeof card.facts) => { const [fact, ...more] = card.facts[field]; assert.equal(more.length, 0, field); return fact ?? assert.fail(field) }
    assert.deepEqual([card.name, card.nameEn.value], [own.name, own.name.en])
    for (const field of ['opened', 'platformType', 'doorSide', 'centreM', 'lines', 'depthM', 'platformDoors'] as const) {
      const wanted = own[field] as { value: unknown; level: string }
      assert.deepEqual([only(field).value, only(field).level], [wanted.value, wanted.level], `${own.id} ${field}`)
    }
    assert.deepEqual(only('transfers').value, (own.lines as { value: string[] }).value.filter((line) => line !== '1'))
    assert.deepEqual([only('floors').level, only('platformLengthM').value, only('platformLengthM').level], ['unknown', 186, 'inferred'])
  }
})

test('19 条线 523 个分线站每张卡都齐：每项至少一条，知道的都有来源和日期', () => {
  assert.equal(lineStations.length, 523)
  assert.deepEqual(allCardProblems(facts, lineStations), [])
  const card = facts.cardOf('4/baoshan-road')
  assert.deepEqual(card.facts.doorSide.map(({ scope, value }) => [scope, value]).sort(), [['内圈', 'right'], ['外圈', 'left']])
  const [opened] = card.facts.opened
  assert.deepEqual([opened?.value, opened && stationText.level(opened)], ['2005-12-31', '公开二手'])
  // 站表只写了 1 号线，地图上还有 3 号线：两条都在
  assert.deepEqual(facts.cardOf('4/shanghai-railway-station').facts.transfers.map(({ value, level }) => [value, level]), [[['1'], 'public'], [['1', '3'], 'inferred']])
  assert.deepEqual([card.facts.transfers[0]?.value, card.facts.transfers[0]?.level], [['3'], 'inferred'])
  // 16 号线两端：有的开法知道，有的不知道，都要写出来
  const dishui = facts.cardOf('16/dishui-lake').facts.doorSide
  assert.ok(dishui.some(({ value }) => value === null) && dishui.some(({ value }) => value !== null) && dishui.every(({ scope }) => scope !== null))
  assert.equal(facts.cardOf('9/jinji-road').facts.lines[0]?.source?.url.includes('shio.gov.cn'), true)
})

test('没有线网也能给三站的卡，别的站说没有', () => {
  const small = createStationFacts({ written: [writtenStations(pack)] })
  assert.equal(small.cardOf('1/hengshan-road').facts.opened[0]?.value, '1995-04-10')
  assert.deepEqual([small.has('1/hengshan-road'), small.has('2/lujiazui')], [true, false])
  assert.throws(() => small.cardOf('2/lujiazui'), /没有车站/)
})

test('开门侧逐站逐方向和 metro-doors 一致；一个方向公开、另一个方向推定，两条都在', () => {
  for (const { id: route, loop, stops } of network.routes) for (const { station } of stops) {
    const nameOf = (id: string | undefined) => known.get(id ?? '') ?? '', toward = loop ? (loop === 'inner' ? '内圈' : '外圈') : `${nameOf(stops[0]?.station)} → ${nameOf(stops.at(-1)?.station)}`
    const services = servicesOf(route).filter((own) => own.stops.includes(station))
    for (const { id, name } of services.length > 0 ? services : [{ id: 'all' as const, name: '' }]) {
      const { side, level } = doorOf(route, station, id), rows = facts.cardOf(station).facts.doorSide.filter(({ scope }) => scope === null || scope === toward || scope === `${toward}，${name}`)
      assert.ok(rows.some((fact) => fact.value === side && fact.level === level), `${station} ${toward} ${name}`)
    }
  }
  assert.deepEqual(facts.cardOf('3/north-jiangyang-road').facts.doorSide.map(({ scope, value, level }) => [scope, value, level]), [['上海南站 → 江杨北路', 'left', 'public'], ['江杨北路 → 上海南站', 'right', 'inferred']])
})

test('后来查到的：填上未知，压过推定，说法不同就并列，相同只留一条', () => {
  const fact = (value: CardFact['value'], level: CardFact['level'], title: string): CardFact => ({ field: 'platformType', scope: null, value, level, note: null, source: { title, publisher: null, url: 'https://example.org', caveat: '', published: null }, checked: '2026-12-24' })
  const values = (...lists: CardFact[][]) => mergeFacts('platformType', lists).map(({ value, source }) => [value, source?.title])
  assert.deepEqual(values([fact('island', 'public', '甲')], [fact('side', 'inferred', '推')]), [['island', '甲']])
  assert.deepEqual(values([fact('island', 'public', '甲')], [fact('island', 'public', '乙')]), [['island', '甲']])
  assert.deepEqual(values([fact('island', 'public', '甲')], [fact('side', 'public', '乙')]), [['island', '甲'], ['side', '乙']])
  assert.deepEqual(values([{ ...fact(null, 'unknown', ''), source: null }], [fact('side', 'public', '乙')]), [['side', '乙']])
})

test('逐站资料的精简版和原件一致，每站都有启用日期；站台形式只从 formOf 来，和开门侧一样不另存', () => {
  assert.equal(readFileSync(RESEARCH_FILE, 'utf8'), formatResearch(packResearch(readResearch())))
  for (const id of lineStations) {
    const { opened, platformType } = facts.cardOf(id).facts, { form, source } = formOf(id)
    assert.ok(opened[0]?.value, `${id} 没有启用日期`)
    assert.ok(form !== 'unknown' && source !== null && platformType.some(({ value }) => value === form), `${id} 的站台形式`)
  }
  assert.ok(Object.values(slim.stations).flat().every(({ field }) => field !== 'doorSide' && field !== 'platformType'))
  assert.equal(formOf('nowhere').form, 'unknown')
})
