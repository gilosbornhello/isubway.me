import assert from 'node:assert/strict'
import { test } from 'node:test'
import { metroBindings } from '../../src/app/metro-run.ts'
import { applyLook, changeKeys, isSpent } from '../../src/app/player-settings.ts'
import { createStore, DEFAULT_SETTINGS, type Settings } from '../../src/app/store.ts'
import { createSim, type Command } from '../../src/core/index.ts'
import { conflictsIn, DEFAULT_BINDINGS, rebind } from '../../src/input/actions.ts'
import { keyWords } from '../../src/ui/key-words.ts'
import { limitText } from '../../src/ui/text.metro-limits.zh.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createDriver, line, options, vehicle } from '../helpers/autodriver.ts'

function memory() {
  const items = new Map<string, string>()
  return { get length() { return items.size }, key: (i: number) => [...items.keys()][i] ?? null, getItem: (key: string) => items.get(key) ?? null, removeItem: (key: string) => { items.delete(key) }, setItem: (key: string, value: string) => { items.set(key, value) } }
}
const bound = (action: 'traction' | 'close' | 'openLeft' | 'horn' | 'creep', ...codes: string[]) => { const { bindings, change } = changeKeys(DEFAULT_BINDINGS, action, codes); assert.equal(change.ok, true); return bindings }

test('每一项设置都存得下，重新打开还在', () => {
  const storage = memory()
  const all: Settings = {
    difficulty: 'rules', volume: { master: 10, vehicle: 20, ambience: 30, alerts: 40 }, mute: true, speech: true, quality: 'low', bindings: bound('traction', 'KeyI'),
    cameraShake: 0, cameraRecenter: false, showTopBar: false, showNextCode: false, largeText: true, reduceFlashing: true, maxTrips: 2,
  }
  for (const [name, value] of Object.entries(all)) assert.notDeepEqual(value, DEFAULT_SETTINGS[name as keyof Settings], name)
  assert.equal(createStore(() => storage).saveSettings(all), true)
  assert.deepEqual(createStore(() => storage).loadSettings(), all)
})

test('改键：重复的拦下并说出被谁占着，Tab 留给换焦点，原来的表不变', () => {
  assert.deepEqual(changeKeys(DEFAULT_BINDINGS, 'close', ['Space']).change, { ok: false, usedBy: 'emergency' })
  assert.deepEqual(changeKeys(DEFAULT_BINDINGS, 'close', ['Tab']).change, { ok: false, usedBy: null })
  assert.equal(changeKeys(DEFAULT_BINDINGS, 'close', ['Space']).bindings, DEFAULT_BINDINGS)
})

test('全网用玩家的键位：辅助进站默认 G，G 被占了就让开，任何时候都不冲突', () => {
  assert.deepEqual(metroBindings(DEFAULT_BINDINGS).requestOverride, ['KeyG'])
  const taken = bound('close', 'KeyG')
  assert.deepEqual([metroBindings(taken).requestOverride, metroBindings(taken).close], [[], ['KeyG']])
  assert.deepEqual(metroBindings(bound('horn', 'KeyG')).requestOverride, ['KeyG'])
  const own = rebind(DEFAULT_BINDINGS, 'requestOverride', ['KeyT'])
  assert.ok(own.ok)
  assert.deepEqual(metroBindings(own.bindings).requestOverride, ['KeyT'])
  for (const bindings of [DEFAULT_BINDINGS, taken, own.bindings]) assert.deepEqual(conflictsIn(metroBindings(bindings)), [])
})

test('趟数：不限就一直能开，开满了才拦', () => {
  assert.deepEqual([isSpent(99, null), isSpent(1, 2), isSpent(2, 2), isSpent(3, 2)], [false, false, true, true])
})

test('顶栏、大字号和前方限速写在最外层', () => {
  const node = { dataset: {} } as unknown as HTMLElement // 只写 dataset
  applyLook({ largeText: true, showTopBar: false, showNextCode: false }, node)
  assert.deepEqual(node.dataset, { largeText: 'true', topBar: 'false', nextCode: 'false' })
})

const { say } = text.metro
/** 全网提示里写到键的每一句 */
const LINES = [say.neutral, say.close, say.pushedOpen, say.open, ...Object.values(say.openEasy), ...Object.values(say.openChosen), ...Object.values(say.wrongSide), say.short(3), say.over(2), say.creepNeutral, say.creeping, say.ready, say.halted, say.brake(70), say.ease, say.passed, say.push, text.metro.assistNote, limitText.say.service(60), limitText.say.neutral, limitText.say.brake(300, 60, 40), limitText.say.ahead(300, 60), limitText.say.hold(60), limitText.say.near(60)]

test('默认键位一个字不改；换了键写新的；触屏和手柄上不再出现键盘字母', () => {
  const standard = keyWords('keys', metroBindings(DEFAULT_BINDINGS))
  for (const words of LINES) assert.equal(standard.say(words), words)
  const changed = keyWords('keys', metroBindings(bound('close', 'KeyJ')))
  assert.equal(changed.say(say.close), '按 J 关门。')
  for (const source of ['touch', 'pad'] as const) {
    const { say: reword } = keyWords(source, metroBindings(DEFAULT_BINDINGS))
    for (const words of LINES) assert.doesNotMatch(reword(words), source === 'touch' ? /[A-Z]/ : /按住? ?[WSQERFG]\b/, `${source} ${reword(words)}`)
  }
  const touch = keyWords('touch', DEFAULT_BINDINGS)
  assert.deepEqual([touch.say(say.close), touch.say(say.ready), touch.say(say.brake(70)), touch.say(say.neutral)], ['点「关门」关门。', '门关好了。上推拉杆起动。', '该刹车了。下拉拉杆，拉到约 −70%。', '先把拉杆放回中间，再上推拉杆起动。'])
  assert.equal(touch.say('按住「牵引」起动。红针是限速，黄针是你的速度。'), '上推拉杆起动。红针是限速，黄针是你的速度。')
  assert.deepEqual([touch.say(limitText.say.near(60)), touch.say(limitText.say.neutral)], ['快到限速 60 了。把拉杆放回中间。', '降到限速以下了。先把拉杆放回中间，再上推拉杆牵引。'])
  assert.equal(touch.say('看到 350 米标，按住「制动」拉到约七成。'), '看到 350 米标，把拉杆拉到约七成。')
})

test('三个难度走同一串指令，每一步的内核快照都一样', () => {
  const driver = createDriver(), lead = createSim(line, vehicle, { ...options, difficulty: 'easy' }), commands: Command[] = []
  for (let i = 0; i < 45_000 && !['finished', 'failed'].includes(lead.snapshot().phase); i++) {
    const command = driver(lead.snapshot())
    commands.push(command)
    lead.step(command)
  }
  assert.equal(lead.snapshot().phase, 'finished')
  for (const difficulty of ['driver', 'rules'] as const) {
    const sim = createSim(line, vehicle, { ...options, difficulty })
    for (const command of commands) sim.step(command)
    assert.deepEqual([sim.save(), sim.hash()], [lead.save(), lead.hash()], difficulty)
  }
})
