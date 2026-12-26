import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'
import type { CityManifest } from '../../src/line/city-entry.ts'
import { openCity, partialOf, resetCity } from '../../src/line/city-facts.ts'
import { cityProblems, partialNoteOf, type CityFiles } from '../../src/line/city-pack.ts'

// 南昌全网。每条线一行，手抄一遍；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
const { pack, network, city, files } = testCityRows('nanchang', { transfers: [9, 0], rows: [
  row('1', '昌北机场', '麻丘', 34, '6B', 80, [0, 34, 0], 4, 1.2),
  row('2', '南路', '辛家庵', 28, '6B', 80, [0, 28, 0], 2, 1.2),
  row('3', '银三角北', '京东大道', 22, '6B', 80, [0, 22, 0], 2, 1.2),
  row('4', '白马山', '鱼尾洲', 29, '6B', 80, [0, 29, 0], 2, 1.2),
] })

test('2 号线只收到辛家庵：玩家看得到实际通到哪；公开里程照全线写，不拿这一段去比；东延的轨道不能开', () => {
  const line = pack.lines['2'], own = network.routes.filter((route) => route.line === '2')
  assert.ok(line)
  assert.equal(partialNoteOf(line), '实际已通到南昌东站，东延 9 站还没收，这里先开到辛家庵')
  assert.deepEqual([line.lengthKm.value, line.partial?.stations, line.partial?.uncollected.length], [41.93, 37, 9])
  for (const { id, lengthM, stops } of own) {
    assert.ok(Math.abs(lengthM / 1000 / 31.51 - 1) < 0.01, `${id} 首通段加后通段公开 31.51 km`)
    assert.ok(lengthM - (stops.at(-1)?.m ?? 0) < 400 && (stops[0]?.m ?? 0) < 400, `${id} 站外只留 200 m，折点稀，剪在下一个折点上`)
  }
  assert.equal(Object.values(pack.lines).filter((each) => partialNoteOf(each) !== null).length, 1)
})

test('那句说明写进清单，界面从清单取；全收了的线和上海都没有', async () => {
  const { partial } = JSON.parse(await readFile(new URL('../../data/nanchang/manifest.json', import.meta.url), 'utf8')) as CityManifest
  assert.deepEqual(partial, { 2: '实际已通到南昌东站，东延 9 站还没收，这里先开到辛家庵' })
  try {
    resetCity()
    openCity({ id: 'nanchang', partial, files: {} })
    assert.equal(partialOf(['2']), partial['2'])
    assert.equal(partialOf(['1', '2']), partial['2'], '贯通的车，另一条线只收了一段也要说')
    assert.equal(partialOf(['1']), null)
    resetCity()
    assert.equal(partialOf(['2']), null)
  } finally { resetCity() }
})

test('只收了一段的写错会报错：站数、没收的站、两头、来源、里程', () => {
  const said = (edit: (line: Record<string, unknown>) => void) => {
    const copy = structuredClone(files) as { pack: { lines: Record<string, Record<string, unknown>> } } & CityFiles, line = copy.pack.lines['2']
    assert.ok(line)
    edit(line)
    return cityProblems(copy).join('\n')
  }
  const { partial, lengthKm } = pack.lines['2'] ?? assert.fail()
  assert.ok(partial)
  assert.equal(said(() => undefined), '')
  assert.match(said((line) => { delete line['partial'] }), /公开里程 41.93 km/, '不登记就照旧比全线里程')
  const wrong = (own: object) => said((line) => { line['partial'] = { ...partial, ...own } })
  assert.match(wrong({ stations: 36 }), /收了 28 站，没收 9 站，加起来不是全线的 36 站/)
  assert.match(wrong({ uncollected: ['辛家庵', ...partial.uncollected.slice(1)] }), /没收的站没有写，或和收了的重了/)
  assert.match(wrong({ between: ['南路', '辛家庵'] }), /实际的两头，要一头是收了的、一头是没收的/)
  assert.match(wrong({ source: 'design' }), /只收了一段，叫什么、来源、说明都要写/)
  assert.match(said((line) => { line['lengthKm'] = { ...lengthKm, value: null, level: 'unknown' } }), /公开里程照全线写/)
  assert.match(said((line) => { line['lengthKm'] = { ...lengthKm, value: 30 } }), /不比全线的 30 km 短/)
})

test('小交路从双港折返；建业大道是补的，位置写推定；八一馆 1 号线侧式开右门，3 号线岛式开左门', () => {
  const ends = network.routes.filter(({ line, stops }) => stops.length < (pack.lines[line]?.stationOrder.value?.length ?? 0)).map(({ stops }) => [stops[0], stops.at(-1)].map((stop) => city.nameOf(stop?.station ?? '')))
  assert.deepEqual(ends, [['双港', '麻丘'], ['麻丘', '双港']])
  const added = network.routes.filter(({ line }) => line === '1').flatMap(({ stops }) => stops.filter(({ placed }) => placed?.note?.includes('按公开站距比例落点')))
  assert.deepEqual(added.map(({ station, placed }) => [city.nameOf(station), placed?.level]), [['建业大道', 'inferred'], ['建业大道', 'inferred']])
  const forms = files.forms as { lines: Record<string, { island?: string[]; side?: string[] }> }
  assert.ok(forms.lines['1']?.side?.includes('bayi-memorial') && forms.lines['3']?.island?.includes('bayi-memorial'))
})
