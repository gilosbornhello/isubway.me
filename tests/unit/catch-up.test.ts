import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCatchUp } from '../../src/world/catch-up.ts'

// 分清是跳过来还没到齐，还是连续开着车。

const at = (x: number) => ({ x, z: 0 })

test('刚进来一直算在补，资料读完、都摆上才停；最后一格到的那一幅也算', () => {
  const own = createCatchUp()
  assert.equal(own.isBehind(at(0), false, false), true)
  assert.equal(own.isBehind(at(0), true, false), true)
  assert.equal(own.isBehind(at(0), true, true), true)
  assert.equal(own.isBehind(at(0), false, false), false)
})
test('开着车又去读几格，不算补；跳站算，到齐以后又不算', () => {
  const own = createCatchUp()
  for (let i = 0; i < 3; i++) own.isBehind(at(0), true, true)
  for (let x = 0; x < 3000; x += 2) assert.equal(own.isBehind(at(x), x % 60 > 20, x % 60 > 40), false, `${x} 米`)
  assert.equal(own.isBehind(at(4500), true, true), true)
  assert.equal(own.isBehind(at(4500), false, true), true)
  assert.equal(own.isBehind(at(4500), true, true), true)
  assert.equal(own.isBehind(at(4500), true, true), false)
})
test('镜头滑过去，一幅只挪几十米，也算跳', () => {
  const own = createCatchUp()
  for (let i = 0; i < 3; i++) own.isBehind(at(0), true, true)
  let isBehind = false
  for (let x = 0; x < 1500; x += 40) isBehind = own.isBehind(at(x), false, true)
  assert.equal(isBehind, true)
})
