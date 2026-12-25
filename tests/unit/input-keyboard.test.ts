import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ACTIONS, DEFAULT_BINDINGS, rebind } from '../../src/input/actions.ts'
import { attachKeyboard } from '../../src/input/keyboard.ts'
import { createMapper } from '../../src/input/mapper.ts'

interface Keys { readonly repeat?: boolean; readonly metaKey?: boolean; readonly ctrlKey?: boolean; readonly altKey?: boolean }

/** Node 没有 KeyboardEvent，用带同名字段的 Event 代替 */
const keyEvent = (type: 'keydown' | 'keyup', code: string, keys: Keys = {}): Event =>
  Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, metaKey: false, ctrlKey: false, altKey: false, ...keys })

function rig(accepts = true) {
  const log: string[] = []
  const target = new EventTarget()
  const keyboard = attachKeyboard(target, {
    press: (action, source) => { log.push(`+${action} ${source}`); return accepts },
    release: (action, source) => { log.push(`-${action} ${source}`) },
  })
  /** 返回浏览器默认行为是否被拦下 */
  const send = (...args: Parameters<typeof keyEvent>): boolean => {
    const event = keyEvent(...args)
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { log, target, keyboard, send }
}

test('全部默认键：按下和松开都送到对应动作，并拦住浏览器默认行为', () => {
  for (const action of ACTIONS) {
    for (const code of DEFAULT_BINDINGS[action]) {
      const { log, send } = rig()
      assert.deepEqual([send('keydown', code), send('keyup', code)], [true, true])
      assert.deepEqual(log, [`+${action} ${code}`, `-${action} ${code}`])
    }
  }
})

test('系统的自动重复不算新的按下', () => {
  const { log, send } = rig()
  send('keydown', 'KeyW')
  assert.equal(send('keydown', 'KeyW', { repeat: true }), true)
  assert.deepEqual(log, ['+traction KeyW'])
})

test('没绑的键、组合键不管，刷新等快捷键照常', () => {
  const { log, send } = rig()
  assert.equal(send('keydown', 'KeyZ'), false)
  assert.equal(send('keydown', 'KeyR', { metaKey: true }), false)
  assert.equal(send('keydown', 'KeyR', { ctrlKey: true }), false)
  assert.equal(send('keydown', 'KeyW', { altKey: true }), false)
  assert.deepEqual(log, [])
})

test('按下 Command 时松开全部键：macOS 之后不再发它们的松开', () => {
  const { log, send } = rig()
  send('keydown', 'KeyW')
  send('keydown', 'MetaLeft', { metaKey: true })
  assert.deepEqual(log, ['+traction KeyW', '-traction KeyW'])
  send('keyup', 'KeyW')
  assert.equal(log.length, 2)
})

test('输入框里打字不当作驾驶', () => {
  const { log, target } = rig()
  const event = keyEvent('keydown', 'KeyW')
  Object.defineProperty(event, 'target', { value: { tagName: 'TEXTAREA' } })
  target.dispatchEvent(event)
  assert.deepEqual([log, event.defaultPrevented], [[], false])
})

test('不收的键不拦：暂停时菜单还能用空格和方向键', () => {
  const { log, send } = rig(false)
  assert.deepEqual([send('keydown', 'Space'), send('keyup', 'Space')], [false, false])
  assert.deepEqual(log, ['+emergency Space'])
})

test('改键立即生效；改键前按着的键仍按原动作松开；有冲突的表不收', () => {
  const { log, send, keyboard } = rig()
  const changed = rebind(DEFAULT_BINDINGS, 'traction', ['KeyI'])
  assert.ok(changed.ok)
  send('keydown', 'KeyW')
  keyboard.setBindings(changed.bindings)
  send('keyup', 'KeyW')
  send('keydown', 'KeyW')
  send('keydown', 'KeyI')
  assert.deepEqual(log, ['+traction KeyW', '-traction KeyW', '+traction KeyI'])
  assert.throws(() => keyboard.setBindings({ ...DEFAULT_BINDINGS, horn: ['KeyQ'] }), RangeError)
})

test('拆下后不再响应', () => {
  const { log, send, keyboard } = rig()
  keyboard.detach()
  send('keydown', 'KeyW')
  assert.deepEqual(log, [])
})

test('接上真的映射器：用事件自带的时刻', () => {
  const mapper = createMapper({ onShellAction: () => assert.fail('不该有界面动作') })
  const target = new EventTarget()
  attachKeyboard(target, mapper)
  const event = keyEvent('keydown', 'KeyW')
  target.dispatchEvent(event)
  assert.equal(mapper.next(event.timeStamp - 0.1).handle, 0)
  assert.equal(mapper.next(event.timeStamp).handle, 50)
})
