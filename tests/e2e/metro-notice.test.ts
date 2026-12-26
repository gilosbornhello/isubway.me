import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { Notice } from '../../src/audio/params.ts'
import type { Rendered, Step } from './audio.page.ts'
import { openBench, type Bench } from './drive.stage.ts'

// 路上的事的提示音，正式节点图真算出来再量：短、不刺耳、听得见；总音量或提示音量为 0 就全静。

const FULL = { master: 100, vehicle: 100, ambience: 100, alerts: 100 }
let bench: Bench
before(async () => { bench = await openBench('audio.page.ts') })
after(() => bench?.close())
const db = (ratio: number): number => 20 * Math.log10(Math.max(ratio, 1e-9))
const ring = (notice: Notice, volume = FULL): Promise<Rendered> => bench.call<Rendered>('render', [{ atS: 0 }, { atS: 0.5, moment: { notice } }] satisfies Step[], 3, [{ fromS: 0.5, toS: 1.9 }, { fromS: 2.2, toS: 3 }], { volume })

test('四样都听得见、低于 −6 dBFS，一秒半内收完；彼此高低不同；静音时没有一点声音', async (t) => {
  const centres: number[] = []
  for (const notice of ['held', 'released', 'blocked', 'ahead'] as const) {
    const { spans: [on, later] } = await ring(notice)
    assert.ok(on && later)
    t.diagnostic(`${notice}：峰值 ${db(on.peak).toFixed(1)} dBFS，平均 ${on.centreHz.toFixed(0)} Hz，之后 ${db(later.rms).toFixed(0)}`)
    assert.ok(db(on.peak) > -30 && db(on.peak) < -6, notice)
    assert.ok(db(later.rms) < -60, `${notice} 拖得太长`)
    centres.push(Math.round(on.centreHz))
    for (const volume of [{ ...FULL, master: 0 }, { ...FULL, alerts: 0 }]) assert.ok(db((await ring(notice, volume)).whole.rms) < -80, `${notice} 静音时还有声`)
  }
  assert.equal(new Set(centres).size, 4)
})
