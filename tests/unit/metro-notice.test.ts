import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCues } from '../../src/audio/cues.ts'
import { SILENT_MOMENT, type Notice, type SoundMoment } from '../../src/audio/params.ts'

// 路上的事的提示音：换成别的一件才响一次；没有事、三站任务都不响。

const at = (notice?: Notice | null): SoundMoment => ({ ...SILENT_MOMENT, isOver: false, ...(notice !== undefined && { notice }) })

test('扣车、放行、夹门、前车各响一次，没换就不重复；结束了不响', () => {
  const cues = createCues(), heard = [at(), at(null), at('held'), at('held'), at('released'), at(null), at('blocked'), at('blocked'), at(null), at('ahead'), at('ahead')].flatMap((moment) => [...cues.next(moment)])
  assert.deepEqual(heard, ['held', 'released', 'blocked', 'ahead'])
  assert.deepEqual([...cues.next({ ...at('held'), isOver: true })], [])
})
test('重开以后，同一件事再遇到还会响', () => {
  const cues = createCues()
  cues.next(at('ahead'))
  cues.reset()
  assert.deepEqual([...cues.next(at('ahead'))], ['ahead'])
})
