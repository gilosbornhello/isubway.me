import type { SoundMoment, TrainSound } from './params.ts'
import { gainOf, type AudioState } from './player.ts'
import { createSoundEngine, type SoundEngine, type SoundVolume } from './sound.ts'
import { createSpeech, type Speech } from './speech.ts'

// 声音总管：三站和全网共用一份。音效和语音一起开、停、清空；音量、静音、报站语音改了当场生效。

export interface SoundSettings {
  readonly volume: SoundVolume
  /** 只关声音，不动滑块 */
  readonly mute: boolean
  /** 合成语音报站，默认关 */
  readonly speech: boolean
}
/** blocked：浏览器或系统不让响。unavailable：没有声音设备 */
export type SoundTrouble = 'blocked' | 'unavailable'
export interface SoundDesk {
  readonly settings: SoundSettings
  change(next: Partial<SoundSettings>): void
  /** 开始一趟。还没点过页面时先记下，等 wake */
  start(): void
  /** 页面上任何点击、按键都可以调用 */
  wake(): void
  setTrain(train: TrainSound): void
  update(moment: SoundMoment): void
  /** 念一句。语音没打开、没有合适的声音时什么也不做 */
  say(text: string): void
  pause(): void
  resume(): void
  /** 重开、换一趟：上一趟的声音和没说完的话都不要了 */
  reset(): void
  /** 离开驾驶 */
  stop(): void
  /** 玩家在暂停页要求重新打开。整套换新，仍停在暂停 */
  retry(): void
  readonly state: AudioState
  /** 该响却响不了的原因。暂停以后是暂停前的 */
  readonly trouble: SoundTrouble | null
  /** 本机有没有能用的中文声音 */
  readonly hasVoice: boolean
}
export interface SoundDeskOptions {
  readonly settings: SoundSettings
  readonly onChange?: (settings: SoundSettings) => void
  readonly engine?: SoundEngine
  readonly speech?: Speech
  /** 浏览器现在让不让响。不问就开，控制台会留一条警告 */
  readonly canStart?: () => boolean
}

const hasTouched = (): boolean => (navigator as Partial<Navigator>).userActivation?.hasBeenActive ?? true // 旧浏览器没有这一项，照开，不行再等下一次点击

export function createSoundDesk({ settings: initial, onChange, engine = createSoundEngine({ volume: initial.volume }), speech = createSpeech(), canStart = hasTouched }: SoundDeskOptions): SoundDesk {
  let settings = initial, isWanted = false, isPaused = false, trouble: SoundTrouble | null = null

  function apply(): void {
    const { volume, mute, speech: isOn } = settings, master = mute ? 0 : volume.master
    engine.setVolume({ ...volume, master })
    speech.set({ isOn, volume: gainOf(master) * gainOf(volume.alerts) })
  }
  /** 暂停以后看不出原来响没响，所以没暂停时才更新 */
  function look(): void {
    const { state } = engine
    if (state !== 'paused') trouble = isWanted && (state === 'blocked' || state === 'unavailable') ? state : null
  }
  apply()

  return {
    get settings() { return settings },
    change(next) {
      settings = { ...settings, ...next }
      apply()
      onChange?.(settings)
    },
    start() {
      isWanted = true
      isPaused = false
      if (canStart()) engine.start()
    },
    wake() { if (isWanted && !isPaused && canStart()) engine.wake() },
    setTrain: engine.setTrain,
    update: engine.update,
    say: speech.say,
    pause() {
      look()
      isPaused = true
      engine.pause()
      speech.pause()
    },
    resume() {
      isPaused = false
      engine.resume()
      speech.resume()
    },
    reset() {
      isPaused = false
      engine.reset()
      speech.clear()
    },
    stop() {
      isWanted = isPaused = false
      trouble = null
      engine.stop()
      speech.clear()
    },
    retry() {
      engine.stop()
      engine.start()
      const { state } = engine
      trouble = state === 'unavailable' ? state : null // 刚开的多半还在等系统，过一会儿才知道，先不说不行
      if (isPaused) engine.pause()
    },
    get state() { return engine.state },
    get trouble() { look(); return trouble },
    get hasVoice() { return speech.isAvailable },
  }
}
