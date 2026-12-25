import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPart } from '../../src/ui/part.ts'

test('只读一次；读好了当场拿得到', async () => {
  let reads = 0
  const part = createPart('驾驶室', async () => ({ id: ++reads }))
  assert.equal(part.ready, null)
  const [a, b] = await Promise.all([part.load(), part.load()])
  assert.equal(a, b)
  assert.equal(part.ready, a)
  assert.equal(reads, 1)
})

test('失败的不记着：预读失败不作声，下一次重新读', async () => {
  let reads = 0
  const part = createPart('驾驶室', async () => { if (++reads < 3) throw new Error('断网'); return reads })
  part.prefetch()
  await assert.rejects(part.load(), /断网/) // 与预读是同一次
  assert.equal(reads, 1)
  await assert.rejects(part.load(), /断网/)
  assert.equal(await part.load(), 3)
})
