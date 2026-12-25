import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { momentOf } from '../../src/audio/moment.ts'
import type { SoundMoment } from '../../src/audio/params.ts'
import { createDriver, line } from '../helpers/autodriver.ts'
import type { Heard, Measure, Rendered, Span, Step } from './audio.page.ts'
import { createStage, openBench, running, type Bench } from './drive.stage.ts'

// T13 声音：正式的节点图在本机 Chrome 里真算出来再量。无界面的 Chrome 自己静音，不会从扬声器放出来。

const OUT = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/audio` : null
let bench: Bench
before(async () => { if (OUT) mkdirSync(OUT, { recursive: true }); bench = await openBench('audio.page.ts') })
after(() => bench?.close())

type Options = Parameters<typeof import('./audio.page.ts').render>[3]
const render = (steps: readonly Step[], seconds: number, spans: readonly Span[] = [], options: Options = {}) => bench.call<Rendered>('render', steps, seconds, spans, options)
const db = (ratio: number): number => 20 * Math.log10(Math.max(ratio, 1e-9))
const show = ({ rms, peak, jump, centreHz }: Measure): string => `${db(rms).toFixed(1)} dBFS，峰值 ${db(peak).toFixed(1)}，跳变 ${jump.toFixed(3)}，平均 ${centreHz.toFixed(0)} Hz`
const SILENT_DB = -80
const one = <T>(list: readonly T[], i = 0): T => list[i] ?? assert.fail(`没有第 ${i} 段`)
/** 稳住以后量半秒 */
const steady = async (moment: Partial<SoundMoment>, options: Options = {}): Promise<Measure> => one((await render([{ atS: 0, moment }], 1.2, [{ fromS: 0.6, toS: 1.2 }], options)).spans)

/** 真内核开出来的一段 */
function driven(from: (stage: ReturnType<typeof createStage>) => void, seconds: number, command?: Parameters<ReturnType<typeof createStage>['step']>[0]): Step[] {
  const stage = createStage(), driver = createDriver()
  from(stage)
  return Array.from({ length: seconds * 50 }, (_, i) => { const now = stage.now(); stage.step(command ?? driver(now)); return { atS: i / 50, moment: momentOf(now, line) } })
}
const ready = (stage: ReturnType<typeof createStage>) => stage.until(createDriver(), ({ phase }) => phase === 'readyToDepart')
const CLIPS: readonly { readonly name: string; readonly seconds: number; readonly steps: () => Step[] }[] = [
  { name: '1-起动', seconds: 16, steps: () => driven(ready, 16) },
  { name: '2-惰行', seconds: 8, steps: () => driven((stage) => stage.until(createDriver(), running(900)), 8, { handle: 0 }) },
  { name: '3-制动到停稳', seconds: 24, steps: () => driven((stage) => stage.until(createDriver(), running(170)), 24) },
  // 三站的弯道半径都在 450 m 以上，没有尖啸，这里另给一个 300 m 的弯
  { name: '4-过弯', seconds: 8, steps: () => Array.from({ length: 400 }, (_, i) => ({ atS: i / 50, moment: { speedMs: 15, cover: 1, curvature: Math.max(0, Math.min(1, (i - 100) / 50, (320 - i) / 50)) / 300 } })) },
  { name: '5-关门开门', seconds: 12, steps: () => Array.from({ length: 600 }, (_, i) => {
    const t = i / 50, base = { cover: 1, room: 1, speedMs: 0 }
    if (t < 1) return { atS: t, moment: { ...base, door: 'open' as const, doorProgress: 1 } }
    if (t < 5) return { atS: t, moment: { ...base, door: 'closing' as const, doorProgress: Math.min(1, (5 - t) / 2) } }
    if (t < 7) return { atS: t, moment: { ...base, door: 'closed' as const, doorProgress: 0 } }
    return { atS: t, moment: { ...base, door: t < 9.5 ? 'opening' as const : 'open' as const, doorProgress: Math.min(1, (t - 7) / 2.5) } }
  }) },
]

test('五段：起动、惰行、制动、过弯、开关门，峰值不超过 −1 dBFS，没有爆音；存下原始 wav 和报告', async (t) => {
  const report: string[] = []
  for (const { name, seconds, steps } of CLIPS) {
    const { whole, wav } = await render(steps(), seconds, [], { wantsWav: true })
    const { peak, jump, rms } = await bench.call<{ peak: number[]; jump: number[]; rms: number[] }>('envelope')
    if (OUT && wav) writeFileSync(`${OUT}/${name}.wav`, Buffer.from(wav, 'base64'))
    // 爆音：一帧里的跳变比前后都大得多，又大到听得见
    const pops = jump.flatMap((value, i) => { const near = Math.max(...jump.slice(Math.max(0, i - 6), i), ...jump.slice(i + 1, i + 7)); return value > 0.06 && value > near * 2.5 ? [i / 50] : [] })
    const line = `${name}：${show(whole)}，爆音 ${pops.length}，逐秒 ${Array.from({ length: seconds }, (_, s) => db(Math.hypot(...rms.slice(s * 50, s * 50 + 50)) / Math.sqrt(50)).toFixed(0)).join(' ')}`
    report.push(line)
    t.diagnostic(line)
    assert.ok(db(Math.max(...peak)) <= -1 && db(whole.peak) <= -1, name)
    assert.deepEqual(pops, [], `${name} 有爆音`)
    assert.ok(db(whole.rms) > -50, `${name} 听不见`)
  }
  if (OUT) writeFileSync(`${OUT}/report.txt`, `${report.join('\n')}\n`)
  // 负例：检测本身抓得住爆音
  assert.ok((await bench.call<Measure>('brokenSine')).jump > 0.3)
})

test('惰行有轮轨声；牵引、电制动、空气制动、停稳各不相同', async (t) => {
  const v = 11, coast = await steady({ speedMs: v, cover: 1 }), pull = await steady({ speedMs: v, cover: 1, tractionRatio: 1 }), electric = await steady({ speedMs: v, cover: 1, brakeRatio: 1, electricShare: 1 })
  const rub = await steady({ speedMs: 1.5, cover: 1, brakeRatio: 0.7 }), still = await steady({ cover: 1, room: 1, brakeRatio: 0.7 }), over = await steady({ speedMs: v, isOver: true, tractionRatio: 1 })
  for (const [name, sound] of Object.entries({ 惰行: coast, 牵引: pull, 电制动: electric, 低速摩擦: rub, 停稳: still })) t.diagnostic(`${name}：${show(sound)}，频段 ${sound.bands.map((share) => share.toFixed(2)).join(' ')}`)
  assert.ok(db(coast.rms) > -45, '惰行听得见')
  assert.ok(db(pull.rms) > db(coast.rms) + 2 && db(electric.rms) > db(coast.rms) + 1)
  // 都带着同样的滚动声，所以比的是加力以后多出来的那一份
  const addedHz = ({ rms, centreHz }: Measure) => (rms ** 2 * centreHz - coast.rms ** 2 * coast.centreHz) / (rms ** 2 - coast.rms ** 2)
  t.diagnostic(`多出来的电机声平均：牵引 ${addedHz(pull).toFixed(0)} Hz，电制动 ${addedHz(electric).toFixed(0)} Hz`)
  assert.ok(addedHz(electric) < addedHz(pull) * 0.7, '电制动更低沉')
  assert.ok(db(rub.rms) > db(still.rms) + 6)
  assert.ok(db(still.rms) < -40, '停着只有很轻的底噪')
  assert.ok(db(over.rms) < SILENT_DB, '结束后不响')
})

test('钢轮和胶轮、快和慢、短车和长车、隧道、高架和地面，都量得出差别', async (t) => {
  const v = 16, base = { speedMs: v }, seen = {
    隧道: await steady({ ...base, cover: 1 }), 高架: await steady({ ...base, viaduct: 1 }), 地面: await steady(base),
    慢: await steady({ speedMs: 6 }), 胶轮: await steady(base, { train: { isTyred: true, cars: 4, carLengthM: 11 } }), 短车: await steady(base, { train: { cars: 4 } }),
  }
  for (const [name, sound] of Object.entries(seen)) t.diagnostic(`${name}：${show(sound)}`)
  assert.ok(db(seen.隧道.rms) > db(seen.地面.rms) + 1.5 && db(seen.高架.rms) > db(seen.地面.rms) + 1)
  assert.ok((seen.高架.bands[0] ?? 0) > (seen.地面.bands[0] ?? 1) + 0.1, '高架低沉')
  assert.ok(db(seen.慢.rms) < db(seen.地面.rms) - 6 && seen.慢.centreHz < seen.地面.centreHz)
  assert.ok(seen.胶轮.centreHz < seen.地面.centreHz * 0.8 && db(seen.短车.rms) < db(seen.地面.rms) - 1)
})

test('余音：站里比隧道长，露天没有；锁闭声一样，差别只在空间', async (t) => {
  const tail = async (place: Partial<SoundMoment>) => {
    const { spans: [hit, late] } = await render([{ atS: 0, moment: { ...place, door: 'closing', doorProgress: 0.1 } }, { atS: 0.5, moment: { door: 'closed', doorProgress: 0 } }], 1.6, [{ fromS: 0.5, toS: 0.7 }, { fromS: 1, toS: 1.4 }], { volume: { master: 100, vehicle: 100, ambience: 0, alerts: 0 } })
    assert.ok(hit && late && db(hit.rms) > -50)
    return db(late.rms) - db(hit.rms)
  }
  const station = await tail({ cover: 1, room: 1 }), tunnel = await tail({ cover: 1 }), open = await tail({})
  t.diagnostic(`0.5 秒后还剩：站内 ${station.toFixed(0)} dB，隧道 ${tunnel.toFixed(0)} dB，露天 ${open.toFixed(0)} dB`)
  assert.ok(station > tunnel + 6 && tunnel > open + 3)
})

test('两种告警都低于 −12 dBFS，频率对，超速断续、紧急连续；提示音量单独管得住', async (t) => {
  for (const [alarm, hz] of [['overspeed', 880], ['emergency', 620]] as const) {
    const steps = Array.from({ length: 100 }, (_, i) => ({ atS: i / 50, moment: { alarm } })), { whole, spans } = await render(steps, 2, Array.from({ length: 16 }, (_, i) => ({ fromS: 0.4 + i / 10, toS: 0.5 + i / 10 })))
    const levels = spans.map(({ rms }) => db(rms)), quiet = Math.min(...levels), loud = Math.max(...levels)
    t.diagnostic(`${alarm}：峰值 ${db(whole.peak).toFixed(1)} dBFS，平均 ${whole.centreHz.toFixed(0)} Hz，最响最轻差 ${(loud - quiet).toFixed(0)} dB`)
    assert.ok(db(whole.peak) < -12 && Math.abs(whole.centreHz - hz) < 60)
    assert.ok(alarm === 'overspeed' ? loud - quiet > 12 : loud - quiet < 1.5)
    assert.ok(db((await render(steps, 2, [], { volume: { master: 100, vehicle: 100, ambience: 100, alerts: 0 } })).whole.rms) < SILENT_DB)
  }
})

test('音量：每条总线只管自己的声音，总音量为 0 全静；随时改不爆音', async () => {
  const all: Partial<SoundMoment> = { speedMs: 15, cover: 1, tractionRatio: 1 }, volume = (master: number, vehicle: number, ambience: number) => ({ volume: { master, vehicle, ambience, alerts: 100 } })
  const full = await steady(all), noAir = await steady(all, volume(100, 100, 0)), noTrain = await steady(all, volume(100, 0, 100)), none = await steady(all, volume(0, 100, 100)), half = await steady(all, volume(50, 100, 100))
  assert.ok(db(none.rms) < SILENT_DB && db((await steady(all, volume(100, 0, 0))).rms) < SILENT_DB)
  assert.ok(noAir.rms < full.rms && noTrain.rms < noAir.rms && noTrain.rms > 0.001 && db(half.rms) < db(full.rms) - 6)
  const { spans: [loud, change, muted] } = await render([{ atS: 0, moment: all }, { atS: 1, volume: { master: 0, vehicle: 100, ambience: 100, alerts: 100 } }], 2, [{ fromS: 0.4, toS: 0.9 }, { fromS: 0.95, toS: 1.2 }, { fromS: 1.6, toS: 2 }])
  assert.ok(loud && change && muted && change.jump <= loud.jump * 1.3 && db(muted.rms) < SILENT_DB)
})

test('最坏叠加：全部音量最大，牵引、紧急制动、尖啸、告警、关门、放气一起来，仍不超过 −1 dBFS', async (t) => {
  const worst: Partial<SoundMoment> = { speedMs: 30, tractionRatio: 1, brakeRatio: 1, electricShare: 0, curvature: 1 / 150, cover: 1, room: 0.5, viaduct: 1, alarm: 'emergency', door: 'closing', doorProgress: 0.5 }
  const steps = Array.from({ length: 200 }, (_, i) => ({ atS: i / 50, moment: { ...worst, ...(i % 40 < 20 ? {} : { brakeRatio: 0, door: 'opening' as const }) } }))
  const { whole } = await render(steps, 4)
  t.diagnostic(show(whole))
  assert.ok(db(whole.peak) <= -1 && db(whole.rms) > -20)
})

test('重开：马上清掉上一趟的声音和余音，不把锁闭声带过来', async (t) => {
  const { spans: [before, after] } = await render([{ atS: 0, moment: { speedMs: 18, cover: 1, room: 1, tractionRatio: 1, door: 'closing', doorProgress: 0.5 } }, { atS: 1, reset: true, moment: { speedMs: 0, cover: 0, room: 0, tractionRatio: 0, door: 'closed', doorProgress: 0 } }], 1.8, [{ fromS: 0.5, toS: 1 }, { fromS: 1.03, toS: 1.8 }])
  assert.ok(before && after)
  t.diagnostic(`重开前 ${show(before)}；重开后 ${show(after)}`)
  assert.ok(db(before.rms) > -30 && db(after.rms) < SILENT_DB)
})

const run = (...commands: unknown[]) => bench.call<string>('run', ...commands), listen = () => bench.call<Heard>('listen'), wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })
async function until(done: (heard: Heard) => boolean, what: string): Promise<Heard> {
  for (let i = 0; i < 60; i++) { const heard = await listen(); if (done(heard)) return heard; await wait(30) }
  return assert.fail(`${what}：${JSON.stringify(await listen())}`)
}

test('暂停约 60 毫秒淡完并挂起，恢复接着响；连续重开 20 次、退出再开 20 次，活动声源回到起点', async (t) => {
  const going = { speedMs: 14, cover: 1, tractionRatio: 1 }
  await bench.call('open')
  await run('start')
  await until(({ state }) => state === 'running', '开声音')
  await run(going)
  const { playing } = await until(({ rms }) => db(rms) > -40, '有声音')
  const paused = await bench.call<{ ms: number; rms: number }>('timePause')
  t.diagnostic(`暂停到挂起 ${paused.ms.toFixed(0)} ms，剩 ${db(paused.rms).toFixed(0)} dBFS`)
  assert.ok(paused.ms >= 50 && paused.ms < 130 && db(paused.rms) < -60)
  await run('resume', going)
  await until(({ rms }) => db(rms) > -40, '恢复')
  for (let i = 0; i < 20; i++) { await run('pause', 'reset', 'start', going) }
  const again = await until(({ rms, state }) => state === 'running' && db(rms) > -40, '重开后')
  assert.deepEqual([again.playing, again.contexts.filter((state) => state !== 'closed').length], [playing, 1])
  for (let i = 0; i < 20; i++) await run('stop', 'start', going)
  await until((heard) => heard.playing === playing && heard.contexts.filter((state) => state !== 'closed').length === 1, '旧的关完')
  await run('stop')
  const off = await until((heard) => heard.contexts.every((state) => state === 'closed'), '全部关掉')
  assert.deepEqual([off.playing, off.state, off.rms], [0, 'off', 0])
  assert.deepEqual(bench.problems, [])
})
