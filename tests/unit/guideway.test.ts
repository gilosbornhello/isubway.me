import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cityProblems, viewReasonsOf, type CityFiles, type CityNetwork, type CityPack } from '../../src/line/city-pack.ts'
import { DRAWN_GUIDEWAYS, undrawnGuideway } from '../../src/line/guideway.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { lineFiles } from '../helpers/city.ts'

// 巴黎式胶轮：走行道和导向轨没画出来以前只能看，由工具看出来，不靠人记。拿房山线改成胶轮来试。
type Loose = Record<string, any> // 坏样例要往任意深处改，写不出确切类型
const BASE = lineFiles(readFiles('beijing'), 'fangshan'), SOURCE = 'wiki-fangshan'
const fact = (value: unknown, level = 'inferred') => ({ value, level, source: SOURCE, note: '试' })
const TYRED = { kind: 'tyred-rail', rollwayWidthM: fact(0.25), rollwayCentreM: fact(1), rollwayMaterial: fact('工字钢'), guideTopM: fact(0.25), guideDepthM: fact(0.15), guideFaceM: fact(1.21), current: fact('导向轨来，钢轨回'), wet: fact(null, 'unknown') }
const filesWith = (edit: (own: Loose) => void = () => {}): CityFiles => {
  const own = structuredClone(BASE) as unknown as Loose
  own.pack.lines.fangshan.guideway = 'tyred-rail'
  own.power.sources[SOURCE] ??= own.pack.sources[SOURCE]; own.power.lines.fangshan.guideway = structuredClone(TYRED)
  edit(own)
  return own as unknown as CityFiles
}

test('标了胶轮制式的线，画面还画不出就自动只能看，不用再写人工的原因', () => {
  const files = filesWith(), pack = files.pack as CityPack, network = files.network as CityNetwork
  assert.deepEqual(cityProblems(files), [])
  assert.deepEqual(viewReasonsOf(pack, network, 'fangshan').map(({ kind }) => kind), DRAWN_GUIDEWAYS.includes('tyred-rail') ? [] : ['guideway'])
  assert.deepEqual([undrawnGuideway('tyred-rail', []) !== null, undrawnGuideway('tyred-rail', ['tyred-rail']), undrawnGuideway(undefined, [])], [true, null, null])
})

test('坏资料早报：两份文件只写了一份、漏一项、单位写错、未知却有数、推定没有理由、来源不对', () => {
  const said = (edit: (guideway: Loose, own: Loose) => void): string => cityProblems(filesWith((own) => { edit(own.power.lines.fangshan.guideway, own) })).join('\n')
  assert.match(said((_, own) => { delete own.power.lines.fangshan.guideway }), /pack 写 tyred-rail，metro-power 写 普通钢轨/)
  assert.match(said((_, own) => { delete own.pack.lines.fangshan.guideway }), /pack 写 普通钢轨，metro-power 写 tyred-rail/)
  assert.match(said((own) => { own.kind = 'rope' }), /制式不认得/)
  assert.match(said((own) => { delete own.guideTopM }), /没有写 guideTopM/)
  assert.match(said((own) => { own.rollwayWidthM.value = 250 }), /rollwayWidthM 的值不对/)
  assert.match(said((own) => { own.wet.value = '一样' }), /wet 的值不对/)
  assert.match(said((own) => { own.guideFaceM.note = '' }), /guideFaceM 没有写理由/)
  assert.match(said((own) => { own.current.source = 'nobody' }), /current 的等级或来源不对/)
})
