import { createCues, type Cue } from './cues.ts'
import { soundOf, STEEL_TRAIN, type SoundMoment, type SoundTargets, type TrainSound } from './params.ts'
import { createPlayer, FADE_S, gainOf, type Player, type PlayerMix } from './player.ts'

// 正式的声音，见 docs/02 第 12 节：车辆、环境、提示三条总线汇入总音量和限幅器；第四条是语音，浏览器不让它进节点图，在 speech.ts 里单管音量。
// 声源一直开着，只调增益和频率，所以活动节点数不变。重开时把声源整套换新，余音也一起没了。

/** 0 至 100。设置里的音量可以直接传入 */
export interface SoundVolume { readonly master: number; readonly vehicle: number; readonly ambience: number; readonly alerts: number }
export interface SoundMix extends PlayerMix<SoundMoment, SoundVolume> { setTrain(train: TrainSound): void }
export interface SoundEngine extends Player<SoundMoment, SoundVolume> {
  /** 换车。没在响时也记住 */
  setTrain(train: TrainSound): void
  /** 在任何点击、按键里都可以调用：该响却没响时再试一次，别的时候什么也不做 */
  wake(): void
}
export interface SoundEngineOptions { readonly volume: SoundVolume; readonly openContext?: () => AudioContext }

/** 参数变化的时间常数，见 docs/02 第 12 节 */
const SMOOTH_S = 0.03
const NOISE_S = 4
/** 最后一道保险：小声原样通过，再大也到不了 −1 dBFS */
const CEILING = 0.88, STRAIGHT_TO = 0.6

export function createSoundEngine({ volume, openContext }: SoundEngineOptions): SoundEngine {
  let train = STEEL_TRAIN, mix: SoundMix | null = null
  const player = createPlayer<SoundMoment, SoundVolume>({
    volume, openContext,
    createMix(context, own) {
      mix = createSoundMix(context, own)
      mix.setTrain(train)
      return mix
    },
  })
  return {
    ...player,
    get state() { return player.state },
    setTrain(next) { train = next; mix?.setTrain(next) },
    wake() { if (player.state === 'off' || player.state === 'blocked') player.start() },
  }
}

export function createSoundMix(context: BaseAudioContext, volume: SoundVolume): SoundMix {
  const gain = (level = 1) => new GainNode(context, { gain: level }), buffers = createBuffers(context)
  const vehicle = gain(gainOf(volume.vehicle)), ambience = gain(gainOf(volume.ambience)), alerts = gain(gainOf(volume.alerts)), master = gain(gainOf(volume.master)), fade = gain()
  const limiter = new DynamicsCompressorNode(context, { threshold: -6, knee: 4, ratio: 20, attack: 0.002, release: 0.12 }), output = new WaveShaperNode(context, { curve: ceilingCurve() })
  for (const bus of [vehicle, ambience, alerts]) bus.connect(master)
  master.connect(fade).connect(limiter).connect(output)
  const buses = { vehicle, ambience, alerts }, cues = createCues()
  let voices = createVoices(context, buffers, buses), train = STEEL_TRAIN
  return {
    output, fade: fade.gain,
    setTrain(next) { train = next },
    update(moment) {
      voices.update(soundOf(moment, train))
      for (const cue of cues.next(moment)) voices.play(cue)
    },
    setVolume(next) {
      for (const [node, percent] of [[vehicle, next.vehicle], [ambience, next.ambience], [alerts, next.alerts], [master, next.master]] as const) node.gain.setTargetAtTime(gainOf(percent), context.currentTime, SMOOTH_S)
    },
    reset() {
      voices.stop()
      cues.reset()
      voices = createVoices(context, buffers, buses)
    },
    stop() { voices.stop() },
  }
}

// ---- 声源 ----

interface Buffers { readonly white: AudioBuffer; readonly pink: AudioBuffer; readonly tunnel: AudioBuffer; readonly station: AudioBuffer }
interface Voices { update(targets: SoundTargets): void; play(cue: Cue): void; stop(): void }
type Buses = Readonly<Record<'vehicle' | 'ambience' | 'alerts', AudioNode>>

/** 电机：主音和 3 个谐波 */
const HARMONICS = [0, 0.4, 0.6, 0.5, 0.35]

function createVoices(context: BaseAudioContext, { white, pink, tunnel, station }: Buffers, { vehicle, ambience, alerts }: Buses): Voices {
  const outs: GainNode[] = [], sources: AudioScheduledSourceNode[] = []
  const gain = (level = 0) => new GainNode(context, { gain: level })
  const filter = (type: BiquadFilterType, frequency: number, Q = 0.7) => new BiquadFilterNode(context, { type, frequency, Q })
  const run = <T extends AudioScheduledSourceNode>(source: T): T => { source.start(); sources.push(source); return source }
  const tone = (options: OscillatorOptions) => run(new OscillatorNode(context, options))
  /** 一条线接下去，返回最后一个 */
  const chain = <T extends AudioNode>(first: AudioNode, ...rest: readonly [...AudioNode[], T]): T => { rest.reduce((from, to) => from.connect(to), first); return rest[rest.length - 1] as T } // 末项的类型由参数保证
  const outTo = (bus: AudioNode): GainNode => { const out = gain(1); out.connect(bus); outs.push(out); return out }

  const hiss = run(new AudioBufferSourceNode(context, { buffer: white, loop: true })), rumble = run(new AudioBufferSourceNode(context, { buffer: pink, loop: true }))
  // 车上的声音都先过「多远」和「隔着车厢」，再分一份去余音
  const train = gain(), cabin = filter('lowpass', 3400), out = outTo(vehicle)
  chain(train, cabin, out)
  const tunnelWet = gain(), stationWet = gain()
  chain(cabin, tunnelWet, new ConvolverNode(context, { buffer: tunnel }), out)
  chain(cabin, stationWet, new ConvolverNode(context, { buffer: station }), out)

  const motor = tone({ frequency: 1, periodicWave: context.createPeriodicWave(new Float32Array(HARMONICS.length), new Float32Array(HARMONICS)) }), motorCut = filter('lowpass', 2600), motorGain = gain()
  chain(motor, motorCut, motorGain, filter('highpass', 28), train) // 起步那一刻电机频率是 0，等于直流，滤掉
  const inverter = tone({ type: 'triangle', frequency: 700 }), inverterGain = gain()
  chain(inverter, inverterGain, train)
  // 滚动：粉噪声的两个频带，低的为主；再按转向架经过的节拍轻轻起伏，深了、太整齐了就像一阵阵风
  const low = filter('bandpass', 130, 0.8), high = filter('bandpass', 416, 0.7), pulse = gain(1), rollGain = gain(), beat = tone({ frequency: 0 })
  chain(rumble, low, pulse)
  chain(rumble, high, gain(0.35), pulse)
  chain(beat, gain(0.08)).connect(pulse.gain)
  chain(pulse, rollGain, train)
  const bridgeGain = gain(), squealBand = filter('bandpass', 2400, 24), squealGain = gain(), frictionGain = gain(), slideGain = gain()
  chain(rumble, filter('lowpass', 105, 1.2), bridgeGain, train)
  chain(hiss, squealBand, gain(7), squealGain, train) // 滤到这么窄就很轻了，补回来才不被滚动声盖住
  chain(hiss, filter('bandpass', 430, 0.9), frictionGain, train)
  chain(rumble, filter('bandpass', 1100, 0.8), slideGain, train)
  const releaseGain = gain(), thumpGain = gain()
  chain(hiss, filter('highpass', 2200), releaseGain, train)
  chain(rumble, filter('lowpass', 260), gain(2), thumpGain, train)
  chain(tone({ frequency: 74 }), gain(0.5), thumpGain)

  const airBand = filter('lowpass', 520), airGain = gain()
  chain(rumble, airBand, airGain, outTo(ambience))
  const chime = tone({ frequency: 620 }), chimeGain = gain(), alarm = tone({ frequency: 880 }), alarmGain = gain(), signals = outTo(alerts)
  const note = tone({ type: 'triangle', frequency: 400 }), noteGain = gain()
  chain(chime, chimeGain, signals)
  chain(note, noteGain, signals)
  chain(alarm, alarmGain, signals)

  const targets = new Map<AudioParam, number>()
  /** 目标没变就不再排，免得每帧都往时间表里加 */
  function glide(param: AudioParam, target: number, smoothS = SMOOTH_S): void {
    if (targets.get(param) === target) return
    targets.set(param, target)
    param.setTargetAtTime(target, context.currentTime, smoothS)
  }
  /** 从现在的值起，快起慢收。重叠时接着上一声，不会跳 */
  function hit({ gain: param }: GainNode, level: number, attackS: number, holdS: number, decayS: number, atS = context.currentTime): void {
    param.setTargetAtTime(level, atS, attackS)
    param.setTargetAtTime(0, atS + holdS, decayS)
  }
  /** 自拟的两音提示：关门是高低来回三遍，开门是低高一遍。只为分得清，不成曲调，也不照任何线路 */
  function ring(tones: readonly number[], voice: OscillatorNode = chime, level: GainNode = chimeGain, waitS = 0.01): void {
    level.gain.cancelScheduledValues(context.currentTime)
    tones.forEach((hz, i) => {
      const atS = context.currentTime + waitS + i * 0.24
      voice.frequency.setValueAtTime(hz, atS) // 上一声已经收完，换频率听不见
      hit(level, 0.12, 0.008, 0.13, 0.016, atS)
    })
  }
  const PLAY: Readonly<Record<Cue, () => void>> = {
    closeChime: () => ring([730, 580, 730, 580, 730, 580]), openChime: () => ring([580, 730]),
    lock: () => hit(thumpGain, 0.8, 0.003, 0.03, 0.05), openStop: () => hit(thumpGain, 0.3, 0.006, 0.03, 0.06),
    // 路上的事，自拟，都很短：扣车平着两声，放行往上走，夹门低低三声，前车往下走。夹门时开门的提示正在响，等它响完
    held: () => ring([400, 400], note, noteGain), released: () => ring([400, 640], note, noteGain), blocked: () => ring([320, 320, 320], note, noteGain, 0.6), ahead: () => ring([500, 370], note, noteGain),
    release: () => hit(releaseGain, 0.16, 0.02, 0.12, 0.09), // 连收尾约 400 毫秒
  }

  return {
    update(to) {
      for (const [param, target] of [
        [motorGain.gain, to.motorLevel], [motor.frequency, to.motorHz], [motorCut.frequency, to.motorCutHz], [inverterGain.gain, to.inverterLevel], [inverter.frequency, to.inverterHz],
        [rollGain.gain, to.rollLevel], [low.frequency, to.rollHz], [high.frequency, to.rollHz * 3.2], [beat.frequency, to.beatHz], [bridgeGain.gain, to.bridgeLevel],
        [squealGain.gain, to.squealLevel], [squealBand.frequency, to.squealHz], [frictionGain.gain, to.frictionLevel], [slideGain.gain, to.slideLevel],
        [airGain.gain, to.airLevel * to.trainLevel], [airBand.frequency, to.airHz], [alarmGain.gain, to.alarmLevel], [alarm.frequency, to.alarmHz],
        [tunnelWet.gain, to.tunnelWet], [stationWet.gain, to.stationWet], [train.gain, to.trainLevel], [cabin.frequency, to.cabinHz],
      ] as const) glide(param, target)
    },
    play: (cue) => PLAY[cue](),
    stop() {
      // 挂起时时间不走，直接断开；正在响就先淡掉，免得「啪」一声
      const isRunning = context.state === 'running', atS = context.currentTime
      for (const out of outs) if (isRunning) { out.gain.setTargetAtTime(0, atS, FADE_S / 5); out.gain.setValueAtTime(0, atS + FADE_S) } else out.disconnect()
      for (const source of sources) source.stop(isRunning ? atS + FADE_S : 0)
      const [last] = sources
      if (isRunning && last) last.onended = () => { for (const out of outs) out.disconnect() }
    },
  }
}

// ---- 事先算好的 ----

/** 噪声用固定种子的线性同余数列，每次都一样，测量才可重复 */
function noiseFrom(seed: number): () => number {
  let state = seed
  return () => { state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0; return state / 2 ** 31 - 1 }
}

function createBuffers(context: BaseAudioContext): Buffers {
  const { sampleRate } = context, length = NOISE_S * sampleRate, seam = Math.round(sampleRate / 20)
  const fill = (channels: number, size: number, write: (samples: Float32Array<ArrayBuffer>, channel: number) => void): AudioBuffer => {
    const buffer = context.createBuffer(channels, size, sampleRate)
    for (let channel = 0; channel < channels; channel++) write(buffer.getChannelData(channel), channel)
    return buffer
  }
  /** 两个声道各用各的噪声，听起来才有宽度。decayS 是剩千分之一的时间，cut 越小越闷 */
  const echo = (decayS: number, cut: number, firstS: number): AudioBuffer => fill(2, Math.round(decayS * sampleRate), (samples, channel) => {
    const noise = noiseFrom(7 + channel), firstAt = firstS * sampleRate
    let soft = 0
    samples.forEach((_, i) => { soft += cut * (noise() - soft); samples[i] = i < firstAt ? 0 : soft * Math.exp(-6.9 * i / samples.length) })
  })
  return {
    white: fill(1, length, (samples) => { const noise = noiseFrom(1); samples.forEach((_, i) => { samples[i] = noise() }) }),
    pink: fill(1, length, (samples) => {
      const noise = noiseFrom(2), state = [0, 0, 0], poles = [[0.99765, 0.099], [0.963, 0.2965], [0.57, 1.0527]] as const, next = (): number => {
        const white = noise()
        poles.forEach(([keep, take], i) => { state[i] = keep * (state[i] ?? 0) + take * white })
        return ((state[0] ?? 0) + (state[1] ?? 0) + (state[2] ?? 0) + white * 0.1848) * 0.16
      }
      samples.forEach((_, i) => { samples[i] = next() })
      // 末尾慢慢换成倒着放的开头，最后一个采样正好接上第一个，循环时听不出断口
      for (let i = 0; i < seam; i++) { const at = length - seam + i, t = i / seam; samples[at] = (samples[at] ?? 0) * Math.sqrt(1 - t) + (samples[seam - i] ?? 0) * Math.sqrt(t) }
    }),
    tunnel: echo(0.5, 0.35, 0.004), station: echo(1.9, 0.75, 0.018),
  }
}

function ceilingCurve(): Float32Array<ArrayBuffer> {
  return new Float32Array(4097).map((_, i) => {
    const x = i / 2048 - 1, size = Math.abs(x), room = CEILING - STRAIGHT_TO
    return Math.sign(x) * (size <= STRAIGHT_TO ? size : STRAIGHT_TO + room * Math.tanh((size - STRAIGHT_TO) / room))
  })
}
