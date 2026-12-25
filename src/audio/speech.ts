// 报站的合成语音，见 docs/02 第 12 节。默认关，字幕总在。
// 只用 localService 为真的声音：别的会把文字发到网上去念。没有合适的就不出声，不退而求其次。

export interface SpeechPlatform {
  readonly synth: Pick<SpeechSynthesis, 'getVoices' | 'speak' | 'cancel' | 'pause' | 'resume'>
  readonly utter: (text: string) => SpeechSynthesisUtterance
}
export interface Speech {
  /** volume 是 0 至 1 的增益。关掉或静音时，正在说的马上停 */
  set(options: { readonly isOn: boolean; readonly volume: number }): void
  /** 新的一句顶掉没说完的 */
  say(text: string): void
  pause(): void
  resume(): void
  /** 重开、换线、退出：没说完的不要了，暂停也解除 */
  clear(): void
  /** 这台机器上有没有能用的声音。声音可能晚一点才装载好，用的时候再问 */
  readonly isAvailable: boolean
}

/** 普通话，大陆的优先。粤语也写作 zh，念出来不对，不要 */
export function pickVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const rank = ({ lang }: SpeechSynthesisVoice): number => { const tag = lang.toLowerCase().replaceAll('_', '-'); return /^(zh-cn|zh-hans|cmn)/.test(tag) ? 0 : /^zh(-tw|-sg)?$/.test(tag) ? 1 : 2 }
  const [best] = voices.filter((voice) => voice.localService && rank(voice) < 2).sort((a, b) => rank(a) - rank(b))
  return best ?? null
}

export const browserSpeech = (): SpeechPlatform | null => ('speechSynthesis' in window ? { synth: window.speechSynthesis, utter: (text) => new SpeechSynthesisUtterance(text) } : null)

export function createSpeech(platform: SpeechPlatform | null = browserSpeech()): Speech {
  let isOn = false, volume = 1, isPaused = false, hasSpoken = false
  const voiceNow = (): SpeechSynthesisVoice | null => (platform ? pickVoice(platform.synth.getVoices()) : null)
  return {
    set(next) {
      ({ isOn, volume } = next)
      if (hasSpoken && !(isOn && volume > 0)) platform?.synth.cancel()
    },
    say(text) {
      if (!platform || !isOn || volume <= 0 || isPaused) return
      const voice = voiceNow()
      if (!voice) return
      const words = platform.utter(text)
      words.voice = voice
      words.lang = voice.lang
      words.volume = Math.min(1, volume)
      platform.synth.cancel()
      platform.synth.speak(words)
      hasSpoken = true
    },
    pause() {
      isPaused = true
      if (hasSpoken) platform?.synth.pause()
    },
    resume() {
      isPaused = false
      if (hasSpoken) platform?.synth.resume()
    },
    clear() {
      isPaused = false
      if (!hasSpoken) return
      platform?.synth.cancel()
      platform?.synth.resume() // 有的浏览器清空以后还停在暂停
    },
    get isAvailable() { return voiceNow() !== null },
  }
}
