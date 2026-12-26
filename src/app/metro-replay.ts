import { readTape } from '../core/metro-tape.ts'
import type { MetroRules, MetroSide, MetroSnapshot, MetroState, MetroWorld } from '../core/metro.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { MetroVisit } from '../world/metro-crowd.ts'
import type { LimitWatch } from './metro-limits-run.ts'
import { createMetroRun, type MetroRun } from './metro-run.ts'

// 回看：照录带在内核里重走一遍，每 0.1 秒留一格，再当成一趟「只能看不能开」的车交给驾驶页画。

const STEP_S = 0.02
/** 每 5 步一格，与速度曲线相同 */
const EVERY_TICKS = 5
const FRAME_S = EVERY_TICKS * STEP_S
const MAX_FRAME_MS = 250

interface Frame { readonly now: MetroSnapshot; readonly handle: number; readonly drive: number }
export interface Film { readonly run: MetroRun; readonly frames: readonly Frame[]; readonly lengthS: number }
export interface FilmOptions { readonly plan: TripPlan; readonly rules: MetroRules; readonly sides: readonly (MetroSide | null)[]; readonly watch: LimitWatch; readonly tape: { readonly text: string; readonly hash: string }; /** 当时的雨和人，见 metro-run.ts */ readonly world?: MetroWorld }

/** 对不上、录带坏了都是 null */
export function filmTrip({ plan, rules, sides, watch, tape, world }: FilmOptions): Film | null {
  const frames: Frame[] = []
  const own: { run: MetroRun | null } = { run: null }
  const keep = (now: MetroSnapshot, handle: number): void => { frames.push({ now, handle, drive: own.run?.save().drive ?? 0 }) }
  const run = own.run = createMetroRun({ plan, rules, sides, watch, ...(world && { world }), assist: false, onEvent: () => undefined, onStep(now, handle) { if (now.tick % EVERY_TICKS === 0 || now.finished) keep(now, handle) }, onPause: () => undefined, onView: () => undefined, onAssist: () => undefined })
  keep(run.now, 0)
  try { run.catchUp(readTape(tape.text)) } catch { return null }
  return run.hash() === tape.hash ? { run, frames, lengthS: run.now.timeS } : null
}

export interface ReplayRun extends MetroRun {
  readonly timeS: number
  readonly lengthS: number
  readonly isPlaying: boolean
  readonly rate: number
  play(isOn: boolean): void
  setRate(rate: number): void
  seek(timeS: number): void
}
export interface ReplayKeys { readonly onPlay: () => void; readonly onView: () => void }
/** 停着看、快放、拖动都行。按键只剩两个用处：暂停键停住或播放，视角键换一处看 */
export function createReplayRun({ run, frames, lengthS }: Film, { onPlay, onView }: ReplayKeys): ReplayRun {
  const state = run.save(), { plan, tally, visits: all } = run
  let timeS = 0, isPlaying = true, rate = 1, lastMs: number | null = null, shown: { readonly key: string; readonly visits: readonly MetroVisit[] } | null = null
  const at = (): number => Math.min(frames.length - 1, Math.floor(timeS / FRAME_S + 1e-6)), frame = (i: number): Frame => { const own = frames[Math.max(0, Math.min(frames.length - 1, i))]; if (!own) throw new Error('录像是空的'); return own }
  /** 那一刻还没发生的开门关门，不能先让站台上的人知道 */
  function visitsNow(): readonly MetroVisit[] {
    const known = all.filter(({ alignS }) => alignS <= timeS), last = known.at(-1), key = `${known.length} ${last?.openS != null && last.openS <= timeS} ${last?.closeS != null && last.closeS <= timeS}`
    if (shown?.key !== key) shown = { key, visits: known.map((visit) => ({ ...visit, openS: visit.openS !== null && visit.openS <= timeS ? visit.openS : null, closeS: visit.closeS !== null && visit.closeS <= timeS ? visit.closeS : null })) }
    return shown.visits
  }
  const play = (isOn: boolean): void => { if (isOn && timeS >= lengthS) timeS = 0; isPlaying = isOn; lastMs = null }
  return {
    plan, tally, assist: false, pausedBy: null, canSection: false, lengthS,
    get now() { return frame(at()).now },
    get handle() { return frame(at()).handle },
    get visits() { return visitsNow() },
    leaves: run.leaves, // 每条都带着时刻，用的人只看到这一刻为止
    get timeS() { return timeS },
    get isPlaying() { return isPlaying },
    get rate() { return rate },
    motion() {
      const { now } = frame(at()), { now: next } = frame(at() + 1), t = Math.max(0, Math.min(1, (timeS - now.timeS) / Math.max(STEP_S, next.timeS - now.timeS)))
      return { x: now.x + (next.x - now.x) * t, timeS: now.timeS + (next.timeS - now.timeS) * t, doorProgress: now.door.progress + (next.door.progress - now.door.progress) * t, doorSide: next.door.side ?? now.door.side }
    },
    press(action) { if (action === 'pause' || action === 'releaseEmergency') { onPlay(); return true } if (action === 'view') { onView(); return true } return false },
    release: () => undefined, move: () => false,
    frame(nowMs) {
      const seconds = Math.max(0, Math.min(MAX_FRAME_MS, nowMs - (lastMs ?? nowMs))) / 1000
      lastMs = nowMs
      if (!isPlaying) return
      timeS = Math.min(lengthS, timeS + seconds * rate)
      if (timeS >= lengthS) isPlaying = false
    },
    play, setRate(next) { rate = next },
    seek(next) { timeS = Math.max(0, Math.min(lengthS, next)); lastMs = null },
    pause() { play(false) }, resume: () => undefined, restartTrip: () => undefined, restartSection: () => undefined,
    save: (): MetroState => ({ ...state, drive: frame(at()).drive }), hash: run.hash, catchUp: () => undefined,
  }
}
