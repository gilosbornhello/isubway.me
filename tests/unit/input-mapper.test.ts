import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Command } from '../../src/core/index.ts'
import type { Action } from '../../src/input/actions.ts'
import { createMapper, type Mapper } from '../../src/input/mapper.ts'

// 第 n 步的时刻是 20n 毫秒。按键时刻都避开整步，免得测到浮点误差

const STEP_MS = 20

function rig() {
  const shell: Action[] = []
  const mapper = createMapper({ onShellAction: (action) => shell.push(action) })
  let step = 0
  /** 走到 untilMs（含），返回这期间每一步的指令 */
  const run = (untilMs: number): Command[] => {
    const commands: Command[] = []
    while ((step + 1) * STEP_MS <= untilMs) commands.push(mapper.next(++step * STEP_MS))
    return commands
  }
  const last = (untilMs: number) => run(untilMs).at(-1) ?? assert.fail('没有走步')
  return { mapper, shell, run, last }
}
const press = (mapper: Mapper, action: Action, fromMs: number, toMs: number) => {
  mapper.press(action, 'test', fromMs)
  mapper.release(action, 'test', toMs)
}
const handles = (commands: readonly Command[]) => commands.map(({ handle }) => handle)
const doorsIn = (commands: readonly Command[]) => commands.map(({ door }) => door).filter((door) => door !== 'none')
const bits = (values: readonly boolean[]) => values.map(Number).join('')

test('没有输入时全部为零', () => {
  assert.deepEqual(rig().last(20), { handle: 0, emergency: false, releaseEmergency: false, creep: false, door: 'none', horn: false })
})

test('单按走 5%，松开后停住，两端不越界', () => {
  const { mapper, run, last } = rig()
  press(mapper, 'traction', 1, 90)
  assert.deepEqual(new Set(handles(run(1000))), new Set([50]))
  for (let i = 0; i < 25; i++) press(mapper, 'traction', 1001 + i * 2, 1002 + i * 2)
  assert.equal(last(1100).handle, 1000)
  for (let i = 0; i < 45; i++) press(mapper, 'brake', 1101 + i * 2, 1102 + i * 2)
  assert.equal(last(1200).handle, -1000)
})

test('按住：0.25 秒内只走一格，之后每秒 60%', () => {
  const { mapper, run } = rig()
  mapper.press('traction', 'test', 1)
  const seen = handles(run(1260))
  // 满 0.25 秒是 251 毫秒，之后的第一步在 260 毫秒，即第 13 步
  assert.deepEqual(new Set(seen.slice(0, 12)), new Set([50]))
  assert.equal(seen[12], 62)
  assert.equal(seen[62], 662, '1 秒整走 600')
  mapper.release('traction', 'test', 1261)
  assert.deepEqual(new Set(handles(run(1600))), new Set([662]), '松开就停')
})

test('按住经过 0：停 150 毫秒再继续，不会跳过去', () => {
  const { mapper, run } = rig()
  for (const ms of [1, 3, 5]) press(mapper, 'traction', ms, ms + 1)
  run(100)
  mapper.press('brake', 'test', 101) // 150 → 100，再连续走
  const seen = handles(run(1000))
  assert.equal(seen.filter((handle) => handle === 0).length, 8, '8 步 160 毫秒，是不短于 150 的最少整步')
  assert.equal(seen[seen.lastIndexOf(0) + 1], -12)
  assert.ok(Math.min(...seen.filter((handle) => handle > 0)) < 12)
})

test('从全牵引按到全制动、再按回来，每一趟都经过 0', () => {
  const { mapper, run } = rig()
  mapper.press('traction', 'test', 1)
  assert.equal(run(3000).at(-1)?.handle, 1000)
  mapper.release('traction', 'test', 3001)
  mapper.press('brake', 'test', 3002)
  const down = handles(run(8000))
  mapper.release('brake', 'test', 8001)
  mapper.press('traction', 'test', 8002)
  const up = handles(run(13000))
  assert.deepEqual([down.at(-1), up.at(-1)], [-1000, 1000])
  for (const seen of [down, up]) assert.equal(seen.filter((handle) => handle === 0).length, 8)
})

test('单按跨过 0 也先停在 0，再按一次才过去', () => {
  const { mapper, last } = rig()
  mapper.press('traction', 'test', 1)
  assert.equal(last(260).handle, 62)
  mapper.release('traction', 'test', 261)
  for (const [i, expected] of [12, 0, -50].entries()) {
    press(mapper, 'brake', 301 + i * 100, 302 + i * 100)
    assert.equal(last(340 + i * 100).handle, expected)
  }
})

test('两个方向都按住时听后按的；松开后按的，不会自己走回去', () => {
  const { mapper, run, last } = rig()
  mapper.press('traction', 'test', 1)
  const top = last(1000).handle
  press(mapper, 'brake', 1001, 1500)
  const after = last(1520).handle
  assert.ok(after < top - 50)
  assert.deepEqual(new Set(handles(run(3000))), new Set([after]))
})

test('回 0 立即生效，还按着的牵引不会接着走', () => {
  const { mapper, run } = rig()
  mapper.press('traction', 'test', 1)
  run(1000)
  press(mapper, 'neutral', 1001, 1050)
  assert.deepEqual(new Set(handles(run(3000))), new Set([0]))
})

test('同一动作两个来源都按着，松开一个仍算按住', () => {
  const { mapper, last } = rig()
  mapper.press('horn', 'KeyH', 1)
  mapper.press('horn', 'button', 2)
  mapper.release('horn', 'KeyH', 30)
  assert.equal(last(60).horn, true)
  mapper.release('horn', 'button', 61)
  assert.equal(last(80).horn, false)
})

test('紧急制动：按住不到 0.3 秒无效，满 0.3 秒生效到松开', () => {
  const { mapper, run } = rig()
  press(mapper, 'emergency', 1, 300)
  assert.ok(run(1000).every(({ emergency }) => !emergency))
  mapper.press('emergency', 'test', 1001)
  const seen = run(1400).map(({ emergency }) => emergency)
  assert.equal(seen.indexOf(true), 15, '1301 毫秒之后的第一步，在 1320 毫秒')
  assert.ok(seen.slice(15).every(Boolean))
  mapper.release('emergency', 'test', 1401)
  assert.ok(run(2000).every(({ emergency }) => !emergency))
})

test('紧急制动：卡顿时按满 0.3 秒又松开，补发恰好一步', () => {
  const { mapper } = rig()
  press(mapper, 'emergency', 1, 450)
  assert.deepEqual([500, 520, 540].map((ms) => mapper.next(ms).emergency), [true, false, false])
})

test('车门和缓解是边沿：各占一步，按顺序，不丢不重', () => {
  const { mapper, run } = rig()
  const doors = ['close', 'openLeft', 'openRight', 'requestOverride', 'close'] as const
  for (const action of [...doors, 'releaseEmergency', 'releaseEmergency'] as const) press(mapper, action, 1, 2)
  const seen = run(400)
  assert.deepEqual(doorsIn(seen), doors)
  assert.equal(seen.filter(({ releaseEmergency }) => releaseEmergency).length, 2)
})

test('车门键按住不放也只算一次', () => {
  const { mapper, run } = rig()
  mapper.press('openLeft', 'test', 1)
  assert.deepEqual(doorsIn(run(2000)), ['openLeft'])
})

test('慢速前行、汽笛按住期间有效；一步之内按下又松开也占一步', () => {
  const { mapper, run } = rig()
  press(mapper, 'creep', 1, 95)
  press(mapper, 'horn', 96, 97)
  const seen = run(200)
  assert.equal(bits(seen.map(({ creep }) => creep)), '1111000000')
  assert.equal(bits(seen.map(({ horn }) => horn)), '0000100000')
})

test('还没到时刻的按键留到后面的步', () => {
  const { mapper, run } = rig()
  press(mapper, 'close', 41, 42)
  assert.deepEqual(run(80).map(({ door }) => door), ['none', 'none', 'close', 'none'])
})

test('视角、挑错、暂停立即转出去，不进指令，暂停期间也有效', () => {
  const { mapper, shell, last } = rig()
  for (const action of ['view', 'report', 'pause'] as const) assert.equal(mapper.press(action, 'test', 1), true)
  mapper.suspend()
  mapper.press('pause', 'test', 2)
  assert.deepEqual(shell, ['view', 'report', 'pause', 'pause'])
  mapper.resume()
  assert.equal(last(20).door, 'none')
})

test('暂停：松开所有键，手柄位置和已按下的边沿保留；暂停中按驾驶键无效', () => {
  const { mapper, run, last } = rig()
  mapper.press('traction', 'test', 1)
  mapper.press('horn', 'test', 1)
  const { handle } = last(1000)
  press(mapper, 'close', 1001, 1002)
  mapper.press('emergency', 'test', 1003)
  mapper.suspend()
  assert.equal(mapper.press('openLeft', 'test', 1500), false)
  mapper.resume()
  const seen = run(3000)
  assert.deepEqual(new Set(handles(seen)), new Set([handle]))
  assert.deepEqual(doorsIn(seen), ['close'])
  assert.ok(seen.every(({ horn, emergency }) => !horn && !emergency))
})

test('失焦清零：手柄、按住、排队全部清掉，继续后要重新按', () => {
  const { mapper, run, last } = rig()
  mapper.press('traction', 'test', 1)
  run(1000)
  press(mapper, 'close', 1001, 1002)
  mapper.reset()
  assert.equal(mapper.handle, 0)
  assert.equal(mapper.press('traction', 'test', 1500), false)
  mapper.resume()
  const seen = run(3000)
  assert.deepEqual([new Set(handles(seen)), doorsIn(seen)], [new Set([0]), []])
  press(mapper, 'traction', 3021, 3022)
  assert.equal(last(3040).handle, 50)
})
