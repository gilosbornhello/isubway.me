import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, type CityFiles } from '../../src/line/city-pack.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { lineFiles } from '../helpers/city.ts'

// 只能看的线要写原因：开门侧不够，或者车辆模型开不了。拿房山线改成这几种样子来试。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const BASE = lineFiles(readFiles('beijing'), 'fangshan')
const spoil = (edit: (own: Loose, line: Loose) => void): string => { const own = structuredClone(BASE) as unknown as Loose; edit(own, own.pack.lines.fangshan); return cityProblems(own as unknown as CityFiles).join('\n') }

test('只能看：要写原因；开门侧够的只有车辆模型开不了才许标，还要写清什么车和来源', () => {
  const vehicle = { kind: 'vehicle', vehicle: '中低速磁浮列车', source: 'wiki-fangshan', note: '现有模型只会走钢轨' }, doors = { kind: 'doors', note: '开门侧不够' }
  const blank = ({ doors: own }: Loose): void => { for (const rule of own.lines.fangshan.slice(0, 12)) { delete rule.hand; Object.assign(rule, { side: null, why: 'unstated', level: 'unknown', note: '坏样例' }) } }
  const cases: readonly [string, RegExp | null, (line: Loose, own: Loose) => void][] = [
    ['车开不了', null, (line) => { Object.assign(line, { viewOnly: true, viewReason: vehicle }) }],
    ['开门侧不够', null, (line, own) => { blank(own); Object.assign(line, { viewOnly: true, viewReason: doors }) }],
    ['什么都没写', /不用标只能看/, (line) => { line.viewOnly = true }],
    ['开门侧明明够', /不用标只能看/, (line) => { Object.assign(line, { viewOnly: true, viewReason: doors }) }],
    ['开门侧不够，没写原因', /只能看和原因要一起写/, (line, own) => { blank(own); line.viewOnly = true }],
    ['只写了原因', /只能看和原因要一起写/, (line) => { line.viewReason = vehicle }],
    ['没写什么车', /只能看的原因没有写全/, (line) => { Object.assign(line, { viewOnly: true, viewReason: { ...vehicle, vehicle: '' } }) }],
    ['没有来源', /只能看的原因没有写全/, (line) => { Object.assign(line, { viewOnly: true, viewReason: { ...vehicle, source: 'nobody' } }) }],
    ['没有这种原因', /只能看的原因没有写全/, (line) => { Object.assign(line, { viewOnly: true, viewReason: { ...vehicle, kind: 'mood' } }) }],
  ]
  for (const [name, wanted, edit] of cases) { const got = spoil((own, line) => { edit(line, own) }); if (wanted) assert.match(got, wanted, name); else assert.equal(got, '', name) }
})
