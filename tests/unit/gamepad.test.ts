import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command } from '../../src/core/index.ts'
import { createPad, DEAD_ZONE, depthOf, type MenuMove, type PadState } from '../../src/input/gamepad.ts'
import { createMapper } from '../../src/input/mapper.ts'

const STEP_MS = 20

function rig() {
  const values = Array.from({ length: 17 }, () => 0), shell: string[] = [], moves: MenuMove[] = []
  let pads: (PadState | null)[] = [], isMenu = false, lost = 0, ups = 0, backs = 0, nowMs = 0
  const mapper = createMapper({ onShellAction: (action) => shell.push(action) })
  const pad = createPad(() => pads, {
    press: mapper.press, release: mapper.release, move: mapper.move, onUse: () => undefined,
    menu(move) { if (isMenu) moves.push(move); return isMenu },
    onUp() { ups++ },
    onBack() { backs++ },
    onLost() { lost++; mapper.reset() },
  })
  const state = (mapping = 'standard'): PadState => ({ connected: true, mapping, buttons: values.map((value) => ({ value, pressed: value > 0.5 })) })
  const steps = (count: number): Command[] => Array.from({ length: count }, () => {
    nowMs += STEP_MS
    if (pads[0]) pads = [state(pads[0].mapping)]
    pad.poll(nowMs)
    return mapper.next(nowMs)
  })
  return {
    mapper, shell, moves, steps,
    plug(mapping?: string) { pads = [state(mapping)] }, unplug() { pads = [null] },
    set(button: number, value: number) { values[button] = value },
    openMenu(isOpen: boolean) { isMenu = isOpen },
    get lost() { return lost },
    get ups() { return ups },
    pressedBack: () => backs,
  }
}
/** 接好，手都松开 */
function plugged() {
  const r = rig()
  r.plug()
  r.steps(2)
  return r
}
const last = (commands: readonly Command[]): Command => commands.at(-1) ?? assert.fail('没有走步')

test('死区 0.08：里面一点不动，出来从 0 起步，压到底是 1', () => {
  assert.equal(DEAD_ZONE, 0.08)
  assert.deepEqual([depthOf(0), depthOf(0.0799), depthOf(0.08), depthOf(1)], [0, 0, 0, 1])
  assert.ok(depthOf(0.09) < 0.02)
  const { set, steps } = plugged()
  set(7, 0.079)
  assert.equal(last(steps(200)).handle, 0)
})

test('扳机压到底每秒走 60%，压一半慢一半；松开停在原位；A 回零', () => {
  const { set, steps } = plugged()
  set(7, 1)
  assert.equal(last(steps(50)).handle, 600)
  set(7, 0)
  assert.equal(last(steps(50)).handle, 600)
  set(0, 1)
  assert.equal(last(steps(1)).handle, 0)
  set(0, 0)
  set(6, 0.54)
  assert.equal(last(steps(50)).handle, -300)
})

test('从牵引压到制动：在 0 停一下，不跳过；两个扳机都压着听制动的', () => {
  const { set, steps } = plugged()
  set(7, 1)
  steps(20)
  set(6, 1)
  const handles = steps(60).map(({ handle }) => handle)
  assert.ok(handles.filter((handle) => handle === 0).length >= 8)
  assert.ok((handles.at(-1) ?? 0) < -100)
})

test('按钮照表：左右门、关门、慢速前行、汽笛、暂停、视角；门只算一次', () => {
  const { set, steps, shell } = plugged()
  const tap = (button: number): Command[] => { set(button, 1); const seen = steps(3); set(button, 0); return [...seen, ...steps(1)] }
  const doors = (button: number) => tap(button).map(({ door }) => door).filter((door) => door !== 'none')
  assert.deepEqual([doors(14), doors(15), doors(13), doors(2)], [['openLeft'], ['openRight'], ['close'], ['requestOverride']])
  assert.deepEqual([tap(3).map(({ creep }) => creep), tap(10).map(({ horn }) => horn)], [[true, true, true, false], [true, true, true, false]])
  assert.equal(tap(1).filter(({ releaseEmergency }) => releaseEmergency).length, 1)
  tap(9)
  tap(11)
  assert.deepEqual(shell, ['pause', 'view'])
})

test('一个肩键不算，两个一起按马上紧急制动', () => {
  const { set, steps } = plugged()
  set(4, 1)
  assert.equal(last(steps(30)).emergency, false)
  set(5, 1)
  assert.equal(last(steps(1)).emergency, true)
  set(4, 0)
  assert.equal(last(steps(1)).emergency, false)
})

test('断开：通知一次，手柄清零；重新接上时按着的不算，松开重按才算', () => {
  const r = plugged()
  r.set(7, 1)
  r.steps(30)
  r.unplug()
  assert.equal(last(r.steps(5)).handle, 0)
  assert.equal(r.lost, 1)
  r.mapper.resume()
  r.plug()
  assert.equal(last(r.steps(30)).handle, 0)
  r.set(7, 0)
  r.steps(1)
  r.set(7, 1)
  assert.ok(last(r.steps(30)).handle > 0)
})

test('压着扳机时暂停：继续以后要松开重压', () => {
  const { mapper, set, steps } = plugged()
  set(7, 1)
  const { handle } = last(steps(20))
  mapper.suspend()
  steps(3)
  mapper.resume()
  assert.equal(last(steps(20)).handle, handle)
  set(7, 0)
  steps(1)
  set(7, 1)
  assert.ok(last(steps(20)).handle > handle)
})

test('盖着菜单时，十字键选、A 按，都不当驾驶键', () => {
  const { openMenu, set, steps, moves } = plugged()
  openMenu(true)
  for (const button of [13, 12, 0]) {
    set(button, 1)
    assert.equal(last(steps(1)).door, 'none')
    set(button, 0)
    steps(1)
  }
  assert.deepEqual(moves, ['next', 'previous', 'ok'])
})

test('不是标准布局的不认，也不会误报断开', () => {
  const r = rig()
  r.plug('')
  r.set(7, 1)
  assert.equal(last(r.steps(20)).handle, 0)
  r.unplug()
  r.steps(2)
  assert.equal(r.lost, 0)
})

test('十字键上：开着车时另有用处，盖着菜单时只管选', () => {
  const r = plugged()
  r.set(12, 1)
  r.steps(5)
  assert.equal(r.ups, 1, '按着不重复')
  r.set(12, 0)
  r.steps(1)
  r.openMenu(true)
  r.set(12, 1)
  r.steps(1)
  assert.deepEqual([r.ups, r.moves], [1, ['previous']])
})

test('Back 只告诉页面一次，不当驾驶键；菜单那边收下 A 时手柄不回零', () => {
  const { set, steps, openMenu, moves, pressedBack } = plugged()
  set(7, 1)
  steps(20)
  set(7, 0)
  const { handle } = last(steps(1))
  assert.ok(handle > 0)
  set(8, 1)
  assert.deepEqual(last(steps(5)), { handle, emergency: false, releaseEmergency: false, creep: false, door: 'none', horn: false })
  assert.equal(pressedBack(), 1)
  openMenu(true)
  set(0, 1)
  assert.equal(last(steps(2)).handle, handle)
  assert.deepEqual(moves, ['ok'])
})
