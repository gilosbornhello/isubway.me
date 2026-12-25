import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadPackages, PackageError } from '../../src/app/data.ts'
import { createGame, type Game, type GameView } from '../../src/app/game.ts'
import { connectPage } from '../../src/app/page.ts'
import { createStore, DEFAULT_SETTINGS, type Section, type StorageLike, type Store } from '../../src/app/store.ts'
import { commandsFrom, createRecorder, createSim, runReplay, score, type SimEvent } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS, rebind, type DriveAction, type ShellAction } from '../../src/input/actions.ts'
import { createDriver, line, vehicle } from '../helpers/autodriver.ts'
import { tapsFor } from './loop-driver.ts'

const FRAME_MS = 20

function memoryStorage(): StorageLike & { full: boolean } {
  const items = new Map<string, string>()
  return {
    full: false,
    get length() { return items.size },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => { items.delete(key) },
    setItem(key, value) {
      if (this.full) throw new DOMException('写满了', 'QuotaExceededError')
      items.set(key, value)
    },
  }
}

function rig(settings: Partial<typeof DEFAULT_SETTINGS> = {}) {
  const storage = memoryStorage()
  const store = createStore(() => storage)
  store.saveSettings({ ...DEFAULT_SETTINGS, ...settings })
  const game = createGame({ line, vehicle, store, build: 'test' })
  const events: SimEvent[] = [], shell: ShellAction[] = [], views: GameView[] = []
  game.subscribe({ onEvents: (list) => events.push(...list), onShellAction: (action) => shell.push(action), onFrame: (view) => views.push(view) })
  let nowMs = 0
  const now = () => game.view.frame.current
  const tap = (action: DriveAction) => game.tap(action, nowMs)
  const frames = (count: number) => { for (let i = 0; i < count; i++) game.frame(nowMs += FRAME_MS) }
  /** 自动司机按键开车，直到条件成立 */
  const driveUntil = (done: () => boolean, driver = createDriver()) => {
    for (let i = 0; i < 45_000; i++) {
      if (done()) return
      for (const action of tapsFor(driver, now(), game.view.handle)) tap(action)
      frames(1)
    }
    assert.fail(`15 分钟内没有达到条件：${JSON.stringify(now())}`)
  }
  frames(1)
  return { storage, store, game, events, shell, views, now, tap, frames, driveUntil }
}
const codesOf = ({ view }: Game) => (view.card?.reasons ?? []).map(({ code, station }) => `${code}@${station ?? '-'}`)

test('只用按键从徐家汇开到常熟路：默认满员，出结算，成绩和最佳回放存下', () => {
  const { game, store, events, driveUntil } = rig()
  driveUntil(() => game.view.card !== null)
  const { card, saved, problems } = game.view
  assert.ok(card?.isFinished && saved === true && problems.length === 0)
  const errors = events.flatMap((event) => event.type === 'arrived' ? [event.errorM] : [])
  assert.ok(errors.length >= 2 && Math.abs(errors.at(-1) ?? 9) <= 0.25)
  const [run] = store.loadRuns()
  assert.deepEqual([run?.card.total, run?.load, run?.difficulty, run?.section], [card.total, 'AW2', 'driver', { from: 0, to: 2 }])
  const best = store.loadBest(line.id, { from: 0, to: 2 }) ?? assert.fail('没有最佳回放')
  assert.deepEqual([best.total, best.start], [card.total, null])
  assert.equal(runReplay(best.replay, createSim(line, vehicle, best.replay.options)).isSame, true)
  assert.deepEqual([game.view.history.runs.length, game.view.history.best?.total], [1, card.total])
  console.log(`  ${best.replay.finalTick} 步，${card.total} 分，误差 ${errors.map((errorM) => errorM.toFixed(3)).join('、')} m`)
})

test('从发车点重开：前段的失分留着，作废段的违规抹掉，新回放带初态能重放', () => {
  const { game, store, now, tap, frames, driveUntil } = rig()
  driveUntil(() => now().phase === 'stopped' && now().stop.stationIndex === 1)
  tap('openRight') // 前段的错侧，要留下
  driveUntil(() => now().phase === 'running' && now().stop.stationIndex === 2)
  const departedTick = now().tick
  driveUntil(() => now().stop.distanceM < 700)
  tap('openLeft') // 作废段里行驶中开门，要抹掉
  frames(1)
  assert.equal(game.restartSection(), true)
  const { current } = game.view.frame
  assert.deepEqual([current.phase, current.train.v, current.train.handle, game.view.handle, current.stop.stationIndex], ['readyToDepart', 0, 0, 0, 1])
  assert.ok(current.tick < departedTick)
  driveUntil(() => game.view.card !== null)
  const codes = codesOf(game)
  assert.ok(codes.includes('wrongSide@1'), codes.join())
  assert.ok(!codes.some((code) => code.startsWith('openedMoving') || code.startsWith('notReached')), codes.join())

  const best = store.loadBest(line.id, { from: 1, to: 2 }) ?? assert.fail('没有最佳回放')
  assert.equal(best.start?.stationIndex, 1)
  assert.equal(runReplay(best.replay, createSim(line, vehicle, best.replay.options, best.start ?? undefined)).isSame, true)
  assert.equal(store.loadBest(line.id, { from: 0, to: 2 }), null, '中途重开过，不能当作从头开的回放')
  assert.ok(best.total >= (game.view.card?.total ?? 100), '区间分不含前段的失分')
  assert.equal(store.loadRuns().length, 1)
})

const FIRST = { from: 0, to: 1 }, SECOND = { from: 1, to: 2 }, WHOLE = { from: 0, to: 2 }

/** 读出一段的最佳，从它自己的初态重放，再用放出来的事件和曲线重新算分 */
function replayed(store: Store, { from, to }: Section) {
  const best = store.loadBest(line.id, { from, to }) ?? assert.fail(`没有 ${from}→${to} 的最佳回放`)
  const { start, replay } = best
  const sim = createSim(line, vehicle, replay.options, start ?? undefined)
  const recorder = createRecorder({ build: 'test', line, vehicle, options: replay.options }, sim)
  const events: SimEvent[] = []
  for (const command of commandsFrom(replay, start?.tick ?? 0)) events.push(...recorder.step(command))
  const { finalTick, finalHash } = recorder.finish()
  const own = events.map((event) => ('station' in event ? { ...event, station: event.station - from } : event))
  const { total } = score(own, recorder.samples, { ...line, stations: line.stations.slice(from, to + 1) })
  assert.deepEqual([finalTick, finalHash], [replay.finalTick, replay.finalHash], `${from}→${to} 重放的终点`)
  assert.equal(total, best.total, `${from}→${to} 的分数要与它的回放相符`)
  return { best, events, end: sim.snapshot() }
}

test('正常跑完：两段各有自己的最佳回放，从发车那一刻的真实状态起，到各自的站开完门为止', () => {
  const { game, store, views, driveUntil } = rig()
  driveUntil(() => game.view.card !== null)
  const first = replayed(store, FIRST), second = replayed(store, SECOND), whole = replayed(store, WHOLE)
  assert.deepEqual([first.end.phase, first.end.stop.stationIndex, first.end.doors.state], ['dwell', 1, 'open'])
  assert.deepEqual([second.end.phase, second.end.stop.stationIndex], ['finished', 2])
  for (const [{ best, events }, from] of [[first, 0], [second, 1]] as const) {
    const { start, replay } = best
    assert.ok(start && start.train.v === 0)
    assert.equal(start.stationIndex, from)
    assert.deepEqual(events.filter(({ type }) => type === 'departed').map(({ tick }) => tick), [start.tick], '第一步就发车，只发这一次')
    assert.deepEqual(events.at(-1)?.type, from === 0 ? 'doorOpened' : 'finished')
    // 列车与动车前最后一次显示的逐项相同；手柄已是发车那一步读入的指令
    const shown = views.find(({ frame }) => frame.current.tick === start.tick)?.frame.current.train ?? assert.fail('没有那一步的画面')
    assert.deepEqual(start.train, { x: shown.x, v: shown.v, a: shown.a, forceKN: shown.forceKN })
    assert.deepEqual([start.handle, replay.commands[0]?.[1].handle], [1000, 1000])
    console.log(`  ${from}→${from + 1}：${start.tick}→${replay.finalTick} 步，${best.total} 分`)
  }
  assert.ok(first.best.replay.finalTick < (second.best.start?.tick ?? 0), '两段不重叠')
  assert.equal(second.best.replay.finalHash, whole.best.replay.finalHash)
})

test('发车前已有预载力：先拉满制动再推满牵引，两段的初态都带着那一刻的力，当成 0 就放不对', () => {
  const { game, store, driveUntil } = rig()
  const base = createDriver()
  let braked = 0
  driveUntil(() => game.view.card !== null, (now) => {
    braked = now.phase === 'readyToDepart' ? braked + 1 : 0
    return { ...base(now), ...(braked > 0 && braked <= 100 && { handle: -1000 }) }
  })
  for (const section of [FIRST, SECOND]) {
    const { start, replay } = replayed(store, section).best
    assert.ok(start && start.train.forceKN !== 0)
    const zeroed = { ...start, handle: 0, train: { ...start.train, a: 0, forceKN: 0 } }
    assert.equal(runReplay(replay, createSim(line, vehicle, replay.options, zeroed)).isSame, false)
    console.log(`  预载 ${section.from}→${section.to}：${start.train.forceKN.toFixed(3)} kN`)
  }
})

test('区间分只看本段：前段错侧、后段行驶中开门，各扣各的', () => {
  const { game, store, now, tap, driveUntil } = rig()
  driveUntil(() => now().phase === 'stopped' && now().stop.stationIndex === 1)
  tap('openRight')
  driveUntil(() => now().phase === 'running' && now().stop.stationIndex === 2 && now().stop.distanceM < 700)
  tap('openLeft')
  driveUntil(() => game.view.card !== null)
  const refusals = (section: Section) => replayed(store, section).events.flatMap((event) => event.type === 'doorRefused' ? [event.reason] : [])
  assert.deepEqual([refusals(FIRST), refusals(SECOND)], [['wrongSide'], ['moving']])
  assert.equal(replayed(store, WHOLE).best.total, game.view.card?.total)
})

test('重开后段：前段的最佳照样保留，后段只有重开后的；分数和回放相符', () => {
  const { game, store, now, tap, driveUntil } = rig()
  driveUntil(() => now().phase === 'running' && now().stop.stationIndex === 2 && now().stop.distanceM < 700)
  tap('openLeft') // 会作废
  driveUntil(() => now().stop.distanceM < 600)
  const abandonedTick = now().tick
  game.restartSection()
  const restartTick = now().tick
  driveUntil(() => game.view.card !== null)
  const first = replayed(store, FIRST), second = replayed(store, SECOND)
  assert.ok(first.best.replay.finalTick < restartTick && restartTick < abandonedTick)
  assert.ok((second.best.start?.tick ?? 0) >= restartTick)
  assert.ok(second.events.every(({ type }) => type !== 'doorRefused'))
  assert.equal(store.loadBest(line.id, WHOLE), null)
})

test('到站后又退回重开的那一段作废：不存它，哪怕分数更高；没开到终点什么都不存', () => {
  const { game, store, now, tap, driveUntil } = rig()
  driveUntil(() => now().phase === 'dwell' && now().stop.stationIndex === 1)
  assert.equal(store.loadBest(line.id, FIRST), null)
  game.restartSection()
  assert.equal(now().stop.stationIndex, 0)
  driveUntil(() => now().phase === 'stopped' && now().stop.stationIndex === 1)
  tap('openRight')
  driveUntil(() => game.view.card !== null)
  assert.deepEqual(replayed(store, FIRST).events.filter(({ type }) => type === 'doorRefused').length, 1)
  replayed(store, SECOND)
  assert.equal(replayed(store, WHOLE).best.start?.stationIndex, 0, '从始发站发车点重开，仍是整趟')
})

test('作废的采样也要丢掉：重开后曲线步号递增、不重复', () => {
  const { game, now, driveUntil } = rig()
  driveUntil(() => now().phase === 'running' && now().train.v > 10)
  game.restartSection()
  driveUntil(() => now().train.v > 5)
  const ticks = game.samples().map(({ tick }) => tick)
  assert.ok(ticks.length > 50 && ticks.every((tick, i) => i === 0 || tick > (ticks[i - 1] ?? Infinity)))
})

test('还没发车时没有区间可重开；从头再开回到始发站', () => {
  const { game, now, tap, driveUntil } = rig()
  assert.deepEqual([game.view.canRestartSection, game.restartSection()], [false, false])
  driveUntil(() => now().train.v > 5)
  assert.equal(game.view.canRestartSection, true)
  tap('traction')
  game.restartTrip()
  assert.deepEqual([now().tick, now().phase, game.view.handle, game.view.canRestartSection, game.view.card], [0, 'dwell', 0, false, null])
})

test('越站失败：给出成绩但不存；重开后可接着开', () => {
  const { game, store, now, tap, frames, driveUntil } = rig()
  driveUntil(() => now().phase === 'readyToDepart')
  for (let i = 0; i < 20; i++) tap('traction')
  for (let i = 0; i < 20_000 && !game.view.card; i++) {
    if (now().atc.needHandleNeutral) { tap('neutral'); for (let k = 0; k < 20; k++) tap('traction') }
    frames(1)
  }
  assert.deepEqual([now().phase, game.view.card?.isFinished, game.view.saved], ['failed', false, null])
  assert.deepEqual(store.loadRuns(), [])
  assert.equal(game.restartSection(), true)
  assert.equal(game.view.card, null)
  driveUntil(() => now().train.v > 5)
})

test('暂停键来回切换，挑错键暂停并通知界面，视角键只通知', () => {
  const { game, shell } = rig()
  game.press('pause', 'KeyP', 0)
  assert.equal(game.view.frame.pausedBy, 'player')
  game.press('pause', 'KeyP', 0)
  assert.equal(game.view.frame.pausedBy, null)
  game.press('view', 'KeyC', 0)
  assert.equal(game.view.frame.pausedBy, null)
  game.press('report', 'KeyM', 0)
  assert.equal(game.view.frame.pausedBy, 'player')
  assert.deepEqual(shell, ['view', 'report'])
})

test('失焦暂停后手柄为 0；暂停中重开，直接可操作', () => {
  const { game, now, tap, frames, driveUntil } = rig()
  driveUntil(() => now().train.v > 5)
  game.interrupt()
  assert.deepEqual([game.view.frame.pausedBy, game.view.handle], ['interrupted', 0])
  const { tick } = now()
  frames(100)
  assert.equal(now().tick, tick)
  game.restartSection()
  assert.equal(game.view.frame.pausedBy, null)
  tap('traction')
  frames(3)
  assert.equal(now().train.handle, 50)
})

test('在事件通知里重开：同一帧不再推进旧的一趟', () => {
  const { game, now, tap } = rig()
  let count = 0
  game.subscribe({ onEvents: () => { if (count++ === 0) game.restartTrip() } })
  tap('close')
  game.frame(250)
  assert.deepEqual([count, now().tick, now().doors.state], [1, 0, 'open'])
})

test('体验档停准后自动开正确一侧，其他档不开', () => {
  for (const [difficulty, expected] of [['easy', 'dwell'], ['driver', 'stopped']] as const) {
    const { now, frames, driveUntil } = rig({ difficulty })
    driveUntil(() => now().phase === 'stopped' && now().stop.alignment === 'ok')
    frames(200)
    assert.equal(now().phase, expected, difficulty)
  }
})

test('存不下成绩时照样结算，给出告警状态', () => {
  const { game, storage, driveUntil } = rig()
  storage.full = true
  driveUntil(() => game.view.card !== null)
  assert.equal(game.view.saved, false)
  assert.deepEqual(game.view.problems, [{ area: 'runs', reason: 'full' }, { area: 'best', reason: 'full' }])
})

/** 假窗口：记下监听数量，帧由测试手动推 */
class FakeWindow extends EventTarget {
  listeners = 0
  frame: ((nowMs: number) => void) | null = null
  override addEventListener(...args: Parameters<EventTarget['addEventListener']>) { this.listeners++; super.addEventListener(...args) }
  override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>) { this.listeners--; super.removeEventListener(...args) }
  requestAnimationFrame(callback: (nowMs: number) => void) { this.frame = callback; return 1 }
  cancelAnimationFrame() { this.frame = null }
  key(type: 'keydown' | 'keyup', code: string) { this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code, repeat: false })) }
}

test('接上页面：重开多少次都不多绑监听，按一下只算一下；改键下一帧生效；拆下干净', () => {
  const { game } = rig()
  const view = new FakeWindow()
  const stop = connectPage(game, view, Object.assign(new EventTarget(), { hidden: false }), (error) => { throw error })
  const { listeners } = view
  for (let i = 0; i < 20; i++) game.restartTrip()
  assert.equal(view.listeners, listeners)
  const step = () => view.frame?.(performance.now() + (elapsedMs += 100))
  let elapsedMs = 0
  step()
  view.key('keydown', 'KeyW')
  view.key('keyup', 'KeyW')
  step()
  assert.equal(game.view.handle, 50)
  const changed = rebind(DEFAULT_BINDINGS, 'traction', ['KeyI'])
  assert.ok(changed.ok)
  assert.equal(game.changeSettings({ ...game.settings, bindings: changed.bindings }), true)
  step()
  for (const code of ['KeyW', 'KeyI']) { view.key('keydown', code); view.key('keyup', code) }
  step()
  assert.equal(game.view.handle, 100)
  view.dispatchEvent(new Event('blur'))
  assert.equal(game.view.frame.pausedBy, 'interrupted')
  stop()
  assert.deepEqual([view.listeners, view.frame], [0, null])
})

test('帧里出错：停下循环并报告，不再继续跑', () => {
  const { game } = rig()
  const view = new FakeWindow()
  const errors: unknown[] = []
  connectPage(game, view, Object.assign(new EventTarget(), { hidden: false }), (error) => errors.push(error))
  game.subscribe({ onFrame: () => { throw new Error('画面坏了') } })
  view.frame?.(1000)
  assert.deepEqual([errors.length, view.frame, view.listeners], [1, null, 0])
})

test('数据载入：读不到、不是 JSON、校验不过，都说明是哪个文件', async () => {
  const urls = { lineUrl: '/line.json', vehicleUrl: '/vehicle.json' }
  const cases: [string, () => Response][] = [
    ['读不到', () => new Response('', { status: 404 })], ['断网', () => { throw new TypeError('断网') }],
    ['不是 JSON', () => new Response('<html>')], ['校验不过', () => new Response('{}')],
  ]
  for (const [name, respond] of cases) {
    await assert.rejects(loadPackages(urls, async () => respond()), (error) => error instanceof PackageError && error.file === '/line.json', name)
  }
})
