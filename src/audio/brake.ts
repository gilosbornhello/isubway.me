import type { Voice } from './engine.ts'

// 制动占位音：带通噪声，响度随制动力。摩擦声的细节和缓解时的放气声留给 T13。

const NOISE_S = 3
const FULL_LEVEL = 0.7
/** 电制动时只剩一点声音，换成摩擦制动后才全响。占位用，不是车辆参数 */
const ELECTRIC_LEVEL_SHARE = 0.35
/** 低于这个车速跟着变小，停稳正好为 0：停车后手柄还在制动位，不能一直响 */
const FADE_BELOW_MS = 1.5
const CENTRE_HZ = 350
const CENTRE_HZ_PER_MS = 20

export function createBrakeVoice(context: BaseAudioContext): Voice {
  const source = new AudioBufferSourceNode(context, { buffer: createNoise(context), loop: true })
  const filter = new BiquadFilterNode(context, { type: 'bandpass', frequency: CENTRE_HZ, Q: 0.7 })
  const output = new GainNode(context, { gain: 0 })
  source.connect(filter).connect(output)
  return {
    source, output, tone: filter.frequency,
    read({ v, brakeRatio, electricBrakeShare }) {
      const friction = ELECTRIC_LEVEL_SHARE + (1 - ELECTRIC_LEVEL_SHARE) * (1 - electricBrakeShare)
      return { level: FULL_LEVEL * brakeRatio * friction * Math.min(1, v / FADE_BELOW_MS), toneHz: CENTRE_HZ + CENTRE_HZ_PER_MS * v }
    },
  }
}

/** 白噪声。用固定种子的线性同余数列，每次都一样，测量才可重复 */
function createNoise(context: BaseAudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, NOISE_S * context.sampleRate, context.sampleRate)
  let seed = 1
  buffer.copyToChannel(buffer.getChannelData(0).map(() => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    return seed / 2 ** 31 - 1
  }), 0)
  return buffer
}
