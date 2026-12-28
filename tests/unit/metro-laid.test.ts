import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aheadOf, laidBetween } from '../../src/line/metro-laid.ts'
import type { RouteGeometry } from '../../src/line/shanghai-route.ts'
import { brakeText } from '../../src/ui/text.brake.zh.ts'
import { routes } from './metro-limits.shared.ts'

const track = (loop: boolean, ...spans: readonly (readonly [structure: string, lengthM: number])[]) => {
  let m = 0
  const structures = spans.map(([structure, lengthM]) => ({ structure, fromM: m, toM: (m += lengthM), level: 'inferred' }))
  return { structures, lengthM: m, loop } as unknown as Pick<RouteGeometry, 'structures' | 'lengthM' | 'loop'>
}

test('这一段走过哪几种：挨着的并起来，很短的引道和没有查到的不说；环线绕过起点接着算', () => {
  const line = track(false, ['underground', 1000], ['surface', 200], ['elevated', 900], ['unknown', 800], ['elevated', 600])
  assert.deepEqual(laidBetween(line, 0, 3500), ['underground', 'elevated'])
  assert.deepEqual(laidBetween(line, 1300, 3500), ['elevated'])
  const loop = track(true, ['underground', 1000], ['elevated', 1000])
  assert.deepEqual(laidBetween(loop, 1500, 2600), ['elevated', 'underground'])
  assert.deepEqual(laidBetween(loop, 2100, 2900), ['underground'])
})

test('平常的一段不说；三公里起，或换了敷设方式才说', () => {
  const line = track(false, ['underground', 5000], ['elevated', 2000])
  assert.equal(aheadOf(line, 0, 1500), null)
  assert.deepEqual(aheadOf(line, 0, 3000), { km: 3, laid: ['underground'] })
  assert.deepEqual(aheadOf(line, 4000, 6000), { km: null, laid: ['underground', 'elevated'] })
})

test('照线网说出来的话：16 号线的长区间，17 号线出洞上高架，12 号线全程没有', () => {
  const told = (id: string): string[] => {
    const route = routes.route(id), { stops } = route.info
    return stops.slice(1).flatMap(({ station }, i) => { const ahead = aheadOf(route, route.stop(stops[i]?.station ?? '').m, route.stop(station).m); return ahead ? [brakeText.ahead(station, ahead.km, ahead.laid)] : [] })
  }
  assert.ok(told('16-longyang-road-to-dishui-lake').some((own) => /有 10\.\d 公里。$/.test(own)))
  assert.match(told('17-xicen-to-hongqiao-railway-station').filter((own) => own.includes('zhaoxiang')).join(), /一路先走地下，再上高架。$/)
  // 8 号线芦恒路到浦江镇：停车点往前挪以后，出洞前的地下只剩 258 米，不到 300 米不说
  const line8 = routes.route('8-shiguang-road-to-shendu-highway'), fromM = line8.stop('8/luheng-road').m, mouthM = line8.structures.find(({ structure }) => structure === 'elevated')?.fromM ?? 0
  assert.equal(Math.round(mouthM - fromM), 258)
  assert.deepEqual(told(line8.id), [])
  assert.deepEqual(told('12-qixin-road-to-jinhai-road'), [])
})
