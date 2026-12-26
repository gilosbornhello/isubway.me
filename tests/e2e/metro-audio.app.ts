import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { rides } from '../../src/line/metro-rides.ts'
import { frames, look, pilot } from './metro.app.ts'
import { arriveInCab, useSite } from './metro-rides.app.ts'

const RIDES = rides()

// 正式页面的声音怎么量：在送往扬声器的那一根线上并一个分析器。应用不知道有人在听，没有给测试留口子。
// 无界面的 Chrome 自己静音。声音走真实时间，画面的钟由测试推，所以量之前两样都要等。

/** 赶在页面脚本之前装上。语音换成假的，不真念出来；local、remote 是这台「电脑」装了哪些声音 */
const probe = (voices: readonly string[]): string => `(() => {
  const seen = window.heard = { contexts: [], spoken: [], isStuck: false }, touched = { now: false }
  // Playwright 查页面时会顺带算作玩家点过，这里只认真的按键和点击
  for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, () => { touched.now = true }, { capture: true })
  Object.defineProperty(navigator, 'userActivation', { get: () => ({ hasBeenActive: touched.now, isActive: touched.now }) })
  window.AudioContext = class extends AudioContext {
    constructor(...args) { super(...args); seen.contexts.push(this); if (seen.isStuck) super.suspend() }
    resume() { return seen.isStuck ? Promise.reject(new DOMException('blocked', 'NotAllowedError')) : super.resume() }
  }
  const { connect } = AudioNode.prototype
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) connect.call(this, to.context.tap = new AnalyserNode(to.context, { fftSize: 8192, smoothingTimeConstant: 0 }))
    return connect.call(this, to, ...rest)
  }
  const voices = ${JSON.stringify(voices)}.map((kind) => ({ name: kind, lang: 'zh-CN', localService: kind === 'local', default: false, voiceURI: kind }))
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => voices, speak: ({ text, voice }) => { seen.spoken.push([text, voice.name]) }, cancel() {}, pause() {}, resume() {} } })
})()`
export const listen = (voices: readonly ('local' | 'remote')[] = ['remote', 'local']) => (page: Page): Promise<unknown> => page.addInitScript({ content: probe(voices) })

export interface Heard {
  /** 没关掉的声音上下文 */
  readonly open: readonly string[]
  readonly made: number
  /** 正在往外送的声音有多大，dBFS */
  readonly levelDb: number
  /** 400 Hz 以上最响的那个频率占全部的多少，0 至 1。提示音、告警都是 580 Hz 以上的单音，响着就接近 1；滚动声散在各处 */
  readonly toneShare: number
  readonly spoken: readonly (readonly [string, string])[]
  readonly caption: string
}
const READ = `(() => {
  const open = window.heard.contexts.filter(({ state }) => state !== 'closed')
  const power = open.filter(({ state }) => state === 'running').reduce((sum, { tap }) => {
    const samples = new Float32Array(tap.fftSize)
    tap.getFloatTimeDomainData(samples)
    return sum + samples.reduce((all, value) => all + value * value, 0) / samples.length
  }, 0)
  const bins = open.map(({ tap }) => { const db = new Float32Array(tap.frequencyBinCount); tap.getFloatFrequencyData(db); return [...db].map((value) => 10 ** (value / 10)) })[0] ?? [0]
  const from = Math.round(400 / 48000 * 8192), loudest = bins.indexOf(Math.max(...bins.slice(from)), from), share = bins.slice(Math.max(0, loudest - 3), loudest + 4).reduce((a, b) => a + b, 0) / (bins.reduce((a, b) => a + b, 0) || 1)
  return { toneShare: share, open: open.map(({ state }) => state), made: window.heard.contexts.length, levelDb: 10 * Math.log10(Math.max(power, 1e-14)), spoken: window.heard.spoken, caption: document.querySelector('.hud-caption')?.textContent ?? '' }
})()`
export const heard = (page: Page): Promise<Heard> => page.evaluate(READ)
/** 画面走几帧，把状态送进去，再真等声音跟上来 */
export async function settle(page: Page): Promise<Heard> {
  await frames(page, 2)
  await page.waitForTimeout(350)
  return heard(page)
}
/** 全网：关门、起步，开到这么快就收回手柄惰行 */
export async function coast(page: Page, kmh = 30): Promise<void> {
  assert.equal((await pilot(page, (now) => now.kmh > kmh)).dialog, null)
  for (let steps = Math.round((await look(page)).handle / 5); steps > 0; steps--) await page.keyboard.press('KeyS')
  await frames(page, 1)
  assert.equal((await look(page)).handle, 0)
  await rollOn(page)
}
/**
 * 等到只剩惰行：手柄回零后牵引力要一两秒才退完；画面的钟又推得比真实时间快，关门提示音这时可能还没响完。
 * 不等，量到的就是电机和提示音，不是滚动声
 */
export async function rollOn(page: Page): Promise<void> {
  await frames(page, 25)
  await page.waitForTimeout(1700)
}
/** 挂起要等淡出：定时器走画面的钟，淡出走真实时间，两样轮着来 */
export async function suspended(page: Page): Promise<boolean> {
  for (let i = 0; i < 25; i++) {
    await page.waitForTimeout(20)
    await frames(page, 1)
    if ((await heard(page)).open.every((state) => state === 'suspended')) return true
  }
  return false
}
/** 噪声每一小段都有大有小，量 8 段取平均 */
async function average(page: Page): Promise<Pick<Heard, 'levelDb' | 'toneShare'>> {
  let power = 0, tone = 0
  for (let i = 0; i < 8; i++) {
    const { levelDb, toneShare } = await heard(page)
    power += 10 ** (levelDb / 10) / 8
    tone += toneShare / 8
    await page.waitForTimeout(180)
  }
  return { levelDb: 10 * Math.log10(power), toneShare: tone }
}
/** 每条线从链接进去开一段。分成两份，好同时跑 */
export function testLines(port: number, part: 0 | 1): void {
  const { visit } = useSite(port, 'metro-audio-lines'), levels = new Map<string, number>()
  describe(`19 条线都听得见（${part + 1}/2）`, { concurrency: 3 }, () => {
    // 浦江线两份里都有，各自和钢轮的比
    for (const ride of RIDES.filter(({ id }, i) => i % 2 === part || id === 'pujiang')) {
      test(`${ride.name}：惰行时在响，只有一份声音，字幕说对线路和下一站`, async (t) => {
        const { page, end } = await visit(`?ride=${ride.id}`, { size: { width: 1024, height: 640 }, prepare: listen() })
        await arriveInCab(page)
        const { caption: begin } = await heard(page)
        assert.ok(begin.startsWith(ride.name), begin)
        await pilot(page, ({ kmh }) => kmh > 3)
        const { caption } = await heard(page)
        assert.ok(caption.startsWith(`下一站${ride.stations[1] ?? ''}`), caption)
        await coast(page, 30)
        const { open, made } = await settle(page), { levelDb, toneShare } = await average(page), { kmh } = await look(page)
        t.diagnostic(`惰行 ${kmh} km/h：${levelDb.toFixed(1)} dBFS，单音占 ${toneShare.toFixed(2)}，${caption}`)
        assert.deepEqual([open, made], [['running'], 1])
        assert.ok(levelDb > -60 && toneShare < 0.5, `${levelDb} ${toneShare}`)
        if ((await look(page)).count.includes('高架')) levels.set(ride.id, levelDb)
        await end()
      })
    }
  })
  // 桥本身会带低鸣，所以只和同样在高架上的比
  test('同在高架上，胶轮的浦江线比钢轮线都轻', () => {
    const { pujiang = NaN, ...steel } = Object.fromEntries(levels)
    assert.ok(Object.keys(steel).length >= 2, Object.keys(steel).join())
    assert.ok(Object.values(steel).every((levelDb) => levelDb > pujiang + 1), JSON.stringify([pujiang, steel]))
  })
}
/** 两块有没有叠在一起 */
export async function overlap(page: Page, a: string, b: string): Promise<boolean> {
  const [one, two] = await Promise.all([a, b].map((selector) => page.locator(selector).first().boundingBox()))
  assert.ok(one && two, `${one ? b : a} 不在画面上，比不出来`)
  return one.x < two.x + two.width && two.x < one.x + one.width && one.y < two.y + two.height && two.y < one.y + one.height
}
