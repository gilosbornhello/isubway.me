import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DRAWN_GUIDEWAYS } from '../../src/line/guideway.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 圣地亚哥（智利）。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
/** 巴黎式胶轮的线。画面画得出以后自动能开，这里不用改 */
const TYRED = ['l1', 'l2', 'l5']
const { files, pack } = testCityRows('santiago', { transfers: [17, 3], viewOnly: DRAWN_GUIDEWAYS.includes('tyred-rail') ? [] : TYRED, rows: [
  row('l1', "San Pablo", "Los Dominicos", 27, '9NS-2012', 80, [0, 27, 0], 6, 1.3, 1.2),
  row('l2', "Vespucio Norte", "Hospital El Pino", 26, '7NS-2016', 80, [0, 26, 0], 2, 1.3, 1.2),
  row('l3', "Plaza Quilicura", "Fernando Castillo Velasco", 21, '5AS-2014', 80, [0, 21, 0], 4, 1.3, 1.0),
  row('l4', "Tobalaba", "Plaza de Puente Alto", 23, '6AS-2002', 80, [1, 22, 0], 2, 1.3, 1.0),
  row('l4a', "Vicuña Mackenna", "La Cisterna", 6, '3AS-2002', 80, [0, 5, 1], 2, 1.3, 1.0),
  row('l5', "Plaza de Maipú", "Vicente Valdés", 30, '7NS-2016', 80, [0, 30, 0], 2, 1.3, 1.2),
  row('l6', "Cerrillos", "Los Leones", 10, '5AS-2014', 80, [0, 10, 0], 2, 1.3, 1.0)
] })

test('胶轮线的走行道、导向轨尺寸是从巴黎的图借来的，都写推定；雨天差多少写未知', () => {
  const { lines } = files.power as { lines: Record<string, { value: string; guideway?: Record<string, { value: unknown; level: string }> }> } // cityProblems 已核对
  assert.deepEqual(Object.keys(lines).filter((id) => lines[id]?.guideway).sort(), [...TYRED].sort())
  for (const id of TYRED) {
    const own = lines[id]?.guideway ?? {}
    assert.deepEqual([lines[id]?.value, own.rollwayWidthM?.level, own.guideTopM?.level, own.guideFaceM?.level, own.wet?.value], ['guide-rail', 'inferred', 'inferred', 'inferred', null], id)
  }
})

test('4 号线在比库尼亚·马肯纳开左边的门，和全网别的站相反', () => {
  const { lines } = files.doors as { lines: Record<string, { side: string | null; stations: string[] }[]> } // cityProblems 已核对
  const left = Object.values(lines).flat().filter(({ side }) => side === 'left').flatMap(({ stations }) => stations)
  assert.deepEqual([...new Set(left)], ['l4/vicu-a-mackenna'])
})

test('2、4、5 号线高峰有隔站停的快车，没有收，写明了；3、6 号线无人驾驶', () => {
  assert.deepEqual(Object.keys(pack.lines).filter((id) => pack.lines[id]?.missing?.some(({ kind }) => kind === 'express')), ['l2', 'l4', 'l5'])
  assert.deepEqual(Object.keys(pack.lines).filter((id) => pack.lines[id]?.crew.value === 0), ['l3', 'l6'])
})
