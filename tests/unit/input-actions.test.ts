import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACTIONS, actionFor, conflictsIn, DEFAULT_BINDINGS, rebind } from '../../src/input/actions.ts'

test('默认键位与 docs/01 第 3.2 节逐项相同', () => {
  assert.deepEqual(DEFAULT_BINDINGS, {
    traction: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], neutral: ['KeyX'], emergency: ['Space'],
    openLeft: ['KeyQ'], openRight: ['KeyE'], close: ['KeyR'], creep: ['KeyF'], horn: ['KeyH'],
    view: ['KeyC'], report: ['KeyM'], pause: ['Escape', 'KeyP'],
    // 表里没有键，留给画面上的按钮
    requestOverride: [], releaseEmergency: [],
  })
  assert.deepEqual(Object.keys(DEFAULT_BINDINGS).sort(), [...ACTIONS].sort())
  assert.deepEqual(conflictsIn(DEFAULT_BINDINGS), [])
})

test('按键码找动作，没绑的键返回 null', () => {
  assert.equal(actionFor(DEFAULT_BINDINGS, 'ArrowUp'), 'traction')
  assert.equal(actionFor(DEFAULT_BINDINGS, 'KeyP'), 'pause')
  assert.equal(actionFor(DEFAULT_BINDINGS, 'KeyZ'), null)
})

test('改键：每个动作都能改，旧键失效，原表不变', () => {
  for (const action of ACTIONS) {
    const result = rebind(DEFAULT_BINDINGS, action, ['KeyZ'])
    assert.ok(result.ok, action)
    assert.equal(actionFor(result.bindings, 'KeyZ'), action)
    for (const old of DEFAULT_BINDINGS[action]) assert.equal(actionFor(result.bindings, old), null)
  }
  assert.equal(actionFor(DEFAULT_BINDINGS, 'KeyW'), 'traction')
})

test('改键：同一个键不能绑两个动作，说明被谁占用', () => {
  assert.deepEqual(rebind(DEFAULT_BINDINGS, 'horn', ['KeyW']), { ok: false, reason: 'conflict', code: 'KeyW', usedBy: 'traction' })
  // 重绑到自己原来的键、写重复，都不算冲突
  const same = rebind(DEFAULT_BINDINGS, 'traction', ['ArrowUp', 'ArrowUp'])
  assert.ok(same.ok)
  assert.deepEqual(same.bindings.traction, ['ArrowUp'])
})

test('改键：有默认键的动作不能清空，修饰键和认不出的键不能绑', () => {
  assert.deepEqual(rebind(DEFAULT_BINDINGS, 'brake', []), { ok: false, reason: 'empty' })
  assert.equal(rebind(DEFAULT_BINDINGS, 'requestOverride', []).ok, true)
  for (const code of ['', 'Unidentified', 'MetaLeft', 'ControlRight', 'AltLeft']) {
    assert.deepEqual(rebind(DEFAULT_BINDINGS, 'horn', [code]), { ok: false, reason: 'unusable', code })
  }
})

test('冲突检查能查出外来键位表里的重复', () => {
  assert.deepEqual(conflictsIn({ ...DEFAULT_BINDINGS, horn: ['KeyQ'] }), [{ code: 'KeyQ', actions: ['openLeft', 'horn'] }])
})
