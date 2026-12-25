import { createAudioEngine, createMix, type AudioEngine, type AudioState, type Volume } from '../../src/audio/engine.ts'
import type { Snapshot } from '../../src/core/index.ts'

// 只在测试里用。离线部分把同一套节点图渲染成采样来量；实时部分用真的 AudioContext，在通往扬声器的最后一根线上旁听。

const RATE = 32_000

/** 从 atS 起送入的快照或音量 */
export interface Cue { readonly atS: number; readonly snapshot?: Snapshot; readonly volume?: Volume; readonly reset?: true }
/** 频率要逐个扫，慢，要用才算；没算时三个频率项都是 0 */
export interface Span { readonly fromS: number; readonly toS: number; readonly withTone?: true }
export interface Sound {
  readonly rms: number
  readonly peak: number
  /** 相邻采样的最大差，爆音会让它突然变大 */
  readonly jump: number
  /** 40 至 1500 Hz 里最强的单音，及它占总能量的比例。噪声的比例很小 */
  readonly toneHz: number
  readonly toneShare: number
  /** 能量的平均频率 */
  readonly centreHz: number
}

/** 渲染一段，量出每个区间的声音 */
export async function render(cues: readonly Cue[], seconds: number, spans: readonly Span[], volume: Volume = { master: 100, vehicle: 100 }): Promise<Sound[]> {
  const context = new OfflineAudioContext(1, Math.ceil(seconds * RATE), RATE)
  const mix = createMix(context, volume)
  mix.output.connect(context.destination)
  const apply = (cue: Cue): void => {
    if (cue.reset) mix.reset()
    if (cue.volume) mix.setVolume(cue.volume)
    if (cue.snapshot) mix.update(cue.snapshot)
  }
  for (const cue of cues) {
    if (cue.atS === 0) apply(cue)
    else void context.suspend(cue.atS).then(() => { apply(cue); return context.resume() })
  }
  const samples = (await context.startRendering()).getChannelData(0)
  return spans.map(({ fromS, toS, withTone = false }) => measure(samples.subarray(Math.round(fromS * RATE), Math.round(toS * RATE)), RATE, withTone))
}

function measure(samples: Float32Array, rate: number, withTone: boolean): Sound {
  let energy = 0, peak = 0, jump = 0
  samples.forEach((sample, i) => {
    energy += sample * sample
    peak = Math.max(peak, Math.abs(sample))
    jump = Math.max(jump, Math.abs(sample - (samples[i - 1] ?? sample)))
  })
  let toneHz = 0, best = 0, sum = 0, weighted = 0
  const part = samples.subarray(0, Math.min(samples.length, rate / 2))
  const partEnergy = part.reduce((total, sample) => total + sample * sample, 0)
  for (let hz = 40; withTone && hz <= 4000 && partEnergy > 0; hz += hz < 1500 ? 2 : 20) {
    const power = powerAt(part, hz, rate)
    if (hz < 1500 && power > best) { best = power; toneHz = hz }
    const width = hz < 1500 ? 2 : 20
    sum += power * width
    weighted += power * width * hz
  }
  // 加窗后，一个幅度 A 的单音在自己的频率上得到 (A·N/4)²，总能量是 A²·N/2
  return { rms: Math.sqrt(energy / samples.length), peak, jump, toneHz, toneShare: partEnergy ? best * 8 / part.length / partEnergy : 0, centreHz: sum ? weighted / sum : 0 }
}

/** 某个频率上的强度（Goertzel，加汉宁窗） */
function powerAt(samples: Float32Array, hz: number, rate: number): number {
  const turn = 2 * Math.cos(2 * Math.PI * hz / rate), step = 2 * Math.PI / samples.length
  let a = 0, b = 0
  for (let i = 0; i < samples.length; i++) {
    const next = (samples[i] ?? 0) * (0.5 - 0.5 * Math.cos(step * i)) + turn * a - b
    b = a
    a = next
  }
  return a * a + b * b - turn * a * b
}

// 实时部分

let engine: AudioEngine | undefined
const contexts: AudioContext[] = []
const TAP_SIZE = 1024
const taps: AnalyserNode[] = []
/** 一次能留住 0.6 秒以上，事后读一次就不会漏掉中间哪一段 */
const RECORD_SIZE = 32768
const recorders: AnalyserNode[] = []
let playing = 0

// 记下还在响的声源，并在接到扬声器的那一处旁听
const { connect } = AudioNode.prototype
AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
  if (args[0] instanceof AudioDestinationNode && this.context instanceof AudioContext) {
    const tap = new AnalyserNode(this.context, { fftSize: TAP_SIZE })
    const recorder = new AnalyserNode(this.context, { fftSize: RECORD_SIZE })
    taps.push(tap)
    recorders.push(recorder)
    Reflect.apply(connect, this, [tap])
    Reflect.apply(connect, this, [recorder])
  }
  return Reflect.apply(connect, this, args)
} as typeof connect // 重载太多，这里原样转交
const { start, stop } = AudioScheduledSourceNode.prototype
const count = (node: AudioNode, by: number): void => { if (node.context instanceof AudioContext) playing += by } // 离线渲染的不算
AudioScheduledSourceNode.prototype.start = function (when) { count(this, 1); start.call(this, when) }
AudioBufferSourceNode.prototype.start = function (when) { count(this, 1); start.call(this, when) }
AudioScheduledSourceNode.prototype.stop = function (when) { count(this, -1); stop.call(this, when) }

const FAULTS: Record<string, () => AudioContext> = {
  none: () => new AudioContext(),
  throws: () => { throw new DOMException('没有声音设备', 'NotSupportedError') },
  rejects: () => Object.assign(silenced(), { resume: () => Promise.reject(new DOMException('不让播放', 'NotAllowedError')) }),
  hangs: () => Object.assign(silenced(), { resume: () => new Promise<void>(() => undefined) }),
}
/** 测试页面里有过用户手势，新开的会自己响起来，先按住 */
function silenced(): AudioContext {
  const context = new AudioContext()
  void context.suspend()
  return context
}

export function open(fault = 'none', volume: Volume = { master: 100, vehicle: 100 }): void {
  engine?.stop()
  engine = createAudioEngine({
    volume,
    openContext() {
      const context = (FAULTS[fault] ?? FAULTS.none)?.() ?? new AudioContext()
      contexts.push(context)
      return context
    },
  })
}

type Command = 'start' | 'pause' | 'resume' | 'reset' | 'stop'
/** 依次执行，返回执行完马上读到的状态 */
export function run(...commands: (Command | Snapshot | Volume)[]): AudioState | undefined {
  for (const command of commands) {
    if (typeof command === 'string') engine?.[command]()
    else if ('tick' in command) engine?.update(command)
    else engine?.setVolume(command)
  }
  return engine?.state
}

export interface Live { readonly state: AudioState | undefined; readonly rms: number; readonly contexts: readonly string[]; readonly playing: number }
/** 正在送往扬声器的声音，取最近 20 多毫秒。所有还开着的 AudioContext 加在一起 */
export function listen(): Live {
  let energy = 0
  for (const tap of taps) {
    if (tap.context.state !== 'running') continue
    const samples = new Float32Array(tap.fftSize)
    tap.getFloatTimeDomainData(samples)
    energy += samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length
  }
  return { state: engine?.state, rms: Math.sqrt(energy), contexts: contexts.map(({ state }) => state), playing }
}

/** 按这么多采样（不到 3 毫秒）分段量，很短的一声也不会被平均掉 */
const BLOCK = 128

/** 挂起时重开，从恢复后的第一个新采样量起，0.3 秒里最响的一段。挂起之前的采样按时刻切掉，不算进来 */
export async function loudestAfterReset(snapshot: Snapshot): Promise<number> {
  const context = contexts.at(-1), recorder = recorders.at(-1)
  if (!context || !recorder) throw new Error('还没开声音')
  const pausedS = context.currentTime
  run('reset')
  while (context.currentTime < pausedS + 0.3) {
    run(snapshot)
    await new Promise((resolve) => setTimeout(resolve, 4))
  }
  const fresh = Math.round((context.currentTime - pausedS) * context.sampleRate)
  if (fresh > RECORD_SIZE) throw new Error('隔得太久，开头已经不在了')
  const samples = new Float32Array(RECORD_SIZE)
  recorder.getFloatTimeDomainData(samples)
  let loudest = 0
  for (let from = RECORD_SIZE - fresh; from < RECORD_SIZE; from += BLOCK) {
    const block = samples.subarray(from, from + BLOCK)
    loudest = Math.max(loudest, Math.sqrt(block.reduce((sum, sample) => sum + sample * sample, 0) / block.length))
  }
  return loudest
}

/** 放一个按钮，用真的点击来开声音 */
export function addStartButton(): void {
  const node = document.createElement('button')
  node.id = 'audio-start'
  node.textContent = '开始驾驶'
  node.style.cssText = 'position:fixed;inset:0;z-index:99'
  node.addEventListener('click', () => engine?.start())
  document.body.append(node)
}
