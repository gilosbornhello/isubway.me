import { createSoundEngine, createSoundMix, type SoundEngine, type SoundVolume } from '../../src/audio/sound.ts'
import { SILENT_MOMENT, STEEL_TRAIN, type SoundMoment, type TrainSound } from '../../src/audio/params.ts'

// 只在测试里用。离线部分把正式的节点图渲染成采样来量、存成 wav；实时部分数真 AudioContext 里还在响的声源。

export const RATE = 44_100
export const FULL: SoundVolume = { master: 100, vehicle: 100, ambience: 100, alerts: 100 }
/** 从 atS 起送入的状态。reset 是重开 */
export interface Step { readonly atS: number; readonly moment?: Partial<SoundMoment>; readonly volume?: SoundVolume; readonly reset?: true }
export interface Measure {
  readonly rms: number; readonly peak: number
  /** 相邻采样的最大差，爆音会让它突然变大 */
  readonly jump: number
  /** 按频段的能量占比：200 Hz 以下、200 至 1000、1000 至 4000、4000 以上 */
  readonly bands: readonly number[]
  /** 声音的平均频率，粗略 */
  readonly centreHz: number
}
export interface Span { readonly fromS: number; readonly toS: number }
export interface Rendered { readonly whole: Measure; readonly spans: readonly Measure[]; readonly wav?: string }

let kept: { readonly left: Float32Array; readonly right: Float32Array } | null = null

/** 渲染一段。没写的字段沿用上一步的，timeS 由时刻填 */
export async function render(steps: readonly Step[], seconds: number, spans: readonly Span[] = [], { volume = FULL, train = {}, wantsWav = false }: { readonly volume?: SoundVolume; readonly train?: Partial<TrainSound>; readonly wantsWav?: boolean } = {}): Promise<Rendered> {
  const context = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE), mix = createSoundMix(context, volume)
  mix.setTrain({ ...STEEL_TRAIN, ...train })
  mix.output.connect(context.destination)
  let moment: SoundMoment = { ...SILENT_MOMENT, isOver: false }
  const apply = ({ atS, moment: change, volume: next, reset }: Step): void => {
    if (reset) mix.reset()
    if (next) mix.setVolume(next)
    moment = { ...moment, ...change, timeS: atS }
    mix.update(moment)
  }
  // 离线挂起只能落在 128 个采样的整块上，同一块里的合在一起做
  const grouped = new Map<number, Step[]>()
  for (const step of steps) { const block = Math.round(step.atS * RATE / 128); grouped.set(block, [...grouped.get(block) ?? [], step]) }
  for (const [block, group] of grouped) {
    if (block === 0) group.forEach(apply)
    else void context.suspend(block * 128 / RATE).then(() => { group.forEach(apply); return context.resume() })
  }
  const buffer = await context.startRendering(), left = buffer.getChannelData(0), right = buffer.getChannelData(1)
  kept = { left, right }
  const cut = ({ fromS, toS }: Span) => measure([left, right].map((channel) => channel.subarray(Math.round(fromS * RATE), Math.round(toS * RATE))))
  return { whole: cut({ fromS: 0, toS: seconds }), spans: spans.map(cut), ...(wantsWav ? { wav: wavOf(left, right) } : {}) }
}

/** 刚渲染的那一段里，每一帧（20 毫秒）的峰值和跳变，写检测报告用 */
export function envelope(): { readonly peak: number[]; readonly jump: number[]; readonly rms: number[] } {
  const size = RATE / 50, out = { peak: [] as number[], jump: [] as number[], rms: [] as number[] }
  if (!kept) return out
  for (let at = 0; at + size <= kept.left.length; at += size) {
    const { peak, jump, rms } = measure([kept.left.subarray(at, at + size), kept.right.subarray(at, at + size)])
    out.peak.push(peak); out.jump.push(jump); out.rms.push(rms)
  }
  return out
}

function measure(channels: readonly Float32Array[]): Measure {
  let energy = 0, peak = 0, jump = 0, count = 0
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i] ?? 0
      energy += sample * sample
      peak = Math.max(peak, Math.abs(sample))
      if (i > 0) jump = Math.max(jump, Math.abs(sample - (samples[i - 1] ?? 0)))
    }
    count += samples.length
  }
  const [first = new Float32Array()] = channels
  return { rms: Math.sqrt(energy / Math.max(1, count)), peak, jump, ...spectrum(first) }
}

/** 负例：一段中间断开的正弦，检测要抓得住 */
export const brokenSine = (): Measure => measure([Float32Array.from({ length: RATE / 2 }, (_, i) => (i > RATE / 4 + 55 ? 0 : 0.5 * Math.sin(2 * Math.PI * 200 * i / RATE)))])

/** 几块加窗傅里叶变换的平均 */
function spectrum(samples: Float32Array): Pick<Measure, 'bands' | 'centreHz'> {
  const size = 4096, power = new Float64Array(size / 2)
  const blocks = Math.min(12, Math.floor(samples.length / size))
  for (let block = 0; block < blocks; block++) {
    const from = Math.floor(block * (samples.length - size) / Math.max(1, blocks - 1)), re = new Float64Array(size), im = new Float64Array(size)
    for (let i = 0; i < size; i++) re[i] = (samples[from + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / size))
    fft(re, im)
    for (let i = 0; i < size / 2; i++) power[i] = (power[i] ?? 0) + (re[i] ?? 0) ** 2 + (im[i] ?? 0) ** 2
  }
  const bands = [0, 0, 0, 0]
  let sum = 0, weighted = 0
  power.forEach((value, i) => {
    const hz = i * RATE / size, band = hz < 200 ? 0 : hz < 1000 ? 1 : hz < 4000 ? 2 : 3
    bands[band] = (bands[band] ?? 0) + value
    sum += value
    weighted += value * hz
  })
  return { bands: bands.map((value) => (sum ? value / sum : 0)), centreHz: sum ? weighted / sum : 0 }
}
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j] ?? 0, re[i] ?? 0]; [im[i], im[j]] = [im[j] ?? 0, im[i] ?? 0] }
  }
  for (let size = 2; size <= n; size *= 2) for (let start = 0; start < n; start += size) for (let k = 0; k < size / 2; k++) {
    const angle = -2 * Math.PI * k / size, c = Math.cos(angle), s = Math.sin(angle), a = start + k, b = a + size / 2
    const x = (re[b] ?? 0) * c - (im[b] ?? 0) * s, y = (re[b] ?? 0) * s + (im[b] ?? 0) * c
    re[b] = (re[a] ?? 0) - x; im[b] = (im[a] ?? 0) - y
    re[a] = (re[a] ?? 0) + x; im[a] = (im[a] ?? 0) + y
  }
}

/** 32 位浮点 wav，原样，不缩放。用 base64 交给测试去存 */
function wavOf(left: Float32Array, right: Float32Array): string {
  const bytes = new ArrayBuffer(44 + left.length * 8), view = new DataView(bytes), word = (at: number, text: string) => { for (let i = 0; i < 4; i++) view.setUint8(at + i, text.charCodeAt(i)) }
  word(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); word(8, 'WAVE'); word(12, 'fmt '); view.setUint32(16, 16, true)
  view.setUint16(20, 3, true); view.setUint16(22, 2, true); view.setUint32(24, RATE, true); view.setUint32(28, RATE * 8, true); view.setUint16(32, 8, true); view.setUint16(34, 32, true)
  word(36, 'data'); view.setUint32(40, left.length * 8, true)
  left.forEach((sample, i) => { view.setFloat32(44 + i * 8, sample, true); view.setFloat32(48 + i * 8, right[i] ?? 0, true) })
  let text = ''
  const all = new Uint8Array(bytes)
  for (let i = 0; i < all.length; i += 32768) text += String.fromCharCode(...all.subarray(i, i + 32768))
  return btoa(text)
}

// ---- 实时 ----

let playing = 0
const contexts: AudioContext[] = [], taps: AnalyserNode[] = []
const { connect } = AudioNode.prototype
AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
  if (args[0] instanceof AudioDestinationNode && this.context instanceof AudioContext) {
    const tap = new AnalyserNode(this.context, { fftSize: 2048 })
    taps.push(tap)
    Reflect.apply(connect, this, [tap])
  }
  return Reflect.apply(connect, this, args)
} as typeof connect // 重载太多，这里原样转交
const { start, stop } = AudioScheduledSourceNode.prototype, count = (node: AudioNode, by: number): void => { if (node.context instanceof AudioContext) playing += by }
AudioScheduledSourceNode.prototype.start = AudioBufferSourceNode.prototype.start = function (this: AudioScheduledSourceNode, when?: number) { count(this, 1); start.call(this, when) }
AudioScheduledSourceNode.prototype.stop = function (when) { count(this, -1); stop.call(this, when) }

let engine: SoundEngine | undefined
export function open(): void {
  engine?.stop()
  engine = createSoundEngine({ volume: FULL, openContext() { const context = new AudioContext(); contexts.push(context); return context } })
}
export function run(...commands: readonly ('start' | 'pause' | 'resume' | 'reset' | 'stop' | Partial<SoundMoment>)[]): string | undefined {
  for (const command of commands) {
    if (typeof command === 'string') engine?.[command]()
    else engine?.update({ ...SILENT_MOMENT, isOver: false, ...command })
  }
  return engine?.state
}
export interface Heard { readonly state: string | undefined; readonly rms: number; readonly contexts: readonly string[]; readonly playing: number }
export function listen(): Heard {
  let energy = 0
  for (const tap of taps) {
    if (tap.context.state !== 'running') continue
    const samples = new Float32Array(tap.fftSize)
    tap.getFloatTimeDomainData(samples)
    energy += samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length
  }
  return { state: engine?.state, rms: Math.sqrt(energy), contexts: contexts.map(({ state }) => state), playing }
}
/** 从按下暂停到上下文真的挂起，用了多少毫秒；挂起时送往扬声器的声音还剩多少 */
export async function timePause(): Promise<{ readonly ms: number; readonly rms: number }> {
  const context = contexts.at(-1)
  if (!context) throw new Error('还没开声音')
  const from = performance.now()
  engine?.pause()
  while (context.state !== 'suspended') await new Promise((resolve) => { setTimeout(resolve, 2) })
  const all = new Float32Array(2048)
  taps.at(-1)?.getFloatTimeDomainData(all)
  const samples = all.subarray(-256) // 旧的在前，取最后约 5 毫秒
  return { ms: performance.now() - from, rms: Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length) }
}
