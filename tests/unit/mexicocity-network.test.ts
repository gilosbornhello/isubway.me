import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DRAWN_GUIDEWAYS } from '../../src/line/guideway.ts'
import { cityUrl } from '../../tools/city-network.ts'
import { cityRow as row, testCityRows } from '../helpers/city-rows.ts'

// 墨西哥城。每条线一行；公共的几样在 helpers/city-rows.ts，下面只写这座城特别的事。
/** 巴黎式胶轮的线。画面画得出以后自动能开，这里不用改 */
const TYRED = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9', 'lb']
/** 地图把两个方向画在同一条轨道上的线。地图补齐、或另有来源分得开两股道，才能放开 */
const ONE_TRACK = ['l1', 'l2', 'l3', 'l4', 'l6', 'l7', 'l8', 'l9', 'l12']
const { files, network, pack } = testCityRows('mexicocity', { transfers: [28, 0], viewOnly: DRAWN_GUIDEWAYS.includes('tyred-rail') ? ONE_TRACK : [...TYRED.slice(0, -1), 'l12', 'lb'], rows: [
  row('l1', "Pantitlán", "Observatorio", 20, '9NM-22', 80, [0, 19, 1], 2, 1.3, 1.1),
  row('l2', "Cuatro Caminos", "Tasqueña", 24, '9NM-02', 80, [0, 23, 1], 2, 1.3, 1.1),
  row('l3', "Indios Verdes", "Universidad", 21, '9NM-79', 80, [0, 20, 1], 2, 1.3, 1.1),
  row('l4', "Martín Carrera", "Santa Anita", 10, '6NM-73AR', 80, [0, 10, 0], 2, 1.3, 1.1),
  row('l5', "Politécnico", "Pantitlán", 13, '9MP-68', 80, [0, 12, 1], 2, 1.3, 1.1),
  row('l6', "El Rosario", "Martín Carrera", 11, '6NM-73BR', 80, [0, 10, 1], 2, 1.3, 1.1),
  row('l7', "El Rosario", "Barranca del Muerto", 14, '9NM-02', 80, [0, 13, 1], 2, 1.3, 1.1),
  row('l8', "Garibaldi/Lagunilla", "Constitución de 1917", 19, '9MP-82', 80, [0, 18, 1], 2, 1.3, 1.1),
  row('l9', "Pantitlán", "Tacubaya", 12, '9NC-82', 80, [0, 11, 1], 2, 1.3, 1.1),
  row('l12', "Mixcoac", "Tláhuac", 20, '7FE-10', 80, [0, 19, 1], 2, 1.3, 1.1),
  row('la', "Pantitlán", "La Paz", 10, '9FE-07', 80, [0, 10, 0], 2, 1.3, 1.1),
  row('lb', "Ciudad Azteca", "Buenavista", 21, '9MP-68', 80, [0, 19, 2], 2, 1.3, 1.1)
] })

test('胶轮线的走行道、导向轨尺寸是从巴黎的图借来的，都写推定；雨天差多少写未知', () => {
  const { lines } = files.power as { lines: Record<string, { value: string; guideway?: Record<string, { value: unknown; level: string }> }> } // cityProblems 已核对
  assert.deepEqual(Object.keys(lines).filter((id) => lines[id]?.guideway).sort(), [...TYRED].sort())
  for (const id of TYRED) {
    const own = lines[id]?.guideway ?? {}
    assert.deepEqual([lines[id]?.value, own.rollwayWidthM?.level, own.guideTopM?.level, own.guideFaceM?.level, own.wet?.value], ['guide-rail', 'inferred', 'inferred', 'inferred', null], id)
  }
})

test('4、6、7、9 号线有一个方向在地图上是断的，照对向走；画在一条轨道上的线都标着，开门侧不拿这条线量', () => {
  assert.deepEqual(Object.keys(pack.lines).filter((id) => pack.lines[id]?.drawnAsOne), ONE_TRACK)
  assert.deepEqual((pack.extract.mirrors ?? []).map(({ relation }) => network.routes.find((route) => route.relation === relation)?.line), ['l4', 'l6', 'l7', 'l9'])
  const { lines } = files.doors as { lines: Record<string, { how?: string }[]> } // cityProblems 已核对
  for (const line of ONE_TRACK) assert.ok(lines[line]?.every(({ how }) => how !== 'map'), line)
})

test('2 号线塔斯克尼亚停在轨道上的停靠点，前后都不越过轨道', () => {
  for (const { id, stops, lengthM } of network.routes.filter(({ line }) => line === 'l2')) {
    const end = stops[id.startsWith('l2-tasque') ? 0 : stops.length - 1]
    assert.equal(end?.placed?.centre, '12736529622', id)
    assert.ok(end.m === 0 || end.m === lengthM, id) // 线路就到这里，没有画到折返线上
  }
})

test('A 线和 12 号线是钢轮，架空线供电；班次没有查到，各线都写未知', () => {
  const { lines } = files.power as { lines: Record<string, { value: string }> }, traffic = JSON.parse(readFileSync(cityUrl('mexicocity', 'metro-traffic.json'), 'utf8')) as { unknown: Record<string, string>; lines: object } // cityProblems 已核对
  assert.deepEqual(Object.keys(lines).filter((id) => lines[id]?.value === 'catenary').sort(), ['l12', 'la'])
  assert.deepEqual([Object.keys(traffic.unknown).length, Object.keys(traffic.lines).length], [12, 0])
})
