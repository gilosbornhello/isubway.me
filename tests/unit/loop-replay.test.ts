import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createLoop } from '../../src/app/loop.ts'
import { commandsFrom, createRecorder, createSim, runReplay, type Command, type Replay, type SimEvent } from '../../src/core/index.ts'
import type { DriveAction } from '../../src/input/actions.ts'
import { createMapper, type Mapper } from '../../src/input/mapper.ts'
import { IDLE, line, options, vehicle } from '../helpers/autodriver.ts'
import { TRIP_NAMES, tripUrl } from '../reference/replays/trips.ts'
import { clockOf, PACES, runFrames, type Pace } from './loop-clock.ts'

// 真的主循环加模拟时钟。录制器原样接在 drive 上，重新录下的记录与原文件整份比较

/** 每种帧率一帧走几步，最少和最多 */
const BATCHES = { fps30: [1, 2], fps60: [0, 1], fps120: [0, 1], stutter: [0, 13] } as const

function playReplay(replay: Replay, pace: (typeof PACES)[number]) {
  const sim = createSim(line, vehicle, replay.options)
  const recorder = createRecorder({ build: replay.build, line, vehicle, options: replay.options }, sim)
  const commands = commandsFrom(replay)
  const events: SimEvent[] = [], batches: number[] = []
  let steps = 0
  let isDone = false
  const input = {
    next: (): Command => {
      steps++
      const next = commands.next()
      isDone ||= next.done === true
      return next.value ?? IDLE // 放完后内核已经结束，多走的步不起作用
    },
    suspend() {}, reset() {}, resume() {},
  }
  const loop = createLoop({
    drive: { step: recorder.step, snapshot: sim.snapshot }, input,
    onEvents: (list) => events.push(...list),
    onFrame: () => { batches.push(steps); steps = 0 },
  })
  runFrames(loop, clockOf(pace), () => isDone)
  return { recorded: recorder.finish(), events, batches }
}

for (const name of TRIP_NAMES) {
  test(`${name}：真的主循环在 30、60、120 帧和随机卡顿下，指令、事件、哈希都与文件一致`, () => {
    const replay = JSON.parse(readFileSync(tripUrl(name), 'utf8')) as Replay // 格式由 replay-trips.test.ts 核对
    const baseline: SimEvent[] = []
    assert.equal(runReplay(replay, createSim(line, vehicle, replay.options), (list) => baseline.push(...list)).isSame, true)
    for (const pace of PACES) {
      const { recorded, events, batches } = playReplay(replay, pace)
      // 边沿少一次、多一次、早晚一步，指令表都会不同
      assert.deepEqual(recorded, replay, pace)
      assert.deepEqual(events, baseline, pace)
      const full = batches.slice(1, -1) // 第一帧只定时刻，最后一帧可能放完了
      assert.deepEqual([Math.min(...full), Math.max(...full)], BATCHES[pace], pace)
      console.log(`  ${pace}：${batches.length} 帧，${recorded.finalTick} 步，${recorded.finalHash}`)
    }
  })
}

type Key = readonly [action: DriveAction, fromMs: number, toMs: number]
/** 关门、起动、惰行、回 0、鸣笛、紧急制动停稳、拉到底、缓解、再起动。时刻避开整步 */
const KEYS: readonly Key[] = [
  ['openLeft', 107, 109], ['close', 111, 113], ['horn', 1003, 1011], ['traction', 6007, 9503],
  ['openLeft', 12_003, 12_005], ['openRight', 12_006, 12_008], ['openLeft', 12_009, 12_011],
  ['neutral', 25_003, 25_051], ['brake', 26_007, 26_066], ['traction', 27_001, 27_004], ['traction', 27_006, 27_009],
  ['emergency', 30_003, 30_299], ['emergency', 31_003, 31_411], ['brake', 33_001, 36_503],
  ['releaseEmergency', 60_003, 60_005], ['traction', 61_007, 65_003],
]
const END_MS = 75_000

/** 从真的映射器走到内核。按键在它之后的第一帧前送到，和浏览器一样会晚到、会扎堆 */
function playKeys(pace: Pace) {
  const sim = createSim(line, vehicle, options)
  const recorder = createRecorder({ build: 'T07', line, vehicle, options }, sim)
  const mapper: Mapper = createMapper({ onShellAction: () => {} })
  const events: SimEvent[] = [], commands: Command[] = []
  const loop = createLoop({
    drive: { step: (command) => { commands.push(command); return recorder.step(command) }, snapshot: sim.snapshot },
    input: mapper, onEvents: (list) => events.push(...list), onFrame: () => {},
  })
  const strokes = KEYS.flatMap(([action, fromMs, toMs]) => [{ type: 'press', action, ms: fromMs }, { type: 'release', action, ms: toMs }] as const)
    .sort((a, b) => a.ms - b.ms)
  runFrames(loop, clockOf(pace), (nowMs) => nowMs >= END_MS, (nowMs) => {
    for (let stroke = strokes[0]; stroke && stroke.ms <= nowMs; stroke = strokes[0]) {
      strokes.shift()
      mapper[stroke.type](stroke.action, 'test', stroke.ms)
    }
  })
  return { replay: recorder.finish(), events, commands, last: sim.snapshot() }
}

/** 发给内核的车门指令，应与按键表逐次相同，不管内核理不理 */
const doorsIn = (commands: readonly Command[]) => commands.map(({ door }) => door).filter((door) => door !== 'none')
const DOOR_KEYS = ['openLeft', 'close', 'openLeft', 'openRight', 'openLeft']

const upTo = ({ commands }: Replay, tick: number) => commands.filter(([at]) => at < tick)

test('同一串按键：不丢时间时，任何帧率录下的指令逐步相同', () => {
  const base = playKeys('fps120')
  assert.deepEqual(
    base.events.flatMap((event) => event.type === 'intervention' ? [`${event.type} ${event.level}`] : [event.type]),
    // 第一次按左门时门已开着，内核按规则忽略，不发事件；指令本身在下面核对
    ['doorClosing', 'doorClosed', 'departed', 'doorRefused', 'doorRefused', 'doorRefused', 'intervention emergency'],
  )
  assert.ok(base.commands.some(({ handle }) => handle === 1000) && base.commands.some(({ handle }) => handle === -1000))
  assert.deepEqual(doorsIn(base.commands), DOOR_KEYS)
  // 107 毫秒按下，在 120 毫秒那一步（第 6 步，下标 5）发出，且只有这一步
  assert.deepEqual(base.commands.slice(4, 7).map(({ door }) => door), ['none', 'openLeft', 'close'])
  const releasedAt = base.commands.findIndex(({ releaseEmergency }) => releaseEmergency)
  assert.equal(base.commands[releasedAt]?.handle, -1000)
  assert.equal(base.last.atc.intervention, 'none', '已缓解')
  assert.ok(base.last.train.v > 0 && base.last.train.handle > 0, '缓解后又起动了')
  for (const pace of ['fps30', 'fps60', 'jitter'] as const) {
    const { replay, events, commands } = playKeys(pace)
    // 最后一帧停在哪一步因帧率而异，只比共同的部分
    const ticks = Math.min(replay.finalTick, base.replay.finalTick)
    assert.ok(ticks > 3700, `${pace} ${ticks}`)
    assert.deepEqual(upTo(replay, ticks), upTo(base.replay, ticks), pace)
    assert.deepEqual(events, base.events, pace)
    assert.deepEqual(commands.slice(0, ticks), base.commands.slice(0, ticks), pace)
  }
})

test('同一串按键：随机卡顿丢了时间，边沿仍不丢不重', () => {
  const { commands } = playKeys('stutter')
  assert.deepEqual(doorsIn(commands), DOOR_KEYS)
  assert.equal(commands.filter(({ releaseEmergency }) => releaseEmergency).length, 1)
  const starts = (read: (command: Command) => boolean) => commands.filter((command, i) => read(command) && !(commands[i - 1] && read(commands[i - 1] ?? IDLE))).length
  assert.equal(starts(({ emergency }) => emergency), 1, '296 毫秒的不算，408 毫秒的算一次')
  assert.equal(starts(({ horn }) => horn), 1)
})
