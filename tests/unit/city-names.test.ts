import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, packProblems, type CityFiles } from '../../src/line/city-pack.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { lineFiles } from '../helpers/city.ts'

// 站名对照里的假名，和一趟车走两次的站。拿三田线的资料改出好的和坏的样例。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const problemsOf = (edit: (mita: Loose) => void): string => { const { pack } = structuredClone(readFiles('tokyo')) as unknown as Loose; edit(pack.lines.mita); return packProblems(pack).join('\n') }
const TWICE = { station: '三田', source: 'ja-mita', note: '为用例编的' }

test('假名不写不报错；写了就要全是平假名或片假名', () => {
  assert.equal(problemsOf(() => {}), '')
  for (const kana of ['めぐろ', 'とらのもんヒルズ', 'ランド']) assert.equal(problemsOf(({ names }) => { names[0].kana = kana }), '', kana)
  for (const kana of ['', '目黒', 'Meguro', 'めぐろ駅', 1, null]) assert.match(problemsOf(({ names }) => { names[0].kana = kana }), /mita 的站名 目黒 的假名不对/, String(kana))
})

test('同一站走两次，要写明是哪一站、出处和说明才许重名', () => {
  const again = (mita: Loose, at: number): void => { mita.stationOrder.value.splice(at, 0, '三田') } // 三田原来是第 4 站
  assert.equal(problemsOf((mita) => { again(mita, 9); mita.twice = [TWICE] }), '')
  const cases: readonly [string, RegExp, (mita: Loose) => void][] = [
    ['没写明', /mita 的 stationOrder 的值不对/, (mita) => { again(mita, 9) }],
    ['写明的是别的站', /mita 的 stationOrder 的值不对/, (mita) => { again(mita, 9); mita.twice = [{ ...TWICE, station: '目黒' }] }],
    ['前后相连', /mita 的 三田 写了走两次，站序里却不是隔开的两次/, (mita) => { again(mita, 4); mita.twice = [TWICE] }],
    ['走三次', /mita 的 三田 写了走两次，站序里却不是隔开的两次/, (mita) => { again(mita, 9); again(mita, 14); mita.twice = [TWICE] }],
    ['只走一次', /mita 的 三田 写了走两次，站序里却不是隔开的两次/, (mita) => { mita.twice = [TWICE] }],
    ['没有来源', /mita 走两次的站没有写全/, (mita) => { again(mita, 9); mita.twice = [{ ...TWICE, source: 'nobody' }] }],
    ['没有说明', /mita 走两次的站没有写全/, (mita) => { again(mita, 9); mita.twice = [{ station: '三田', source: 'ja-mita' }] }],
    ['不是列表', /mita 走两次的站没有写全/, (mita) => { mita.twice = '三田' }],
  ]
  for (const [name, wanted, edit] of cases) assert.match(problemsOf(edit), wanted, name)
})

test('站名对照和开通日期，走两次的站也只写一条', () => {
  assert.match(problemsOf((mita) => { mita.stationOrder.value.splice(9, 0, '三田'); mita.twice = [TWICE]; mita.names.push({ ...mita.names[3] }) }), /mita 的 三田 没有写站名对照，或写重了/)
  assert.match(problemsOf((mita) => { mita.stationOrder.value.splice(9, 0, '三田'); mita.twice = [TWICE]; mita.openings[0].stations.push('三田') }), /三田 写重了/)
})

test('换乘站的开通日期：有站名原文就按原文找，不会撞上另一座中文同名的站', () => {
  // 资料里还没有带原文的换乘站，编一个换乘组，两个站号都是它自己（格式要求至少两个）。板桥区政府前的原文是 板橋区役所前
  const daysOf = (zh: string, day: string): string => {
    const own = structuredClone(lineFiles(readFiles('tokyo'), 'mita')) as unknown as Loose, local = '板橋区役所前', station = own.network.stations.find((item: Loose) => item.name.local === local)
    station.name.zh = zh
    own.pack.lines.mita.names.find((item: Loose) => item.local === local).zh = zh
    own.network.nameGroups = [{ name: zh, stations: [station.id, station.id], spreadM: 0 }]
    own.pack.transfers = [{ name: zh, opened: { mita: day }, source: 'ja-mita', page: 'https://ja.wikipedia.org/' }]
    return cityProblems(own as unknown as CityFiles).join('\n')
  }
  assert.equal(daysOf('板桥区政府前', '1968-12-27'), '')
  assert.match(daysOf('板桥区政府前', '1968-12-28'), /换乘站 板桥区政府前 的 mita 开通日期，站表写 1968-12-27，另一份写 1968-12-28/)
  // 中文名碰巧和另一座站的原文相同：芝公園 是 1973-11-27 开的
  assert.equal(daysOf('芝公園', '1968-12-27'), '')
  assert.match(daysOf('芝公園', '1973-11-27'), /站表写 1968-12-27，另一份写 1973-11-27/)
})

test('别的城市和三田线照旧核对通过', () => {
  for (const city of ['beijing', 'guangzhou', 'shenzhen', 'tokyo']) assert.deepEqual(cityProblems(readFiles(city) satisfies CityFiles), [], city)
})
