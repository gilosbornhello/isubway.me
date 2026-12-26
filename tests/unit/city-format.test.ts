import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, sourceGaps, type CityFiles } from '../../src/line/city-pack.ts'
import { readFiles } from '../../tools/city-packs.ts'

// docs/07 里各城共用的规则。拿广州和北京的资料改坏，看说不说得出错在哪里。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const spoil = (city: string, edit: (own: Loose) => void): string => { const own = structuredClone(readFiles(city)) as unknown as Loose; edit(own); return cityProblems(own as unknown as CityFiles).join('\n') }

test('坏资料说得出错在哪里：开通日期、并列的说法、站间距、电机、推定的理由', () => {
  const cases: readonly [string, string, RegExp, (own: Loose) => void][] = [
    ['漏一座站的开通日期', 'beijing', /郭公庄 没有写开通日期/, ({ pack }) => { pack.lines.fangshan.openings.splice(1, 1) }],
    ['一座站写了两次', 'beijing', /苏庄 写重了/, ({ pack }) => { pack.lines.fangshan.openings[1].stations.push('苏庄') }],
    ['没有这一天', 'beijing', /第 1 批开通 的值不对/, ({ pack }) => { pack.lines.fangshan.openings[0].value = '2010-02-30' }],
    ['没有这个月', 'beijing', /第 1 批开通 的值不对/, ({ pack }) => { pack.lines.fangshan.openings[0].value = '2010-13-01' }],
    ['只剩一种说法', 'guangzhou', /至少并列两种说法/, ({ pack }) => { pack.lines['4'].lengthKm.claims.length = 1 }],
    ['有定论还并列', 'guangzhou', /有定论就不并列/, ({ pack }) => { Object.assign(pack.lines['4'].lengthKm, { value: 60.03, level: 'public', hand: 'second' }) }],
    ['并列的说法没有来源', 'guangzhou', /并列的说法没有来源/, ({ pack }) => { pack.lines['4'].lengthKm.claims[0].source = 'nobody' }],
    ['几种说法都离得远', 'guangzhou', /公开里程 56.2、56.25 km/, ({ pack }) => { pack.lines['4'].lengthKm.claims.length = 2 }],
    ['站间距之和差太多', 'guangzhou', /首末站之间量得 58.36 km，站间距加起来 57.5 km/, ({ pack }) => { pack.lines['4'].stationsKm.value = 57.5 }],
    ['没有这种电机', 'guangzhou', /motor 值不对/, ({ fleets }) => { fleets.fleets['4-4l'].motor.value = 'steam' }],
    ['推定的数没写理由', 'guangzhou', /fullForceToKmh 没有写理由/, ({ fleets }) => { delete fleets.fleets['4-4l'].fullForceToKmh.note }],
  ]
  for (const [name, city, wanted, edit] of cases) assert.match(spoil(city, edit), wanted, name)
})

test('新字段改坏也说得出错在哪里：换算、超高、几个人、没做的、一度多少米', () => {
  const cases: readonly [string, RegExp, (own: Loose) => void][] = [
    ['换算错了', /maxSpeedKmh 和原值 55 mph 换算对不上/, ({ pack }) => { pack.lines.fangshan.maxSpeedKmh.raw = { value: 55, unit: 'mph' } }],
    ['拿长度的单位写速度', /maxSpeedKmh 的原单位不对/, ({ pack }) => { pack.lines.fangshan.maxSpeedKmh.raw = { value: 100, unit: 'ft' } }],
    ['车上的数换算错了', /startAccelMs2 和原值 2.5 mph\/s 换算对不上/, ({ fleets }) => { fleets.fleets['fangshan-6b'].startAccelMs2.raw = { value: 2.5, unit: 'mph/s' } }],
    ['没写超高', /没有写推限速用的超高/, ({ pack }) => { delete pack.curve }],
    ['超高写未知', /curve 的三个数都要有/, ({ pack }) => { Object.assign(pack.curve.cantMm, { value: null, level: 'unknown', note: '没查到' }) }],
    ['欠超高推定没理由', /curve 的 deficiencyMm 没有写理由/, ({ pack }) => { pack.curve.deficiencyMm = { value: 60, level: 'inferred', source: 'bj-995' } }],
    ['驾驶室里五个人', /crew 的值不对/, ({ pack }) => { Object.assign(pack.lines.fangshan.crew, { value: 5, level: 'public', hand: 'second', source: 'wiki-fangshan' }) }],
    ['没做的没写来源', /没做的有一条没写全/, ({ pack }) => { delete pack.lines.fangshan.missing[0].source }],
    ['一度多少米写错', /原点处一度应是 111031 m/, ({ pack }) => { pack.origin.metresPerDegree = { lat: 110900, lon: 85000 } }],
    ['署名和许可没写全', /署名和许可没有写全/, ({ pack }) => { pack.extract.credit = { id: 'mta' } }],
    ['不是 OpenStreetMap 的轨道却署它的名', /线网的署名应是 甲/, ({ pack }) => { pack.extract.credit = { id: 'mta', attribution: '甲', license: '乙', licenseUrl: '丙', dataUrl: '丁' } }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(spoil('beijing', edit), wanted, name)
  assert.equal(spoil('beijing', ({ pack }) => { pack.lines.fangshan.maxSpeedKmh.raw = { value: 62.14, unit: 'mph' } }), '')
})

test('街道的来源散在各个字段里，也逐条查网址、取用日期、许可和等级', () => {
  const own = { title: '甲', url: 'https://example.org/a', file: 'a.pbf', sha256: '00', accessed: '2026-12-25', licence: 'ODbL 1.0', level: 'public' }, { level: _level, ...noLevel } = own, { url: _url, ...noUrl } = own
  assert.deepEqual(sourceGaps('streets/source.json', { city: 'x', extracts: [own], overture: { origin: { lat: 1, lon: 1 }, segment: own } }), [])
  assert.deepEqual(sourceGaps('streets/source.json', { extracts: [own, noLevel], overture: { segment: noUrl } }), ['streets/source.json 的来源 extracts[1] 缺等级', 'streets/source.json 的来源 segment 缺网址'])
})
