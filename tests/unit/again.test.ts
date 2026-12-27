import assert from 'node:assert/strict'
import { test } from 'node:test'
import { again, NotThere, PATIENCE, Stalled, waitMs } from '../../src/line/again.ts'

const broken = (): Promise<never> => Promise.reject(new Error('断了'))

test('一直连不上：试够次数就停，间隔越来越长', async () => {
  const rests: number[] = []
  let asked = 0
  await assert.rejects(again(() => { asked++; return broken() }, () => 0, { rest: async (ms) => { rests.push(ms) }, random: () => 1 }), /断了/)
  assert.equal(asked, PATIENCE.quiet)
  assert.deepEqual(rests, [1000, 2000, 4000, 6000])
})

test('断断续续、但一直有东西来：不放弃，次数仍有上限', async () => {
  let asked = 0, bytes = 0
  assert.equal(await again(() => { bytes += 10; return ++asked < 6 ? broken() : Promise.resolve('到了') }, () => bytes, { rest: async () => undefined }), '到了')
  asked = 0
  await assert.rejects(again(() => { asked++; bytes += 10; return broken() }, () => bytes, { rest: async () => undefined }))
  assert.equal(asked, PATIENCE.most)
})

test('服务器说没有这个文件：不再要', async () => {
  let asked = 0
  await assert.rejects(again(() => { asked++; return Promise.reject(new NotThere('HTTP 404')) }, () => 0, { rest: async () => undefined }), NotThere)
  assert.equal(asked, 1)
})

test('间隔带随机，有上限', () => {
  assert.equal(waitMs(1, 0), 500)
  assert.equal(waitMs(1, 1), 1000)
  assert.ok(waitMs(30, 1) <= PATIENCE.longestMs)
})

test('停住以后自己掐断的：已经等过一阵，不再歇，马上要；次数照样有上限', async () => {
  let asked = 0
  const rests: number[] = []
  await assert.rejects(again(() => { asked++; return Promise.reject(new Stalled('停住了')) }, () => 0, { rest: async (ms) => { rests.push(ms) } }), Stalled)
  assert.deepEqual([asked, rests], [PATIENCE.quiet, []])
})
