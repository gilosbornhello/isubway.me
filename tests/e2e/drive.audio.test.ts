import assert from 'node:assert/strict'
import { after, before, test, type TestContext } from 'node:test'
import type { Volume } from '../../src/audio/engine.ts'
import type { Settings } from '../../src/app/store.ts'
import type { Snapshot } from '../../src/core/index.ts'
import { createDriver, IDLE } from '../helpers/autodriver.ts'
import type { Cue, Live, Sound, Span } from './drive.audio.page.ts'
import { createStage, openBench, running, type Bench } from './drive.stage.ts'

// T08 声音：电机和制动两种占位音。输出由本机 Chrome 的 Web Audio 真算出来再量；无界面的 Chrome 自己静音，不会从扬声器放出来。

let bench: Bench
before(async () => { bench = await openBench('drive.audio.page.ts') })
after(() => bench?.close())

/** 设置里的音量可以直接传入，形状不合就过不了类型检查 */
export const volumeFrom = (settings: Settings): Volume => settings.volume

const FULL: Volume = { master: 100, vehicle: 100 }
const render = (cues: readonly Cue[], seconds: number, spans: readonly Span[], volume = FULL) => bench.call<Sound[]>('render', cues, seconds, spans, volume)
const run = (...commands: unknown[]) => bench.call<Live['state']>('run', ...commands)
const listen = () => bench.call<Live>('listen')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const db = (ratio: number): number => 20 * Math.log10(Math.max(ratio, 1e-9))
const show = (value: number): string => `${db(value).toFixed(1)} dBFS`
/** 低于这个就当作没有声音 */
const SILENT_DB = -80

type Train = Snapshot['train']
const parked = createStage().now()
/** 从真快照改出某种受力 */
const force = (changes: Partial<Train>, phase: Snapshot['phase'] = 'running'): Snapshot => ({ ...parked, phase, train: { ...parked.train, ...changes } })
const pull = (v: number, tractionRatio: number) => force({ v, tractionRatio })
const brake = (v: number, brakeRatio: number, electricBrakeShare = 0) => force({ v, brakeRatio, electricBrakeShare })
/** 稳住以后量半秒 */
async function steady(snapshot: Snapshot, volume = FULL): Promise<Sound> {
  const [sound] = await render([{ atS: 0, snapshot }], 1, [{ fromS: 0.5, toS: 1, withTone: true }], volume)
  assert.ok(sound)
  return sound
}

test('没有动力就没有声音：开门停站、惰行、停稳后还拉着全制动、越站后画面停住', async (t) => {
  for (const [name, snapshot] of [
    ['开门停站', parked], ['惰行 60 km/h', force({ v: 16.7 })], ['停稳拉全制动', brake(0, 1)], ['停稳紧急制动', brake(0, 1, 0)],
    ['越站失败', force({ v: 10, tractionRatio: 1, brakeRatio: 1 }, 'failed')], ['已到终点', force({ v: 10, tractionRatio: 1 }, 'finished')],
  ] as const) {
    const { rms } = await steady(snapshot)
    t.diagnostic(`${name}：${show(rms)}`)
    assert.ok(db(rms) < SILENT_DB, name)
  }
})

test('电机：音调随速度升高，响度随牵引力变大，不尖', async (t) => {
  const bySpeed: number[] = []
  for (const v of [2, 6, 12, 18, 22]) {
    const sound = await steady(pull(v, 1))
    t.diagnostic(`${(v * 3.6).toFixed(0)} km/h 全牵引：主音 ${sound.toneHz} Hz，${show(sound.rms)}，峰值 ${show(sound.peak)}，平均频率 ${sound.centreHz.toFixed(0)} Hz`)
    assert.ok(sound.toneShare > 0.3, `是有音高的声音：${sound.toneShare}`)
    assert.ok(db(sound.rms) > -40 && sound.centreHz < 1000, '听得见，不刺耳')
    bySpeed.push(sound.toneHz)
  }
  bySpeed.slice(1).forEach((hz, i) => assert.ok(hz > (bySpeed[i] ?? NaN) + 15, `每一档都更高：${bySpeed}`))
  const levels: number[] = []
  for (const ratio of [0.1, 0.25, 0.5, 1]) levels.push(db((await steady(pull(12, ratio))).rms))
  t.diagnostic(`43 km/h，牵引 10%、25%、50%、100%：${levels.map((level) => level.toFixed(1)).join('、')} dBFS`)
  levels.slice(1).forEach((level, i) => assert.ok(level > (levels[i] ?? NaN) + 3, '力越大越响'))
  const electric = await steady(brake(15, 0.7, 1))
  assert.ok(electric.toneShare > 0.05, '电制动也有电机声')
})

test('制动：是噪声不是单音，响度随制动力变大，紧急制动最响，快停时跟着车速收掉', async (t) => {
  const levels: number[] = []
  for (const ratio of [0.1, 0.25, 0.5, 1]) {
    const sound = await steady(brake(10, ratio))
    assert.ok(sound.toneShare < 0.1, `不能有尖音：${sound.toneHz} Hz 占 ${sound.toneShare}`)
    levels.push(db(sound.rms))
  }
  t.diagnostic(`36 km/h，摩擦制动 10%、25%、50%、100%：${levels.map((level) => level.toFixed(1)).join('、')} dBFS`)
  levels.slice(1).forEach((level, i) => assert.ok(level > (levels[i] ?? NaN) + 3, '力越大越响'))
  assert.ok((levels.at(-1) ?? NaN) > db((await steady(brake(10, 1, 1))).rms) + 3, '同样的力，紧急制动（全靠摩擦）比电制动响')
  const slowing: number[] = []
  for (const v of [1, 0.5, 0.1, 0.02]) slowing.push(db((await steady(brake(v, 0.3))).rms))
  t.diagnostic(`制动 30%，3.6、1.8、0.4、0.07 km/h：${slowing.map((level) => level.toFixed(1)).join('、')} dBFS`)
  slowing.slice(1).forEach((level, i) => assert.ok(level < (slowing[i] ?? NaN)))
})

test('松开就安静，力突然加满或撤掉都不爆音', async (t) => {
  for (const [name, on] of [['电机', pull(12, 1)], ['制动', brake(12, 1)]] as const) {
    const off = force({ v: 12 })
    const [attack, hold, release, tail] = await render(
      [{ atS: 0, snapshot: off }, { atS: 0.5, snapshot: on }, { atS: 1.5, snapshot: off }], 2.2,
      [{ fromS: 0.45, toS: 0.7 }, { fromS: 0.9, toS: 1.4 }, { fromS: 1.45, toS: 1.7 }, { fromS: 1.9, toS: 2.2 }])
    assert.ok(attack && hold && release && tail)
    t.diagnostic(`${name}：相邻采样最大差 加力 ${attack.jump.toFixed(4)}、稳定 ${hold.jump.toFixed(4)}、撤力 ${release.jump.toFixed(4)}；撤力 0.4 秒后 ${show(tail.rms)}`)
    assert.ok(hold.jump > 0)
    assert.ok(attack.jump <= hold.jump * 1.3 && release.jump <= hold.jump * 1.3, `${name} 有突跳`)
    assert.ok(db(tail.rms) < SILENT_DB, `${name} 撤力后还在响`)
    // 前 5 毫秒还没起来，说明是淡入
    const [first] = await render([{ atS: 0, snapshot: off }, { atS: 0.512, snapshot: on }], 1, [{ fromS: 0.512, toS: 0.517 }])
    assert.ok(first && db(first.rms) < db(hold.rms) - 6, `${name} 起得太猛`)
  }
})

test('音量照设置：总音量或车辆音量为 0 就没有声音，调大变响，随时可改且不爆音', async (t) => {
  const snapshot = pull(12, 1)
  assert.ok(db((await steady(snapshot, { master: 0, vehicle: 100 })).rms) < SILENT_DB)
  assert.ok(db((await steady(snapshot, { master: 100, vehicle: 0 })).rms) < SILENT_DB)
  const levels: number[] = []
  for (const master of [20, 50, 80, 100]) levels.push(db((await steady(snapshot, { master, vehicle: 100 })).rms))
  t.diagnostic(`总音量 20、50、80、100：${levels.map((level) => level.toFixed(1)).join('、')} dBFS`)
  levels.slice(1).forEach((level, i) => assert.ok(level > (levels[i] ?? NaN) + 2))
  const [loud, change, muted] = await render([{ atS: 0, snapshot }, { atS: 1, volume: { master: 0, vehicle: 100 } }], 2,
    [{ fromS: 0.5, toS: 0.9 }, { fromS: 0.95, toS: 1.2 }, { fromS: 1.6, toS: 2 }])
  assert.ok(loud && change && muted)
  assert.ok(change.jump <= loud.jump * 1.3 && db(muted.rms) < SILENT_DB)
})

/** 真内核开出来的一段，每步 20 毫秒送一次 */
async function renderDrive(t: TestContext, name: string, stage: ReturnType<typeof createStage>, seconds: number): Promise<Sound[]> {
  const cues: Cue[] = [], driver = createDriver()
  for (let i = 0; i < seconds * 50; i++) {
    cues.push({ atS: i / 50, snapshot: stage.now() })
    stage.step(driver(stage.now()))
  }
  const spans = Array.from({ length: seconds }, (_, i) => ({ fromS: i, toS: i + 1 }))
  const sounds = await render(cues, seconds, spans)
  t.diagnostic(`${name}，逐秒 dBFS：${sounds.map(({ rms }) => db(rms).toFixed(0)).join(' ')}；峰值 ${show(Math.max(...sounds.map(({ peak }) => peak)))}`)
  return sounds
}

test('真开一段：起动和进站都不超过 −1 dBFS，停稳后完全安静', async (t) => {
  const stage = createStage()
  stage.until(createDriver(), ({ phase }) => phase === 'readyToDepart')
  const departing = await renderDrive(t, '起动 12 秒', stage, 12)
  stage.until(createDriver(), running(30))
  const arriving = await renderDrive(t, '最后 30 米到停稳', stage, 20)
  assert.ok(stage.now().train.v === 0, '这一段里要停稳')
  for (const { peak } of [...departing, ...arriving]) assert.ok(db(peak) <= -1)
  assert.ok(db(departing.at(-1)?.rms ?? 0) > -40 && db(arriving[0]?.rms ?? 0) > -50, '开着的时候听得见')
  assert.ok(db(arriving.at(-1)?.rms ?? 1) < SILENT_DB, '停稳后还在响')
})

test('没有点过页面时浏览器不让出声，不报错；真的点一下「开始驾驶」就有声音', async () => {
  const page = await bench.page.context().browser()?.newPage()
  assert.ok(page)
  // 不能用 page.evaluate：它自带一次用户手势
  await page.addInitScript({ content: `addEventListener('load', async () => {
    const m = await import('/tests/e2e/drive.audio.page.ts')
    m.open(); m.run('start'); m.addStartButton()
    setTimeout(() => { document.title = 'before:' + m.listen().state }, 300)
  })` })
  await page.goto('http://127.0.0.1:5183/?debug=1')
  await wait(1500)
  assert.equal(await page.title(), 'before:blocked')
  await page.mouse.click(200, 200)
  await wait(500)
  const clicked = await page.evaluate<Live>("import('/tests/e2e/drive.audio.page.ts').then((m) => m.listen())")
  assert.deepEqual([clicked.state, clicked.contexts], ['running', ['running']], '重试时沿用同一个')
  await page.close()
})

test('没有声音设备、被拒绝、一直没回应：每个动作都照常返回，不抛错', async () => {
  for (const [fault, state] of [['throws', 'unavailable'], ['rejects', 'blocked'], ['hangs', 'blocked']] as const) {
    await bench.call('open', fault)
    assert.equal(await run('start', pull(5, 1)), state, fault)
    await run('pause', 'resume', pull(5, 1), 'reset', { master: 50, vehicle: 50 }, 'start', pull(6, 1))
    assert.equal(await run(), state, fault)
    assert.equal(await run('stop', pull(5, 1)), 'off', fault)
  }
  await wait(150)
  assert.ok((await listen()).contexts.every((context) => context === 'closed'))
  assert.deepEqual(bench.problems, [])
})

/** 等到输出满足条件，最多 2 秒 */
async function until(done: (live: Live) => boolean, what: string): Promise<Live> {
  for (let i = 0; i < 40; i++) {
    const live = await listen()
    if (done(live)) return live
    await wait(50)
  }
  return assert.fail(`${what}：${JSON.stringify(await listen())}`)
}
const isLoud = ({ rms }: Live) => db(rms) > -40
const openCount = ({ contexts }: Live) => contexts.filter((state) => state !== 'closed').length

test('暂停后安静并挂起，恢复后接着响；暂停中重开，不带出上一趟的声音', async (t) => {
  await bench.call('open')
  await run('start')
  await until(({ state }) => state === 'running', '开声音')
  await run(pull(12, 1))
  await until(isLoud, '电机声')
  assert.equal(await run('pause'), 'paused')
  const paused = await until(({ contexts }) => contexts.at(-1) === 'suspended', '挂起')
  assert.equal(paused.rms, 0)
  await run(pull(20, 1)) // 暂停时画面每秒还送 10 次快照
  assert.equal((await listen()).state, 'paused')
  await run('resume')
  await until(isLoud, '恢复')
  await run('pause')
  await until(({ contexts }) => contexts.at(-1) === 'suspended', '再挂起')
  const loudest = await bench.call<number>('loudestAfterReset', parked)
  t.diagnostic(`暂停中重开后最响的一刻：${show(loudest)}`)
  assert.equal((await listen()).state, 'running')
  assert.ok(db(loudest) < SILENT_DB, `重开后漏出旧声音：${show(loudest)}`)
  // 很快地暂停又恢复，迟到的挂起不能把声音关掉
  await run(pull(12, 1), 'pause', 'resume')
  await wait(200)
  await run(pull(12, 1))
  await until(isLoud, '快速暂停又恢复')
})

test('反复挂起再重开 20 轮：每轮从第一个采样起就安静，之后牵引照常响，声源不增加', async (t) => {
  await bench.call('open')
  await run('start')
  await until(({ state }) => state === 'running', '开声音')
  const { playing } = await until((live) => openCount(live) === 1, '上一条测试的声音关完')
  const levels: number[] = []
  for (let i = 0; i < 20; i++) {
    await run(i % 2 ? brake(12, 1) : pull(12 + i / 2, 1))
    await until(isLoud, `第 ${i + 1} 轮重开前`)
    await run('pause')
    await until(({ contexts }) => contexts.at(-1) === 'suspended', `第 ${i + 1} 轮挂起`)
    levels.push(db(await bench.call<number>('loudestAfterReset', parked)))
  }
  t.diagnostic(`逐轮最响：${levels.map((level) => level.toFixed(1)).join(' ')} dBFS`)
  assert.ok(levels.every((level) => level < SILENT_DB), '重开后漏出旧声音')
  await run(pull(12, 1))
  const after = await until(isLoud, '重开后牵引')
  assert.equal(after.playing, playing)
  assert.equal(openCount(after), 1)
})

test('正要挂起的那一刻点继续：不管隔多久，声音都回来', async () => {
  await bench.call('open')
  await run('start')
  await until(({ state }) => state === 'running', '开声音')
  await run(pull(12, 1))
  for (let gapMs = 40; gapMs <= 85; gapMs += 3) {
    await until(isLoud, '暂停前')
    await run('pause')
    await wait(gapMs)
    await run('resume')
    await wait(100)
    assert.deepEqual((await listen()).contexts.at(-1), 'running', `隔 ${gapMs} ms`)
    await until(isLoud, `隔 ${gapMs} ms 后继续`)
  }
})

test('重开 20 次声源不增加、不叠响；退出再开 20 次，旧的全部关掉；关掉后没有声源', async (t) => {
  await bench.call('open')
  await run('start')
  await until(({ state }) => state === 'running', '开声音')
  await run(pull(12, 1))
  await wait(400)
  const before = await listen()
  assert.ok(before.playing > 0 && isLoud(before))
  for (let i = 0; i < 20; i++) await run('pause', 'reset', 'start', pull(12, 1))
  await until(({ state }) => state === 'running', '重开后')
  await run(pull(12, 1))
  await wait(400)
  const restarted = await listen()
  t.diagnostic(`重开 20 次：声源 ${before.playing} → ${restarted.playing}，${show(before.rms)} → ${show(restarted.rms)}`)
  assert.equal(restarted.playing, before.playing)
  assert.equal(openCount(restarted), 1)
  assert.ok(Math.abs(db(restarted.rms) - db(before.rms)) < 1.5, '没有叠音')

  for (let i = 0; i < 20; i++) await run('stop', 'start', pull(12, 1))
  await until((live) => openCount(live) === 1 && live.state === 'running', '旧的要关掉')
  assert.equal((await listen()).playing, before.playing)
  await run('stop')
  const stopped = await until((live) => openCount(live) === 0, '全部关掉')
  assert.deepEqual([stopped.state, stopped.playing, stopped.rms], ['off', 0, 0])
  await run('stop', 'pause', 'resume', 'reset', pull(12, 1))
  assert.equal(openCount(await listen()), 0, '退出后不会自己又开起来')
  assert.deepEqual(bench.problems, [])
})
