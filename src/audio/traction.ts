import type { Voice } from './engine.ts'

// 电机占位音：一个带谐波的音，音调随车速、响度随力。逆变器的分段音调留给 T13。

/** 车速每 1 m/s 对应的电机电频率：传动比 6.5、极对数 2、轮径 0.84 m，均为推定，见 docs/02 第 12 节 */
const MOTOR_HZ_PER_MS = 6.5 * 2 / (Math.PI * 0.84)
/** 只为占位听得清：电频率在低速时低到听不见，所以垫一个底音，并取二次谐波为主音。不是车辆参数 */
const BASE_HZ = 80
const PITCH_ORDER = 2
/** 主音和 3 个谐波的强弱，越高越弱，听起来柔和 */
const HARMONICS = [0, 1, 0.4, 0.2, 0.1]
const FULL_LEVEL = 0.22
/** 电制动时电机也出力，比牵引轻一些 */
const ELECTRIC_BRAKE_SHARE = 0.4

export function createTractionVoice(context: BaseAudioContext): Voice {
  const wave = context.createPeriodicWave(new Float32Array(HARMONICS.length), new Float32Array(HARMONICS))
  const source = new OscillatorNode(context, { frequency: BASE_HZ, periodicWave: wave })
  const output = new GainNode(context, { gain: 0 })
  source.connect(output)
  return {
    source, output, tone: source.frequency,
    read({ v, tractionRatio, brakeRatio, electricBrakeShare }) {
      const electric = v > 0 ? brakeRatio * electricBrakeShare * ELECTRIC_BRAKE_SHARE : 0
      return { level: FULL_LEVEL * Math.max(tractionRatio, electric), toneHz: BASE_HZ + PITCH_ORDER * MOTOR_HZ_PER_MS * v }
    },
  }
}
