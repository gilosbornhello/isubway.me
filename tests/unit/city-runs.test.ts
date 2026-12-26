import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, packProblems, type CityPack } from '../../src/line/city-pack.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'
import { readCity, readFiles } from '../../tools/city-packs.ts'

// 车次和线路分两层：车次在哪几条干线上跑、走外侧还是中间股道，逐段写。另有自己定颜色的线。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const ORDER: readonly string[] = (readFiles('newyork').pack as CityPack).lines['7']?.stationOrder.value ?? assert.fail()
const runOf = (from: number, to: number, value: string | null, extra: Loose = {}): Loose => ({ trunk: 'flushing', between: [ORDER[from], ORDER[to]], value, level: value === null ? 'unknown' : 'inferred', source: 'design', note: '用例', ...extra })
/** 在 7 号线上加干线和走法，再改坏 */
const withRuns = (edit: (pack: Loose) => void = () => {}): string => {
  const { pack } = structuredClone(readFiles('newyork')) as unknown as { pack: Loose }
  pack.trunks = { flushing: { name: { zh: '法拉盛线', en: 'Flushing Line' }, value: 'A', level: 'inferred', source: 'design', note: '用例' }, canarsie: { name: { zh: '卡纳西线', en: 'Canarsie Line' }, value: 'B', level: 'inferred', source: 'design', note: '用例' } }
  pack.lines = { 7: pack.lines['7'] } // 别的车次有自己的干线，这里换掉了
  pack.lines['7'].runs = [runOf(0, 13, 'outer', { back: 'middle' }), runOf(14, 14, null), runOf(15, 21, 'only')]
  edit(pack)
  return packProblems(pack).join('\n')
}

test('车次的走法逐段写，从头到尾每座站恰好一段', () => {
  assert.equal(withRuns(), '')
  const cases: readonly [string, RegExp, (runs: Loose[], pack: Loose) => void][] = [
    ['漏了一段', /走法没有从头到尾接上/, (runs) => { runs.splice(1, 1) }],
    ['重了一站', /走法没有从头到尾接上/, (runs) => { runs[1] = runOf(13, 14, 'only') }],
    ['倒着写', /走法没有从头到尾接上/, (runs) => { runs[2] = runOf(21, 15, 'only') }],
    ['没到末站', /走法没有从头到尾接上/, (runs) => { runs[2] = runOf(15, 20, 'only') }],
    ['没有这条干线', /不在 trunks 里/, (runs) => { Object.assign(runs[0] ?? {}, { trunk: 'nowhere' }) }],
    ['股道写法不对', /值不对/, (runs) => { Object.assign(runs[0] ?? {}, { value: 'fast' }) }],
    ['回程股道写法不对', /back 不对/, (runs) => { Object.assign(runs[0] ?? {}, { back: 'fast' }) }],
    ['不知道却没说原因', /没有写理由/, (runs) => { delete runs[1]?.note }],
    ['宽车和窄车的干线混着走', /两种分部/, (runs) => { Object.assign(runs[2] ?? {}, { trunk: 'canarsie' }) }],
    ['干线没有写分部', /值不对/, (_, pack) => { pack.trunks.flushing.value = 'C' }],
    ['干线没有名字', /没有写名字/, (_, pack) => { delete pack.trunks.flushing.name }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(withRuns((pack) => { edit(pack.lines['7'].runs, pack) }), wanted, name)
})

test('自己定的线路颜色盖过原包里的，写明是推定；不写的城市照旧', () => {
  const pack = structuredClone(readFiles('newyork').pack) as CityPack, line = pack.lines['7'] ?? assert.fail(), source = readCity('newyork', 'source/metro') as CitySourceFile
  const before = buildCityNetwork(source, pack), own = { value: '#7a8290', level: 'inferred' as const, source: 'design', note: '自己定的，不是官方配色' }
  const after = buildCityNetwork(source, { ...pack, lines: { ...pack.lines, 7: { ...line, colour: own } } })
  assert.deepEqual(after.lines.find(({ id }) => id === '7')?.colour, own)
  assert.equal(before.lines.find(({ id }) => id === '7')?.colour.level, 'public')
  assert.match(packProblems({ ...pack, lines: { 7: { ...line, colour: { ...own, value: 'grey' } } } }).join(), /colour 的值不对/)
})

test('仓库里的几座城没有写坏', () => {
  for (const city of ['newyork', 'tokyo']) assert.deepEqual(cityProblems(readFiles(city)), [])
})
