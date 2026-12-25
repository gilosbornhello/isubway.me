import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSpeech, pickVoice, type SpeechPlatform } from '../../src/audio/speech.ts'

// 合成语音：默认不出声，只用装在本机的普通话声音，没有就只留字幕，绝不退到联网的声音。

type Voice = SpeechSynthesisVoice
const voice = (name: string, lang: string, localService: boolean): Voice => ({ name, lang, localService, default: false, voiceURI: name })
const LOCAL = voice('本机普通话', 'zh-CN', true), REMOTE = voice('联网普通话', 'zh-CN', false), CANTONESE = voice('本机粤语', 'zh-HK', true), ENGLISH = voice('English', 'en-US', true)

function fake(voices: readonly Voice[]) {
  const log: string[] = [], spoken: { text: string; voice: Voice | null; volume: number; lang: string }[] = [], own = { voices }
  const platform: SpeechPlatform = {
    synth: { getVoices: () => [...own.voices], speak: (words) => { spoken.push(words); log.push('speak') }, cancel: () => { log.push('cancel') }, pause: () => { log.push('pause') }, resume: () => { log.push('resume') } },
    utter: (text) => ({ text, voice: null, volume: 1, lang: '' }) as SpeechSynthesisUtterance,
  }
  return { platform, log, spoken, own }
}

test('只选本机的普通话：联网的、粤语、外语都不要；大陆的优先，写法不同也认得', () => {
  assert.equal(pickVoice([REMOTE, ENGLISH, CANTONESE, LOCAL]), LOCAL)
  assert.equal(pickVoice([REMOTE, CANTONESE, ENGLISH]), null)
  const taiwan = voice('本机国语', 'zh-TW', true), under = voice('本机', 'zh_CN_#Hans', true)
  assert.equal(pickVoice([taiwan, LOCAL]), LOCAL)
  assert.equal(pickVoice([taiwan]), taiwan)
  assert.equal(pickVoice([taiwan, under]), under)
})

test('默认不说话；打开以后才说，明确指定那个本机声音', () => {
  const { platform, spoken } = fake([REMOTE, LOCAL]), speech = createSpeech(platform)
  speech.say('下一站 衡山路。')
  assert.equal(spoken.length, 0, '没打开就不能出声')
  speech.set({ isOn: true, volume: 0.5 })
  speech.say('下一站 衡山路。')
  assert.deepEqual(spoken.map(({ text, voice: own, volume, lang }) => [text, own?.name, volume, lang]), [['下一站 衡山路。', '本机普通话', 0.5, 'zh-CN']])
})

test('没有本机声音：说得清楚用不了，打开了也不出声；声音后来装载好就能用', () => {
  const { platform, spoken, own } = fake([REMOTE]), speech = createSpeech(platform)
  speech.set({ isOn: true, volume: 1 })
  speech.say('你好')
  assert.deepEqual([speech.isAvailable, spoken.length], [false, 0])
  own.voices = [REMOTE, LOCAL]
  speech.say('你好')
  assert.deepEqual([speech.isAvailable, spoken.length], [true, 1])
  assert.equal(createSpeech(null).isAvailable, false)
  assert.doesNotThrow(() => { const none = createSpeech(null); none.set({ isOn: true, volume: 1 }); none.say('x'); none.pause(); none.resume(); none.clear() })
})

test('新的一句顶掉旧的；暂停、恢复、清空都转到；暂停中不说新的，清空后不会卡在暂停', () => {
  const { platform, log, spoken } = fake([LOCAL]), speech = createSpeech(platform)
  speech.set({ isOn: true, volume: 1 })
  speech.say('一')
  speech.say('二')
  assert.deepEqual(log, ['cancel', 'speak', 'cancel', 'speak'])
  log.length = 0
  speech.pause()
  speech.say('三')
  assert.deepEqual([log, spoken.length], [['pause'], 2])
  speech.resume()
  speech.pause()
  speech.clear()
  assert.deepEqual(log, ['pause', 'resume', 'pause', 'cancel', 'resume'])
  speech.say('四')
  assert.equal(spoken.length, 3)
})

test('说到一半关掉、静音，马上停；音量为 0 时不说；没打开过就不碰浏览器的语音', () => {
  const { platform, log, spoken } = fake([LOCAL]), speech = createSpeech(platform)
  speech.pause()
  speech.resume()
  speech.clear()
  assert.deepEqual(log, [])
  speech.set({ isOn: true, volume: 1 })
  speech.say('一')
  speech.set({ isOn: true, volume: 0 })
  assert.equal(log.at(-1), 'cancel')
  speech.say('二')
  assert.equal(spoken.length, 1)
  speech.set({ isOn: true, volume: 1 })
  speech.say('三')
  speech.set({ isOn: false, volume: 1 })
  assert.equal(log.at(-1), 'cancel')
})
