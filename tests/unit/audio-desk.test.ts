import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSoundDesk, type SoundSettings } from '../../src/audio/desk.ts'
import { SILENT_MOMENT } from '../../src/audio/params.ts'
import type { AudioState } from '../../src/audio/player.ts'
import type { SoundEngine } from '../../src/audio/sound.ts'
import type { Speech } from '../../src/audio/speech.ts'

// 声音总管：音效和语音一起开、停、清空，设置改了当场生效，浏览器不放行时等下一次点击。

const PLAIN: SoundSettings = { volume: { master: 80, vehicle: 60, ambience: 40, alerts: 50 }, mute: false, speech: false }

function rig({ settings = PLAIN, isAllowed = true, opensAs = 'running' as AudioState } = {}) {
  const calls: string[] = [], saved: SoundSettings[] = [], allow = { now: isAllowed, opensAs }
  let state: AudioState = 'off'
  const engine: SoundEngine = {
    get state() { return state },
    start() { calls.push('start'); state = allow.opensAs }, stop() { calls.push('stop'); state = 'off' },
    pause() { calls.push('pause'); if (state !== 'off' && state !== 'unavailable') state = 'paused' }, resume() { calls.push('resume'); if (state === 'paused') state = allow.opensAs },
    reset() { calls.push('reset'); if (state === 'paused') state = allow.opensAs }, update() { calls.push('update') },
    setVolume({ master, vehicle }) { calls.push(`volume ${master} ${vehicle}`) }, setTrain() { calls.push('train') },
    wake() { calls.push('wake'); if (state === 'off' || state === 'blocked') state = allow.opensAs },
  }
  const speech: Speech = {
    set({ isOn, volume }) { calls.push(`speech ${isOn} ${volume.toFixed(2)}`) }, say(text) { calls.push(`say ${text}`) },
    pause() { calls.push('hush') }, resume() { calls.push('unhush') }, clear() { calls.push('clear') }, isAvailable: true,
  }
  const desk = createSoundDesk({ settings, onChange: (next) => saved.push(next), engine, speech, canStart: () => allow.now })
  return { desk, saved, allow, take: () => calls.splice(0) }
}

test('静音只把总音量压到 0，别的滑块留着；语音跟着总音量和提示音量', () => {
  const { desk, saved, take } = rig()
  assert.deepEqual(take(), ['volume 80 60', 'speech false 0.16'])
  desk.change({ mute: true })
  assert.deepEqual(take(), ['volume 0 60', 'speech false 0.00'])
  desk.change({ mute: false, speech: true })
  assert.deepEqual(take(), ['volume 80 60', 'speech true 0.16'])
  desk.change({ volume: { ...PLAIN.volume, vehicle: 10 } })
  assert.deepEqual([desk.settings.volume.vehicle, desk.settings.speech, saved.length], [10, true, 3])
})

test('还没点过页面：先不开，也不报错；第一次点击或按键才开，之后不再重复', () => {
  const { desk, allow, take } = rig({ isAllowed: false })
  take()
  desk.start()
  desk.wake()
  assert.deepEqual(take().filter((call) => /start|wake/.test(call)), [])
  allow.now = true
  desk.wake()
  assert.deepEqual([take(), desk.state], [['wake'], 'running'])
})

test('不在开车的页上，点什么都不开声音；退出以后也一样', () => {
  const { desk, take } = rig()
  take()
  desk.wake()
  assert.deepEqual([take(), desk.state], [[], 'off'])
  desk.start()
  desk.stop()
  take()
  desk.wake()
  assert.deepEqual([take(), desk.state], [[], 'off'])
})

test('暂停、继续、重开、退出：音效和语音一起', () => {
  const { desk, take } = rig()
  desk.start()
  take()
  desk.pause()
  assert.deepEqual(take(), ['pause', 'hush'])
  desk.resume()
  assert.deepEqual(take(), ['resume', 'unhush'])
  desk.reset()
  assert.deepEqual(take(), ['reset', 'clear'])
  desk.stop()
  assert.deepEqual(take(), ['stop', 'clear'])
})

test('没响起来要说得出，暂停页里也看得到；重新打开后还停在暂停，好了就不再说', () => {
  const { desk, allow, take } = rig({ opensAs: 'blocked' })
  desk.start()
  assert.equal(desk.trouble, 'blocked')
  desk.pause()
  assert.equal(desk.trouble, 'blocked', '暂停盖住了原因')
  allow.opensAs = 'unavailable'
  desk.retry()
  assert.equal(desk.trouble, 'unavailable')
  allow.opensAs = 'running'
  take()
  desk.retry()
  assert.deepEqual([take(), desk.trouble, desk.state], [['stop', 'start', 'pause'], null, 'paused'])
  desk.resume()
  desk.update(SILENT_MOMENT)
  assert.deepEqual([desk.trouble, desk.state], [null, 'running'])
})
