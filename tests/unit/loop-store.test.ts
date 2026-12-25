import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createStore, DEFAULT_SETTINGS, type BestRun, type ReportRecord, type RunRecord, type StorageLike } from '../../src/app/store.ts'
import { createRecorder, createSim, MAX_POINTS, restartFromDeparture, runReplay, score, type Replay } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS, rebind } from '../../src/input/actions.ts'
import { createDriver, drive, line, options, vehicle } from '../helpers/autodriver.ts'
import { driveTrip, tripUrl } from '../reference/replays/trips.ts'

const RUNS = 'itrain:v1:runs'
const SETTINGS = 'itrain:v1:settings'
const BEST = 'itrain:v1:best:cn-shanghai-1:0-2'
const WHOLE = { from: 0, to: 2 }

/** 与浏览器一样按键名加内容的字数算配额，写不下就抛错并保留旧值 */
class FakeStorage implements StorageLike {
  readonly items = new Map<string, string>()
  quota = Infinity
  /** 不为 null 时，每次写入都抛它 */
  writeError: Error | null = null
  writes: string[] = []
  get length() { return this.items.size }
  key(index: number) { return [...this.items.keys()][index] ?? null }
  getItem(key: string) { return this.items.get(key) ?? null }
  removeItem(key: string) { this.items.delete(key) }
  setItem(key: string, value: string) {
    this.writes.push(key)
    if (this.writeError) throw this.writeError
    if (this.used - (this.items.has(key) ? key.length + (this.items.get(key) ?? '').length : 0) + key.length + value.length > this.quota) {
      throw new DOMException('写满了', 'QuotaExceededError')
    }
    this.items.set(key, value)
  }
  get used() { return [...this.items].reduce((sum, [key, value]) => sum + key.length + value.length, 0) }
}

function rig(storage = new FakeStorage()) {
  let changes = 0
  const store = createStore(() => storage, () => changes++)
  return { storage, store, changes: () => changes }
}

/** 总分依次填进五项，每项不超过满分 */
const runOf = (total: number): RunRecord => {
  let left = total
  const take = (item: keyof typeof MAX_POINTS): number => {
    const points = Math.min(MAX_POINTS[item], left)
    left -= points
    return points
  }
  const items = { stop: take('stop'), smooth: take('smooth'), speed: take('speed'), schedule: take('schedule'), doors: take('doors') }
  return {
    lineId: line.id, lineHash: line.hash, vehicleId: vehicle.id, vehicleHash: vehicle.hash,
    section: WHOLE, load: 'AW2', difficulty: 'rules',
    card: { items, total, medal: null, isFinished: false },
  }
}
const totals = (runs: readonly RunRecord[]) => runs.map(({ card }) => card.total)
const ideal = JSON.parse(readFileSync(tripUrl('ideal'), 'utf8')) as Replay // 格式由 replay-trips.test.ts 核对
const bestOf = (total: number, replay = ideal): BestRun => ({ total, start: null, replay })
const report: ReportRecord = {
  lineId: line.id, lineHash: line.hash, category: 'grade', note: '这里像是下坡', clockS: 12.5, x: 11000, speedMs: 15,
  evidence: [{ field: 'profile', level: 'inferred' }], screenshot: null,
}

test('五类数据都能存回，键名都带前缀', () => {
  const { storage, store } = rig()
  const settings = { ...DEFAULT_SETTINGS, difficulty: 'easy', maxTrips: 3 } as const
  assert.equal(store.saveSettings(settings), true)
  assert.equal(store.addRun(runOf(40)), true)
  assert.equal(store.offerBest(WHOLE, bestOf(90)), 'saved')
  assert.equal(store.saveReports([report]), true)
  assert.equal(store.saveHints(['closeDoors', 'brake']), true)
  assert.deepEqual([...storage.items.keys()].sort(), [BEST, 'itrain:v1:hints', 'itrain:v1:reports', RUNS, SETTINGS])
  // 换一个 store，等于重新打开页面
  const again = rig(storage).store
  assert.deepEqual(again.loadSettings(), settings)
  assert.deepEqual(again.loadRuns(), [runOf(40)])
  assert.deepEqual(again.loadBest(line.id, WHOLE), bestOf(90))
  assert.deepEqual(again.loadReports(), [report])
  assert.deepEqual(again.loadHints(), ['closeDoors', 'brake'])
  assert.deepEqual(again.problems, [])
})

test('空的存储给默认值，不算问题', () => {
  const { store } = rig()
  assert.deepEqual([store.loadSettings(), store.loadRuns(), store.loadBest(line.id, WHOLE), store.loadReports(), store.loadHints()], [DEFAULT_SETTINGS, [], null, [], []])
  assert.deepEqual(store.problems, [])
})

test('只留最近 20 趟，由旧到新，难度和成绩都在；真的评分结果能存', () => {
  const { store } = rig()
  const trip = driveTrip('ideal')
  const { items, total, medal, isFinished } = score(trip.events, trip.samples, line)
  for (let i = 1; i <= 24; i++) assert.equal(store.addRun(runOf(i)), true)
  assert.equal(store.addRun({ ...runOf(1), difficulty: 'driver', card: { items, total, medal, isFinished } }), true)
  const runs = store.loadRuns()
  assert.deepEqual(totals(runs), [...Array.from({ length: 19 }, (_, i) => i + 6), 100])
  assert.deepEqual([runs[0]?.difficulty, runs.at(-1)?.difficulty, runs.at(-1)?.card.medal], ['rules', 'driver', 'gold'])
})

test('存进去的只有登记过的字段，多带的一律去掉', () => {
  const { storage, store } = rig()
  const extra = { playerName: '不该出现' }
  const { card } = runOf(10)
  store.addRun({ ...runOf(10), ...extra, card: { ...card, ...extra } } as RunRecord)
  store.offerBest(WHOLE, { ...bestOf(10), ...extra, replay: { ...ideal, ...extra } } as BestRun)
  store.saveSettings({ ...DEFAULT_SETTINGS, ...extra } as typeof DEFAULT_SETTINGS)
  store.saveReports([{ ...report, ...extra } as ReportRecord])
  assert.equal(storage.items.size, 4)
  for (const text of storage.items.values()) assert.ok(!/playerName|不该出现/.test(text))
})

test('写入结构不对的数据是程序错误，直接抛出，不碰存储', () => {
  const { storage, store } = rig()
  const { card } = runOf(10)
  assert.throws(() => store.addRun({ ...runOf(10), card: { ...card, total: 11 } }), RangeError, '五项之和不等于总分')
  assert.throws(() => store.addRun({ ...runOf(10), card: { ...card, items: { ...card.items, stop: 0, smooth: 26 }, total: 26 } }), RangeError, '平稳最多 25')
  assert.throws(() => store.addRun({ ...runOf(10), lineId: 'a:b' }), RangeError, '冒号会混淆键名')
  assert.throws(() => store.offerBest({ from: 1, to: 2 }, bestOf(10)), RangeError, '回放不是从这一站出发')
  assert.deepEqual(storage.writes, [])
})

test('最佳回放存回后与原文件相同，重放哈希一致', () => {
  const { store } = rig()
  store.offerBest(WHOLE, bestOf(100))
  const best = store.loadBest(line.id, WHOLE) ?? assert.fail('没有读回')
  assert.deepEqual(best.replay, ideal)
  assert.equal(runReplay(best.replay, createSim(line, vehicle, best.replay.options)).isSame, true)
})

test('从发车存档开始的回放连初态一起存；没有初态就放不对', () => {
  const sim = createSim(line, vehicle, options)
  drive(sim, createDriver(), ({ phase, stop }) => phase === 'running' && stop.stationIndex === 2)
  const start = restartFromDeparture(sim.save()) ?? assert.fail('没有发车存档')
  const second = createSim(line, vehicle, options, start)
  const recorder = createRecorder({ build: 'T07', line, vehicle, options }, second)
  drive({ ...second, step: recorder.step }, createDriver(), ({ phase }) => phase === 'finished')
  const replay = recorder.finish()

  const { store } = rig()
  const section = { from: 1, to: 2 }
  assert.throws(() => store.offerBest(section, { total: 50, start: null, replay }), RangeError)
  assert.equal(store.offerBest(section, { total: 50, start, replay }), 'saved')
  const best = store.loadBest(line.id, section) ?? assert.fail('没有读回')
  assert.deepEqual(best, { total: 50, start, replay })
  assert.equal(runReplay(best.replay, createSim(line, vehicle, best.replay.options, best.start ?? undefined)).isSame, true)
  assert.equal(runReplay(best.replay, createSim(line, vehicle, best.replay.options)).isSame, false)
  assert.equal(store.loadBest(line.id, WHOLE), null, '各区间互不影响')
})

test('最佳只被更高分替换；资料更新后旧的不再可比，直接替换', () => {
  const { store } = rig()
  const total = () => store.loadBest(line.id, WHOLE)?.total
  store.offerBest(WHOLE, bestOf(80))
  assert.deepEqual([store.offerBest(WHOLE, bestOf(80)), store.offerBest(WHOLE, bestOf(70)), total()], ['kept', 'kept', 80])
  assert.deepEqual([store.offerBest(WHOLE, bestOf(81)), total()], ['saved', 81])
  assert.deepEqual([store.offerBest(WHOLE, bestOf(60, { ...ideal, lineHash: '0'.repeat(64) })), total()], ['saved', 60])
})

test('损坏：每一类都退回默认值并报告一次，之后仍能写入', () => {
  for (const text of ['', '{', 'null', '42', '"x"', '{"a":1}', '[1]']) {
    const { storage, store, changes } = rig()
    for (const key of [SETTINGS, RUNS, BEST, 'itrain:v1:reports', 'itrain:v1:hints']) storage.items.set(key, text)
    assert.deepEqual([store.loadRuns(), store.loadBest(line.id, WHOLE), store.loadReports(), store.loadHints()], [[], null, [], []], text)
    assert.deepEqual(store.loadSettings(), DEFAULT_SETTINGS)
    const damaged = store.problems.filter(({ reason }) => reason === 'damaged').map(({ area }) => area)
    // {"a":1} 对设置来说只是全部缺项，按默认值补齐即可
    assert.deepEqual(damaged, ['runs', 'best', 'reports', 'hints', ...(text === '{"a":1}' ? [] : ['settings'])], text)
    const before = changes()
    store.loadRuns()
    assert.equal(changes(), before, '同一处损坏不反复提醒')
    assert.equal(store.addRun(runOf(5)), true)
    assert.deepEqual(totals(store.loadRuns()), [5])
  }
})

test('成绩坏了一条，只丢那一条', () => {
  const { storage, store } = rig()
  storage.items.set(RUNS, JSON.stringify([runOf(1), { ...runOf(2), difficulty: 'god' }, null, runOf(3)]))
  assert.deepEqual(totals(store.loadRuns()), [1, 3])
  assert.deepEqual(store.problems, [{ area: 'runs', reason: 'damaged' }])
})

test('设置坏了一项，只退回那一项；键位有冲突也退回默认', () => {
  const { storage, store } = rig()
  const changed = rebind(DEFAULT_BINDINGS, 'horn', ['KeyJ'])
  assert.ok(changed.ok)
  const saved = { ...DEFAULT_SETTINGS, difficulty: 'rules', largeText: true, bindings: changed.bindings } as const
  storage.items.set(SETTINGS, JSON.stringify({ ...saved, volume: { ...saved.volume, master: 101 } }))
  assert.deepEqual(store.loadSettings(), saved)
  storage.items.set(SETTINGS, JSON.stringify({ ...saved, bindings: { ...DEFAULT_BINDINGS, horn: ['KeyW'] } }))
  assert.deepEqual(store.loadSettings(), { ...saved, bindings: DEFAULT_BINDINGS })
})

test('最佳回放逐项校验：改坏任何一处都不采用', () => {
  const state = createSim(line, vehicle, options).save()
  const bad: unknown[] = [
    { ...bestOf(101) }, { ...bestOf(1.5) }, { total: 1, replay: ideal },
    bestOf(1, { ...ideal, finalHash: 'xyz' }), bestOf(1, { ...ideal, lineId: 'other' }), bestOf(1, { ...ideal, finalTick: 10 }),
    bestOf(1, { ...ideal, commands: [[5, { handle: 0 }], [5, { handle: 1 }]] }),
    bestOf(1, { ...ideal, commands: [[5, { handle: 1001 }]] }), bestOf(1, { ...ideal, commands: [[5, { handle: 0.5 }]] }),
    bestOf(1, { ...ideal, options: { ...ideal.options, fromStation: 1 } }),
    { ...bestOf(1), replay: { ...ideal, format: 'itrain.replay/2' } },
    { ...bestOf(1), start: state }, { ...bestOf(1), start: { ...state, phase: 'readyToDepart', train: { x: 1 } } },
  ]
  for (const [i, value] of bad.entries()) {
    const { storage, store } = rig()
    storage.items.set(BEST, JSON.stringify(value))
    assert.equal(store.loadBest(line.id, WHOLE), null, `第 ${i} 个`)
    assert.deepEqual(store.problems, [{ area: 'best', reason: 'damaged' }], `第 ${i} 个`)
  }
})

test('运行中被清空：回到默认值，下一趟照常保存', () => {
  const { storage, store } = rig()
  store.addRun(runOf(1))
  storage.items.clear()
  assert.deepEqual([store.loadRuns(), store.loadSettings(), store.problems], [[], DEFAULT_SETTINGS, []])
  assert.equal(store.addRun(runOf(2)), true)
  assert.deepEqual(totals(store.loadRuns()), [2])
})

test('存储被禁用：取不到或读写都抛错时，给默认值并说明', () => {
  const denied = () => { throw new DOMException('不允许', 'SecurityError') }
  const broken: StorageLike = { get length() { return denied() }, key: denied, getItem: denied, setItem: denied, removeItem: denied }
  for (const open of [denied, () => broken]) {
    const store = createStore(open)
    assert.deepEqual([store.loadSettings(), store.loadRuns(), store.loadBest(line.id, WHOLE)], [DEFAULT_SETTINGS, [], null])
    assert.equal(store.addRun(runOf(1)), false)
    assert.equal(store.offerBest(WHOLE, bestOf(1)), 'notSaved')
    assert.equal(store.clear(), false)
    assert.deepEqual(store.problems, ['settings', 'runs', 'best'].map((area) => ({ area, reason: 'unavailable' })))
  }
})

test('写满时存成绩：从最旧的删起，删到放得下为止，别的键不动', () => {
  const { storage, store } = rig()
  storage.items.set('other-site', 'x'.repeat(500))
  store.saveSettings(DEFAULT_SETTINGS)
  for (let i = 1; i <= 10; i++) store.addRun(runOf(i + 10))
  const others = () => [storage.getItem('other-site'), storage.getItem(SETTINGS)]
  const before = others()
  storage.quota = storage.used + 10 // 每趟两百多字，长短差一两个字；这样正好要删一趟
  assert.equal(store.addRun(runOf(99)), true)
  assert.deepEqual(totals(store.loadRuns()), [12, 13, 14, 15, 16, 17, 18, 19, 20, 99])
  assert.deepEqual(others(), before)
  assert.deepEqual(store.problems, [])
})

test('写满时存别的：同样先删最旧成绩，但最新一趟总是留着', () => {
  const { storage, store } = rig()
  for (let i = 1; i <= 20; i++) store.addRun(runOf(i + 10))
  storage.quota = storage.used + 100
  assert.equal(store.saveReports([report]), true)
  const left = totals(store.loadRuns())
  assert.ok(left.length < 20 && left.length > 15, `剩 ${left.length} 趟`)
  assert.deepEqual(left, Array.from({ length: left.length }, (_, i) => 31 - left.length + i), '删的是最旧的')
})

test('删光也放不下：旧成绩原样留着，报告没有保存；腾出空间后再存，状态自动消除', () => {
  const { storage, store, changes } = rig()
  storage.items.set('other-site', 'x')
  for (let i = 1; i <= 5; i++) store.addRun(runOf(i))
  storage.quota = storage.used
  const before = [...storage.items]
  assert.equal(store.offerBest(WHOLE, bestOf(90)), 'notSaved')
  assert.deepEqual([...storage.items], before)
  assert.deepEqual(store.problems, [{ area: 'best', reason: 'full' }])
  assert.equal(changes(), 1)
  storage.quota = Infinity
  assert.equal(store.offerBest(WHOLE, bestOf(90)), 'saved')
  assert.deepEqual([store.problems, changes()], [[], 2])
})

test('一趟连存几份最佳：后一份存下了，不能冲掉前一份没存下的告警', () => {
  const { storage, store } = rig()
  const short = bestOf(50, { ...ideal, commands: [], finalTick: 1 })
  storage.quota = JSON.stringify(ideal).length // 长的放不下，短的放得下
  assert.equal(store.offerBest(WHOLE, bestOf(90)), 'notSaved')
  assert.equal(store.offerBest({ from: 0, to: 1 }, short), 'saved')
  assert.deepEqual(store.problems, [{ area: 'best', reason: 'full' }])
  storage.quota = Infinity
  assert.equal(store.offerBest(WHOLE, bestOf(90)), 'saved')
  assert.deepEqual(store.problems, [], '那一份存下后才消除')
})

test('一条成绩都写不进：旧成绩不丢，报告成绩没有保存，可以手动消除', () => {
  const { storage, store } = rig()
  store.addRun(runOf(1))
  storage.quota = 0
  assert.equal(store.addRun(runOf(2)), false)
  assert.deepEqual(totals(store.loadRuns()), [1])
  assert.deepEqual(store.problems, [{ area: 'runs', reason: 'full' }])
  store.dismiss('runs')
  assert.deepEqual(store.problems, [])
})

test('删了旧成绩还是失败，又被别的标签页占了空间而恢复不了：成绩也要报告', () => {
  const { storage, store } = rig()
  for (let i = 1; i <= 3; i++) store.addRun(runOf(i))
  storage.quota = storage.used
  const setItem = storage.setItem.bind(storage)
  storage.setItem = (key, value) => {
    setItem(key, value)
    storage.quota = storage.used // 刚腾出的空间马上被占走
  }
  assert.equal(store.offerBest(WHOLE, bestOf(90)), 'notSaved')
  assert.deepEqual(totals(store.loadRuns()), [3])
  assert.deepEqual(store.problems, [{ area: 'runs', reason: 'full' }, { area: 'best', reason: 'full' }])
})

test('坏数据被新内容盖掉后又坏成一样的，要重新提醒', () => {
  const { storage, store } = rig()
  for (let i = 0; i < 2; i++) {
    storage.items.set(RUNS, '{')
    store.loadRuns()
    assert.deepEqual(store.problems, [{ area: 'runs', reason: 'damaged' }])
    store.dismiss('runs')
    store.addRun(runOf(1))
    assert.deepEqual(store.problems, [])
  }
})

test('不是写满的错误，不删任何成绩', () => {
  const { storage, store } = rig()
  for (let i = 1; i <= 5; i++) store.addRun(runOf(i))
  storage.writeError = new DOMException('不允许', 'SecurityError')
  storage.writes = []
  assert.equal(store.addRun(runOf(6)), false)
  assert.equal(store.saveHints(['start']), false)
  assert.deepEqual([storage.writes.length, totals(store.loadRuns())], [2, [1, 2, 3, 4, 5]])
  assert.deepEqual(store.problems.map(({ reason }) => reason), ['unavailable', 'unavailable'])
})

test('清除本机数据只清自己的键，别的站点数据和以后版本的都不动', () => {
  const { storage, store } = rig()
  for (const key of ['other-site', 'itrain:v2:runs', 'itrain:v10', 'xitrain:v1:runs']) storage.items.set(key, '1')
  store.addRun(runOf(1))
  store.saveHints(['start'])
  store.offerBest(WHOLE, bestOf(1))
  assert.equal(store.clear(), true)
  assert.deepEqual([...storage.items.keys()], ['other-site', 'itrain:v2:runs', 'itrain:v10', 'xitrain:v1:runs'])
})
