import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCurveLog } from '../../src/app/metro-curve.ts'
import { createMetroRun } from '../../src/app/metro-run.ts'
import { rememberCurve } from '../../src/app/past-curve.ts'
import { createStore, type CurveRecord, type ReportRecord, type RunRecord, type StorageLike } from '../../src/app/store.ts'
import { exportOf } from '../../src/ui/report.ts'

/** 按键名加内容的字数算配额 */
function rig(quota = Infinity) {
  const items = new Map<string, string>(), used = () => [...items].reduce((sum, [key, value]) => sum + key.length + value.length, 0)
  const room = { quota }
  const storage: StorageLike = {
    get length() { return items.size }, key: (i) => [...items.keys()][i] ?? null, getItem: (key) => items.get(key) ?? null, removeItem: (key) => { items.delete(key) },
    setItem(key, value) {
      const old = items.get(key)
      if (used() - (old === undefined ? 0 : key.length + old.length) + key.length + value.length > room.quota) throw new DOMException('写满了', 'QuotaExceededError')
      items.set(key, value)
    },
  }
  return { items, room, used, store: createStore(() => storage) }
}
const hash = 'a'.repeat(64)
const runOf = (total: number): RunRecord => ({
  lineId: 'x', lineHash: hash, vehicleId: 'v', vehicleHash: hash, section: { from: 0, to: 2 }, load: 'AW2', difficulty: 'driver',
  card: { items: { stop: total, smooth: 0, speed: 0, schedule: 0, doors: 0 }, total, medal: null, isFinished: true },
})
const report: ReportRecord = {
  lineId: 'shanghai-3', lineHash: hash, category: 'grade', note: '<img src=x onerror=alert(1)> 这里是上坡', clockS: 61, x: 1200, speedMs: 10,
  evidence: [{ field: 'grade', level: 'unknown' }, { field: 'speedLimit', level: 'inferred', value: '65 km/h' }], screenshot: 'data:image/jpeg;base64,AAAA',
  madeAt: '2026-12-24T01:02Z', place: { line: '3 号线', route: '往 江杨北路', station: '宜山路', aheadM: 120 },
}
const curveOf = (trip: string, count = 50): CurveRecord => ({ trip, hash: 'h', points: Array.from({ length: count }, (_, i) => [i, 30, null, 0, i] as const) })
const totals = (runs: readonly RunRecord[]) => runs.map(({ card }) => card.total)

test('全网的挑错也能存回，位置、时间和等级都在', () => {
  const { store } = rig()
  assert.equal(store.saveReports([report]), true)
  assert.deepEqual(store.loadReports(), [report])
})

test('存满时：挑错和新成绩都不动旧成绩，存不下就说存不下', () => {
  const { store, room, used } = rig()
  for (let i = 1; i <= 5; i++) store.addRun(runOf(i))
  room.quota = used() + 20
  assert.equal(store.saveReports([report], { keepsOld: true }), false)
  assert.equal(store.addRun(runOf(9), { keepsOld: true }), false)
  assert.deepEqual(totals(store.loadRuns()), [1, 2, 3, 4, 5])
  assert.deepEqual(store.problems, [{ area: 'reports', reason: 'full' }, { area: 'runs', reason: 'full' }])
  assert.equal(store.addRun(runOf(9)), true, '玩家同意后才删最旧的')
  assert.deepEqual(totals(store.loadRuns()), [2, 3, 4, 5, 9])
})

test('存满时先丢曲线，成绩一趟不少；曲线自己存不下时不动别的', () => {
  const { store, room, used, items } = rig()
  store.addRun(runOf(1))
  store.saveCurve(curveOf('甲'))
  room.quota = used() + 10
  assert.equal(store.addRun(runOf(2), { keepsOld: true }), true)
  assert.deepEqual([totals(store.loadRuns()), store.loadCurve('甲')], [[1, 2], null])
  const before = items.get('itrain:v1:runs')
  assert.equal(store.saveCurve(curveOf('乙', 5000)), false)
  assert.equal(items.get('itrain:v1:runs'), before)
})

test('曲线每趟只留最近一次，最多 8 趟；坏了就当没有', () => {
  const { store, items } = rig()
  for (let i = 0; i < 10; i++) store.saveCurve(curveOf(`第 ${i} 趟`))
  store.saveCurve({ ...curveOf('第 9 趟'), hash: '新' })
  assert.deepEqual([store.loadCurve('第 1 趟'), store.loadCurve('第 2 趟')?.hash, store.loadCurve('第 9 趟')?.hash], [null, 'h', '新'])
  items.set('itrain:v1:curves', '[{"trip":"第 9 趟","hash":"h","points":[[1,2]]}]')
  assert.equal(store.loadCurve('第 9 趟'), null)
})

test('再开一趟能对照上一趟；资料换过的标明是旧的', () => {
  const { store } = rig(), samples = Array.from({ length: 9000 }, (_, i) => ({ m: i / 3, speedKmh: 40, limitKmh: null, handle: 100, atS: i / 10 }))
  const memory = rememberCurve(store, '甲到乙', '新资料')
  assert.equal(memory.finish(samples), null, '第一趟没有可比的')
  assert.equal(memory.finish(samples)?.isStale, false)
  assert.ok((store.loadCurve('甲到乙')?.points.length ?? 0) <= 1400)
  assert.equal(rememberCurve(store, '甲到乙', '更新的资料').previous?.isStale, true)
})

test('导出：只有登记过的字段，没有玩家身份；玩家写的字原样在里面', () => {
  const extra = { playerName: '某某', email: 'a@b.c' }, text = exportOf([{ ...report, ...extra } as ReportRecord]), { format, reports } = JSON.parse(text) as { format: string; reports: Record<string, unknown>[] }
  assert.equal(format, 'itrain.reports/1')
  assert.deepEqual(reports, [report])
  assert.doesNotMatch(text, /playerName|email|某某/)
})

test('全网曲线：停准误差记在开门的站上；重开区间后，作废的一段不留', () => {
  const quiet = () => undefined, plan = { stations: ['a', 'b', 'c'], stopsM: [0, 700, 1500], passes: [] }, log = createCurveLog(plan, (id) => `${id}站`)
  const run = createMetroRun({
    plan, assist: true, onPause: quiet, onView: quiet, onAssist: quiet, onStep: (now, handle) => log.note(now, handle, null),
    onEvent: (event) => { if (event.type === 'doorOpened') log.opened(event.stop, run.now) },
  })
  let nowMs = 0
  const go = (done: () => boolean) => { for (let i = 0; i < 20_000 && !done(); i++) run.frame(nowMs += 20); assert.ok(done()) }
  const tap = (action: 'close' | 'openLeft' | 'neutral') => { run.press(action, 't', nowMs); run.release(action, 't', nowMs); run.frame(nowMs += 20) }
  const leg = () => {
    tap('close')
    go(() => run.now.door.locked)
    run.press('traction', 't', nowMs)
    go(() => run.now.assisting)
    run.release('traction', 't', nowMs)
    go(() => run.now.v === 0)
    tap('neutral')
    tap('openLeft')
    go(() => run.now.door.state === 'open' && run.now.door.boarded === 1)
  }
  run.frame(0)
  leg()
  const { stops } = log
  assert.deepEqual(stops.map(({ errorM }) => errorM === null), [true, false, true])
  assert.ok(Math.abs(stops[1]?.errorM ?? 9) < 0.5)
  assert.ok(log.samples.every(({ limitKmh }) => limitKmh === null), '限速没有资料，不编')
  const { length } = log.samples
  tap('close')
  go(() => run.now.door.locked)
  run.press('traction', 't', nowMs)
  go(() => run.now.x > 900)
  assert.ok(log.samples.length > length)
  run.restartSection()
  log.cut(run.now.tick)
  assert.ok(log.samples.every(({ m }) => m < 701))
  assert.equal(log.stops[1]?.errorM, stops[1]?.errorM)
  log.cut(0)
  assert.deepEqual([log.samples.length, log.stops[1]?.errorM], [0, null])
})
