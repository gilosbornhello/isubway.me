import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Page } from 'playwright'
import { rides } from '../../src/line/metro-rides.ts'
import { frames, look, pilot } from './metro.app.ts'
import { arriveInCab, useSite } from './metro-rides.app.ts'

const RIDES = rides()

// 正式页面的声音怎么量：在送往扬声器的那一根线上并一个分析器。应用不知道有人在听，没有给测试留口子。
// 无界面的 Chrome 自己静音。声音走真实时间，画面的钟由测试推，所以量之前两样都要等。

/** 音量变化的时间常数，见 docs/02 第 12 节 */
const FADE_TAU_S = 0.03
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
  const { connect } = AudioNode.prototype, { setTargetAtTime } = AudioParam.prototype
  // watch 打开后记下音量往 0 走是从声音的哪一刻开始的。slow、held 是故意弄坏的淡出，给反例用
  AudioParam.prototype.setTargetAtTime = function (to, at, tau) {
    if (!seen.watch || to !== 0 || tau !== ${FADE_TAU_S}) return setTargetAtTime.call(this, to, at, tau)
    seen.fadeAt ??= at
    if (seen.watch === 'held') { setTargetAtTime.call(this, 0.001, at, tau); return this.setValueAtTime(0, at + 0.33) }
    return setTargetAtTime.call(this, to, at, seen.watch === 'slow' ? 0.04 : tau)
  }
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode) {
      connect.call(this, to.context.tap = new AnalyserNode(to.context, { fftSize: 8192, smoothingTimeConstant: 0 }))
      connect.call(this, to.context.long = new AnalyserNode(to.context, { fftSize: 32768 }))
    }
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
  /** 最近 8192 个样本（约 171 毫秒）的平均响度，dBFS。刚静音时，前面还没淡完的也算在里面 */
  readonly levelDb: number
  /** 读的这一刻有多响：只看最后 10 毫秒。没在出声时是 NaN，拿它判断静音不会误过 */
  readonly nowDb: number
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
  const last = open.filter(({ state }) => state === 'running').map(({ tap, sampleRate }) => { const all = new Float32Array(tap.fftSize); tap.getFloatTimeDomainData(all); return all.slice(-Math.round(sampleRate / 100)) })[0]
  const nowDb = last ? 10 * Math.log10(Math.max(last.reduce((sum, value) => sum + value * value, 0) / last.length, 1e-14)) : NaN
  const bins = open.map(({ tap }) => { const db = new Float32Array(tap.frequencyBinCount); tap.getFloatFrequencyData(db); return [...db].map((value) => 10 ** (value / 10)) })[0] ?? [0]
  const from = Math.round(400 / 48000 * 8192), loudest = bins.indexOf(Math.max(...bins.slice(from)), from), share = bins.slice(Math.max(0, loudest - 3), loudest + 4).reduce((a, b) => a + b, 0) / (bins.reduce((a, b) => a + b, 0) || 1)
  return { toneShare: share, open: open.map(({ state }) => state), made: window.heard.contexts.length, levelDb: 10 * Math.log10(Math.max(power, 1e-14)), nowDb, spoken: window.heard.spoken, caption: document.querySelector('.hud-caption')?.textContent ?? '' }
})()`
export const heard = (page: Page): Promise<Heard> => page.evaluate(READ)
interface Clock { readonly atS: number; readonly isRunning: boolean }
const clockOf = (page: Page): Promise<Clock | null> => page.evaluate(`(() => { const own = window.heard.contexts.findLast(({ state }) => state !== 'closed'); return own ? { atS: own.currentTime, isRunning: own.state === 'running' } : null })()`)
const SETTLE_S = 0.35
/**
 * 画面走几帧，把状态送进去，再等声音自己的钟走 350 毫秒。机器忙时声音的钟会落后几十毫秒，只按机器的钟等就读早了。
 * 没有声音，或声音被拦住、停着时，它的钟不走，按机器的钟等
 */
export async function settle(page: Page): Promise<Heard> {
  await frames(page, 2)
  const from = (await clockOf(page))?.atS ?? 0
  await page.waitForTimeout(SETTLE_S * 1000)
  for (let i = 0; i < 400; i++) {
    const now = await clockOf(page)
    if (!now?.isRunning || now.atS - from >= SETTLE_S) return heard(page)
    await page.waitForTimeout(5)
  }
  return assert.fail('声音的钟不走')
}

/** 静音以后，从音量开始变化的那一刻算起，每个时刻前 10 毫秒有多响 */
export interface Fade { readonly beforeDb: number; readonly curve: readonly { readonly ms: number; readonly db: number }[]; readonly silentDb: number }
const FADE_MS = [60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300, 320, 340]
/** act 里静音并继续。整段从声音里一次取回，和取的时候机器忙不忙无关；取晚了、开头已经冲掉的，返回 null */
export async function fadeOf(page: Page, act: () => Promise<void>, kind: 'real' | 'slow' | 'held' = 'real'): Promise<Fade | null> {
  const beforeDb = (await heard(page)).levelDb
  await page.evaluate(`window.heard.fadeAt = undefined; window.heard.watch = '${kind}'`)
  await act()
  const read = `(() => {
    const { contexts, fadeAt } = window.heard, own = contexts.at(-1), all = new Float32Array(own.long.fftSize), size = Math.round(own.sampleRate / 100)
    own.long.getFloatTimeDomainData(all)
    if (fadeAt === undefined || own.currentTime - fadeAt < 0.36) return null
    const dbAt = (ms) => { const end = all.length - Math.round((own.currentTime - fadeAt - ms / 1000) * own.sampleRate), part = all.slice(Math.max(0, end - size), end); return 10 * Math.log10(Math.max(part.reduce((sum, value) => sum + value * value, 0) / size, 1e-14)) }
    return { isLate: (own.currentTime - fadeAt - ${(FADE_MS[0] ?? 0) / 1000}) * own.sampleRate + size > all.length, curve: ${JSON.stringify(FADE_MS)}.map((ms) => ({ ms, db: dbAt(ms) })), silentDb: dbAt(350) }
  })()`
  for (let i = 0; i < 400; i++) {
    const got = await page.evaluate<(Omit<Fade, 'beforeDb'> & { readonly isLate: boolean }) | null>(read)
    if (got) { await page.evaluate('window.heard.watch = undefined'); return got.isLate ? null : { beforeDb, curve: got.curve, silentDb: got.silentDb } }
    await page.waitForTimeout(5)
  }
  return assert.fail('静音以后声音的钟不走')
}
/** 噪声每 10 毫秒有响有轻，40 次实测偏离 −3.4 到 +5.4 dB */
const FADE_SLACK_DB = 10
/** 按 30 毫秒常数，每过 30 毫秒轻 8.7 dB。比该有的响就是有余音；前 260 毫秒比该有的轻太多，就是硬切 */
export function fadeFaults({ beforeDb, curve }: Fade): string[] {
  return curve.flatMap(({ ms, db }) => {
    const due = beforeDb - 20 * Math.LOG10E * (ms - 5) / 1000 / FADE_TAU_S
    return db > due + FADE_SLACK_DB || (ms <= 260 && db < due - FADE_SLACK_DB) ? [`${ms} 毫秒 ${db.toFixed(1)} dB，应当约 ${due.toFixed(1)}`] : []
  })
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
