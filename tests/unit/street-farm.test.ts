import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { decodeTile } from '../../src/line/street-tiles-codec.ts'
import { isFarmland } from '../../src/world/greenery.ts'

test('2 号线车辆段旁边那格：多收了库房，剩下的地照旧是田', () => {
  const work = decodeTile(inflateRawSync(readFileSync(new URL('../../data/shanghai/streets/tiles/t29_0.bin', import.meta.url))), 29, 0)
  for (;;) { const step = work.next(); if (step.done) { assert.ok(isFarmland(step.value)); return } }
})
