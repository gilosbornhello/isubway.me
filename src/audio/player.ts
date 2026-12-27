// 声音的开关：一个 AudioContext，在点击里启动；暂停时淡出并挂起；重开清空；退出全部释放。
// 声音是附加的：没有设备、被浏览器拒绝，都只是没有声音，不抛错，不挡开车。出什么声由 mix 决定。

/** off 没开；blocked 等浏览器放行，下次点击再调用 start；unavailable 没有声音设备 */
export type AudioState = 'off' | 'blocked' | 'running' | 'paused' | 'unavailable'

/** 节点图。与 AudioContext 的开关分开，离线渲染也能用 */
export interface PlayerMix<Moment, Volume> {
  readonly output: AudioNode
  /** 总开关，0 至 1，平时为 1。放在限幅器之前，关上后限幅器里存着的声音才能排空 */
  readonly fade: AudioParam
  update(moment: Moment): void
  setVolume(volume: Volume): void
  /** 所有声源归零。挂起时立即归零，恢复后不会带出旧声音 */
  reset(): void
  stop(): void
}

export interface Player<Moment, Volume> {
  /** 要在点击或按键的处理函数里直接调用。已经开着时只是再试一次放行；stop 之后可以重新开 */
  start(): void
  /** 每帧送入当前状态。没在出声时什么也不做 */
  update(moment: Moment): void
  setVolume(volume: Volume): void
  pause(): void
  resume(): void
  /** 重开：清掉上一趟的声音，并解除暂停 */
  reset(): void
  /** 退出驾驶：淡出后释放全部资源 */
  stop(): void
  readonly state: AudioState
}

export interface PlayerOptions<Moment, Volume> {
  readonly volume: Volume
  readonly openContext?: (() => AudioContext) | undefined
  readonly createMix: (context: AudioContext, volume: Volume) => PlayerMix<Moment, Volume>
}

/** 从暂停到挂起共 60 毫秒：前 45 毫秒淡到 0，其余留给限幅器。它有 6 毫秒前瞻，没排空就挂起，恢复时会把旧声音吐出来 */
const FADE_MS = 60
export const FADE_S = 0.045
/** 淡到最后不足 1%，再直接归零 */
const FADE_SMOOTH_S = FADE_S / 5

/** 平方：滑块走一半，听起来也大约小一半 */
export const gainOf = (percent: number): number => (percent / 100) ** 2

const ignore = (): void => undefined

/** Chrome 才有：声音送到哪个设备。类型库还没有 */
type Routed = AudioContext & { setSinkId?(sinkId: string): Promise<void> }
/**
 * 头一次开系统的声音设备要两三百毫秒，页面会跟着停住，正好卡在发车那一帧。
 * 所以先不接设备，开好了再在后台换到平时的那个，换的时候页面照走。
 * 没有这个办法的浏览器不认 sinkId，照旧直接开；换不成也不用管，和没有设备一样，只是没有声音。
 */
function openQuietly(): AudioContext {
  const options: AudioContextOptions & { readonly sinkId: { readonly type: 'none' } } = { latencyHint: 'interactive', sinkId: { type: 'none' } }, context: Routed = new AudioContext(options)
  context.setSinkId?.('').catch(ignore)
  return context
}

export function createPlayer<Moment, Volume>({ volume: initialVolume, openContext = openQuietly, createMix }: PlayerOptions<Moment, Volume>): Player<Moment, Volume> {
  let volume = initialVolume
  let live: { readonly context: AudioContext; readonly mix: PlayerMix<Moment, Volume> } | null = null
  let isPaused = false
  let isUnavailable = false
  let suspending: ReturnType<typeof setTimeout> | undefined

  function open(): void {
    isUnavailable = false
    let context: AudioContext | undefined
    try {
      context = openContext()
      const mix = createMix(context, volume)
      mix.fade.value = 0
      mix.output.connect(context.destination)
      live = { context, mix }
    } catch {
      isUnavailable = true
      context?.close().catch(ignore)
    }
  }

  function resume(): void {
    isPaused = false
    clearTimeout(suspending)
    if (!live) return
    const { context, mix: { fade } } = live
    // 不等结果：被拒绝或一直没回应时，照样开车
    if (context.state !== 'running') context.resume().catch(ignore)
    fade.cancelScheduledValues(context.currentTime) // 淡出末尾的归零可能还没到
    fade.setTargetAtTime(1, context.currentTime, FADE_SMOOTH_S)
  }

  function fadeOut({ currentTime }: AudioContext, { fade }: PlayerMix<Moment, Volume>): void {
    fade.cancelScheduledValues(currentTime)
    fade.setTargetAtTime(0, currentTime, FADE_SMOOTH_S)
    fade.setValueAtTime(0, currentTime + FADE_S)
  }

  /** 定时器和声音不是同一个钟，所以到点后再看声音真的走到了没有 */
  function suspendAt(context: AudioContext, drainedS: number): void {
    const leftMs = context.state === 'running' ? Math.ceil((drainedS - context.currentTime) * 1000) : 0
    if (leftMs <= 0) context.suspend().catch(ignore)
    else suspending = setTimeout(() => suspendAt(context, drainedS), leftMs)
  }

  return {
    start() {
      if (!live) open()
      resume()
    },
    update(moment) {
      if (live && !isPaused && live.context.state === 'running') live.mix.update(moment)
    },
    setVolume(next) {
      volume = next
      live?.mix.setVolume(next)
    },
    pause() {
      if (!live || isPaused) return
      isPaused = true
      const { context, mix } = live
      fadeOut(context, mix)
      suspendAt(context, context.currentTime + FADE_MS / 1000)
    },
    resume,
    reset() {
      live?.mix.reset()
      resume()
    },
    stop() {
      clearTimeout(suspending)
      isPaused = false
      isUnavailable = false
      if (!live) return
      const { context, mix } = live
      const release = (): void => {
        mix.stop()
        context.close().catch(ignore)
      }
      if (context.state === 'running') {
        fadeOut(context, mix)
        setTimeout(release, FADE_MS)
      } else release()
      live = null
    },
    get state() {
      if (!live) return isUnavailable ? 'unavailable' : 'off'
      if (isPaused) return 'paused'
      return live.context.state === 'running' ? 'running' : 'blocked'
    },
  }
}
