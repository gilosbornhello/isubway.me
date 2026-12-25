import type { Snapshot } from '../core/index.ts'
import { createBrakeVoice } from './brake.ts'
import { createPlayer, gainOf, type Player, type PlayerMix } from './player.ts'
import { createTractionVoice } from './traction.ts'

// T08 的两种占位音：电机和制动。正式驾驶用 sound.ts，这一套留作两声源的校验基准，由 tests/e2e/drive.audio.* 直接引用。
// 开关、暂停、重开与正式声音是同一份 player.ts，所以那些检查对两边都有效。

export type { AudioState } from './player.ts'

/** 0 至 100。设置里的音量可以直接传入 */
export interface Volume { readonly master: number; readonly vehicle: number }

/** 一种声源。响度和音色由 read 从快照算出，怎样平滑地变由引擎管 */
export interface Voice {
  readonly source: AudioScheduledSourceNode
  readonly output: GainNode
  readonly tone: AudioParam
  read(train: Snapshot['train']): { readonly level: number; readonly toneHz: number }
}

export type AudioEngine = Player<Snapshot, Volume>
export type Mix = PlayerMix<Snapshot, Volume>
export interface AudioEngineOptions {
  readonly volume: Volume
  readonly openContext?: () => AudioContext
}

const SMOOTH_S = 0.03

export const createAudioEngine = ({ volume, openContext }: AudioEngineOptions): AudioEngine => createPlayer({ volume, openContext, createMix })

export function createMix(context: BaseAudioContext, volume: Volume): Mix {
  const voices = [createTractionVoice(context), createBrakeVoice(context)]
  const vehicle = new GainNode(context, { gain: gainOf(volume.vehicle) })
  const master = new GainNode(context, { gain: gainOf(volume.master) })
  const limiter = new DynamicsCompressorNode(context, { threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.1 })
  const fade = new GainNode(context)
  vehicle.connect(master).connect(fade).connect(limiter)
  const targets = new Map<AudioParam, number>()

  /** 目标没变就不再排，免得每帧都往时间表里加 */
  function glide(param: AudioParam, target: number): void {
    if (targets.get(param) === target) return
    targets.set(param, target)
    param.setTargetAtTime(target, context.currentTime, SMOOTH_S)
  }

  for (const { source, output } of voices) {
    output.connect(vehicle)
    source.start()
  }
  return {
    output: limiter,
    fade: fade.gain,
    update({ train, phase }) {
      // 越站或到终点后快照停在最后一刻，车速和力不再变，不能让它一直响
      const isOver = phase === 'finished' || phase === 'failed'
      for (const { output, tone, read } of voices) {
        const { level, toneHz } = read(train)
        glide(output.gain, isOver ? 0 : level)
        glide(tone, toneHz)
      }
    },
    setVolume(next) {
      glide(vehicle.gain, gainOf(next.vehicle))
      glide(master.gain, gainOf(next.master))
    },
    reset() {
      for (const { output: { gain } } of voices) {
        if (context.state === 'running') glide(gain, 0)
        else {
          gain.cancelScheduledValues(0)
          gain.setValueAtTime(0, context.currentTime)
          targets.set(gain, 0)
        }
      }
    },
    stop() {
      for (const { source } of voices) source.stop()
    },
  }
}
