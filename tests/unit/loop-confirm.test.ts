import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGame, type GameListener } from '../../src/app/game.ts'
import { createStore, DEFAULT_SETTINGS, type StorageLike } from '../../src/app/store.ts'
import { createSim, runReplay, type SimOptions } from '../../src/core/index.ts'
import { createDriver, line, vehicle } from '../helpers/autodriver.ts'
import { tapsFor } from './loop-driver.ts'

// 正式界面用到的控制层：规章档发车前确认、有效事件、暂停通知

function memoryStorage(): StorageLike {
  const items = new Map<string, string>()
  return {
    get length() { return items.size },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => { items.delete(key) },
    setItem: (key, value) => { items.set(key, value) },
  }
}

/** frameMs 越大，一帧里走的步越多 */
function rig(difficulty: SimOptions['difficulty'], { frameMs = 20, needsDoorConfirmation = true, listener = {} as GameListener } = {}) {
  const storage = memoryStorage()
  const store = createStore(() => storage)
  store.saveSettings({ ...DEFAULT_SETTINGS, difficulty })
  const game = createGame({ line, vehicle, store, build: 'test', needsDoorConfirmation })
  game.subscribe(listener)
  let nowMs = 0
  const now = () => game.view.frame.current
  const frames = (count: number) => { for (let i = 0; i < count; i++) game.frame(nowMs += frameMs) }
  const until = (done: () => boolean, each: () => void = () => undefined) => {
    for (let i = 0; !done(); i++) {
      assert.ok(i < 45_000, `没有达到条件：${JSON.stringify(now())}`)
      each()
      frames(1)
    }
  }
  const driver = createDriver()
  /** 自动司机按键开车，不会替玩家确认 */
  const driveUntil = (done: () => boolean) => until(done, () => {
    for (const action of tapsFor(driver, now(), game.view.handle)) game.tap(action, nowMs)
  })
  frames(1)
  return { store, game, now, frames, until, driveUntil, tap: (action: 'close' | 'neutral' | 'openRight') => game.tap(action, nowMs), press: () => game.press('traction', 'KeyW', nowMs) }
}

test('规章档：关门前就按住牵引不放，每帧走 1 步或 12 步，锁门后都不会自己开走；确认后才走', () => {
  for (const frameMs of [20, 240]) {
    const { game, now, frames, until, tap, press } = rig('rules', { frameMs })
    tap('close')
    press()
    until(() => now().doors.locked)
    assert.ok(game.view.handle > 500, '手柄确实推着，仪表照实显示')
    frames(100)
    assert.deepEqual([now().phase, now().train.v, now().train.forceKN], ['readyToDepart', 0, 0], `每帧 ${frameMs} ms`)
    game.confirmDoors(true)
    until(() => now().train.v > 1)
    assert.equal(now().phase, 'running')
  }
})

test('规章档：确认只管这一次发车。提前点不算，下一站和重开都要重新确认', () => {
  const { game, now, frames, until, driveUntil, tap, press } = rig('rules')
  game.confirmDoors(true) // 门还开着
  tap('close')
  press()
  until(() => now().doors.locked)
  frames(50)
  assert.equal(now().phase, 'readyToDepart')
  game.confirmDoors(true)
  game.confirmDoors(false)
  frames(50)
  assert.equal(now().phase, 'readyToDepart', '撤回后仍不放行')
  game.confirmDoors(true)
  driveUntil(() => now().phase === 'readyToDepart' && now().stop.stationIndex === 1)
  driveUntil(() => game.view.handle > 0)
  frames(100)
  assert.equal(now().phase, 'readyToDepart', '第二站没确认')
  game.confirmDoors(true)
  driveUntil(() => now().phase === 'running' && now().train.v > 5)
  assert.equal(game.restartSection(), true)
  press()
  frames(100)
  assert.deepEqual([now().phase, now().train.v], ['readyToDepart', 0], '重开后没确认')
  game.confirmDoors(true)
  frames(100)
  assert.equal(now().phase, 'running')
  game.restartTrip()
  tap('close')
  until(() => now().doors.locked)
  press()
  frames(100)
  assert.equal(now().phase, 'readyToDepart', '从头再开后没确认')
})

test('规章档的录像：存下的就是真正起作用的指令，能原样重放', () => {
  const { game, store, now, driveUntil, press, frames } = rig('rules')
  driveUntil(() => now().phase === 'readyToDepart')
  press()
  frames(100)
  assert.ok(game.view.handle > 0 && now().phase === 'readyToDepart')
  driveUntil(() => {
    if (now().phase === 'readyToDepart') game.confirmDoors(true)
    return game.view.card !== null
  })
  const best = store.loadBest(line.id, { from: 0, to: 2 }) ?? assert.fail('没有最佳回放')
  assert.equal(runReplay(best.replay, createSim(line, vehicle, best.replay.options)).isSame, true)
})

test('体验档、正式档不用确认；没有确认按钮的界面（调试页）规章档也照旧', () => {
  for (const [difficulty, needsDoorConfirmation] of [['easy', true], ['driver', true], ['rules', false]] as const) {
    const { now, until, tap, press } = rig(difficulty, { needsDoorConfirmation })
    tap('close')
    until(() => now().doors.locked)
    press()
    until(() => now().train.v > 1)
  }
})

test('events()：给出这一趟有效的事件，重开后作废段不在里面，从头再开清空', () => {
  const { game, now, frames, driveUntil, tap } = rig('driver')
  driveUntil(() => now().phase === 'running' && now().stop.stationIndex === 2)
  driveUntil(() => now().stop.distanceM < 700)
  tap('openRight')
  frames(1)
  const before = game.events()
  assert.ok(before.some(({ type }) => type === 'doorRefused'))
  assert.equal(game.restartSection(), true)
  const { tick } = now()
  const after = game.events()
  assert.deepEqual(after, before.filter((event) => event.tick < tick))
  assert.ok(after.some(({ type }) => type === 'arrived') && !after.some(({ type }) => type === 'doorRefused'))
  const { length } = after
  driveUntil(() => now().phase === 'running')
  assert.ok(game.events().length > length && after.length === length, '取走的那份之后不会再变')
  game.restartTrip()
  assert.deepEqual(game.events(), [])
})

test('暂停通知：当场就到，不等下一帧；失焦覆盖玩家暂停；重开和继续通知解除；没变化不重复', () => {
  const seen: (string | null)[] = []
  const { game, now, driveUntil } = rig('driver', { listener: { onPauseChange: (pausedBy) => { seen.push(pausedBy) } } })
  driveUntil(() => now().phase === 'running')
  game.resume()
  assert.deepEqual(seen, [])
  game.tap('pause', 0)
  assert.deepEqual(seen, ['player'])
  game.pause()
  game.interrupt()
  game.interrupt()
  assert.deepEqual(seen, ['player', 'interrupted'])
  game.tap('pause', 0)
  assert.deepEqual(seen.splice(0), ['player', 'interrupted', null])
  game.pause()
  game.restartSection()
  assert.deepEqual(seen.splice(0), ['player', null])
  game.restartTrip()
  assert.deepEqual(seen, [], '没暂停时重开不用通知')
})
