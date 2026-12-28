import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createStopLog, rowOf, saysBrake } from '../../src/app/brake-desk.ts'
import { createJournalStore } from '../../src/app/journal-store.ts'
import type { StorageLike } from '../../src/app/store.ts'
import type { MetroSnapshot } from '../../src/core/metro.ts'
import { guideOf } from '../../src/ui/metro-guide.ts'
import { brakeText } from '../../src/ui/text.brake.zh.ts'

function memory(): StorageLike {
  const map = new Map<string, string>()
  return { get length() { return map.size }, key: (i) => [...map.keys()][i] ?? null, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, value) }, removeItem: (key) => { map.delete(key) } }
}
const at = (x: number, v: number) => ({ x, v, stop: { index: 1, isLast: false, distanceM: 1000 - x, alignment: 'away' } }) as unknown as MetroSnapshot // 只用到这几样

describe('手动线的刹车提示', () => {
  test('头三趟提示，以后默认不提示；自己选过的一直算数；存得下，坏了当没存', () => {
    assert.deepEqual([0, 1, 2, 3, 9].map(saysBrake), [true, true, true, false, false])
    assert.deepEqual([true, false].map(saysBrake), [true, false])
    const storage = memory(), store = createJournalStore(() => storage)
    assert.equal(store.loadBrake(), 0)
    for (const kept of [2, true, false]) { assert.ok(store.saveBrake(kept)); assert.equal(createJournalStore(() => storage).loadBrake(), kept) }
    storage.setItem('itrain:v1:brake', '"坏"')
    assert.equal(store.loadBrake(), 0)
  })

  test('关掉只少两句：离站多远开始刹、该刹车了。紧急制动和开过站照说', () => {
    const now = { v: 18, x: 700, tick: 1, finished: false, emergency: false, creeping: false, assisting: false, needNeutral: false, shouldBrake: true, needMs2: 0.8, isBraking: false, door: { state: 'closed', locked: true, boarded: 1 }, stop: { index: 1, isLast: false, distanceM: 300, alignment: 'away' } } as unknown as MetroSnapshot // 只用到这几样
    const say = (own: Partial<MetroSnapshot>, says: boolean) => guideOf({ ...now, ...own }, 0, '下一站', null, undefined, null, null, null, says)
    assert.match(say({}, true)[1], /该刹车了/)
    assert.deepEqual(say({}, false), ['plain', ''])
    assert.match(say({ shouldBrake: false }, true)[1], /离站约/)
    assert.equal(say({ shouldBrake: false }, false)[1], '')
    for (const own of [{ emergency: true }, { stop: { ...now.stop, distanceM: -30 } }]) assert.deepEqual(say(own, false), say(own, true))
  })

  test('从哪里开始刹、分几把、滑了多远：又推了一把就从头算', () => {
    const log = createStopLog(), run = (steps: readonly (readonly [x: number, v: number, handle: number])[]) => { log.reset(); for (const [x, v, handle] of steps) log.note(at(x, v), handle); return log.tale }
    assert.equal(run([[0, 0, 0], [10, 5, 1000], [500, 18, 0]]), null, '没刹过就没有')
    assert.deepEqual(run([[0, 0, 1000], [100, 15, 1000], [200, 15, 0], [600, 14, 0], [700, 14, -500], [800, 9, -300], [850, 8, 0], [900, 7, -400], [999, 0, -400]]), { fromM: 300, pulls: 2, coastM: 550 })
    assert.deepEqual(run([[100, 15, 1000], [300, 15, -500], [400, 9, 600], [800, 15, -700], [999, 0, -700]]), { fromM: 200, pulls: 1, coastM: 0 })
  })

  test('那句话只说做了什么', () => {
    assert.equal(brakeText.stopped({ fromM: 318, pulls: 1, coastM: 412, offM: 0.124 }), '离站 320 米开始刹，一把停下，滑行 410 米，停过 12 厘米。')
    assert.equal(brakeText.stopped({ fromM: 318, pulls: 3, coastM: 0, offM: -0.05 }), '离站 320 米开始刹，分 3 把，滑行 0 米，停短 5 厘米。')
  })

  test('连着三站停在 30 厘米内才夸一句，只说停得准；中间差一站就从头数，重开的一站后来的算', () => {
    const offs = new Map([[1, 0.1], [2, -0.3], [3, 0.05]])
    assert.deepEqual([1, 2, 3, 4].map((stop) => rowOf(offs, stop)), [1, 2, 3, 0])
    offs.set(2, 0.31)
    assert.equal(rowOf(offs, 3), 1)
    assert.equal(brakeText.row(3), '连着 3 站停在 30 厘米内。')
    assert.doesNotMatch(brakeText.row(3), /快|加油|用时/)
  })

  test('停短了再慢慢挪准的，记第一次停下时差多少；没停就又推了一把的不算停下', () => {
    const log = createStopLog(), offOf = (steps: readonly (readonly [x: number, v: number, handle: number])[]) => { log.reset(); for (const [x, v, handle] of steps) log.note(at(x, v), handle); return log.offM }
    assert.equal(offOf([[100, 15, 1000], [600, 15, 0], [700, 15, -500]]), null)
    assert.equal(offOf([[100, 15, 1000], [700, 15, -500], [998, 0, -200], [999, 0.5, 0], [1000, 0, 0]]), -2)
    assert.equal(offOf([[100, 15, 1000], [500, 15, -500], [700, 0, -500], [750, 5, 400], [900, 5, -500], [1000, 0, -300]]) || 0, 0)
    // 最后几米往前补了一把再轻轻刹住：前面从 300 米开始的那把还算
    log.reset()
    for (const [x, v, handle] of [[100, 15, 1000], [700, 15, -500], [998, 0.8, 0], [999.5, 0.6, 200], [999.8, 0.6, -200], [1000, 0, -200]] as const) log.note(at(x, v), handle)
    assert.deepEqual([log.tale?.fromM, log.tale?.pulls], [300, 2])
    assert.equal(brakeText.stopped({ fromM: 300, pulls: 1, coastM: 0, offM: -1.64, moved: true }), '离站 300 米开始刹，一把停下，滑行 0 米，停短 164 厘米，再对准。')
  })
})
