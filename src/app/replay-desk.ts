import type { Grip } from '../core/metro-grip.ts'
import type { MetroRules, MetroSide } from '../core/metro.ts'
import { createReplayBar, VIEWS, type ReplayView } from '../ui/replay.ts'
import { limitsOf, tripLimits } from '../line/metro-limits.ts'
import type { TripPlan } from '../line/metro-drive.ts'
import type { CameraPose, ZoomScene } from '../world/zoom.ts'
import type { Tape, TripRecord } from './journal.ts'
import { worldOf } from './metro-events-world.ts'
import type { EventWatch } from './metro-events-run.ts'
import { createLimitWatch } from './metro-limits-run.ts'
import { createReplayRun, filmTrip, type ReplayRun } from './metro-replay.ts'

// 回看一趟：把录带放成录像，挂上时间轴，给出站台上的镜头。点开才载入。

export interface ReplayDeskOptions {
  readonly page: HTMLElement
  readonly record: TripRecord; readonly tape: Tape
  readonly plan: TripPlan; readonly rules: MetroRules; readonly lengthM: number; readonly sides: readonly (MetroSide | null)[]; readonly loop: boolean
  /** 当时路上的事和雨，照存下的设定重新排出来 */
  readonly happenings: EventWatch | undefined; readonly grip: Grip | undefined
  readonly nameOf: (station: string) => string
  readonly whereAt: (m: number) => ZoomScene
  /** 换了一处看，驾驶室和车外的镜头由驾驶页自己推 */
  readonly onView: (view: ReplayView) => void
  readonly onSeek: () => void
  readonly onClose: () => void
}
export interface ReplayDesk {
  readonly run: ReplayRun
  /** 站在站台上看到的。不在看站台，或车离站还远，为 null，用平常的镜头 */
  pose(): { readonly pose: CameraPose; readonly value: number } | null
  update(): void
  readonly node: HTMLElement
  close(): void
}

/** 车离停车点这么近，才从站台上看；再远站台上看不见车 */
const NEAR_M = 260
/** 人站在停车点后面这么远、离线路中线这么远，眼睛离轨面这么高。推定 */
const STAND = { behindM: 38, asideM: 3.7, eyeM: 2.62 } as const
/** 顶盖揭开到这个程度，画得出整列车，站台也看得见 */
export const PLATFORM_ZOOM = 0.172

/** 对不上当时的资料时为 null */
export function openReplay({ page, record, tape, plan, rules, lengthM, sides, loop, nameOf, happenings, grip, whereAt, onView, onSeek, onClose }: ReplayDeskOptions): ReplayDesk | null {
  const { setup, points, stops } = record, limits = tripLimits(limitsOf(setup.route), plan, loop)
  const film = filmTrip({ plan, rules, sides, tape, ...worldOf(happenings, grip, setup), watch: happenings ?? createLimitWatch({ mode: setup.isUsual ? 'limits' : setup.mode, plan, limits, lengthM, rules }) })
  if (!film) return null
  let view: ReplayView = 'outside'
  const look = (next: ReplayView): void => { view = next; page.classList.toggle('is-on-platform', next === 'platform'); onView(next) }
  const run = createReplayRun(film, { onPlay: () => run.play(!run.isPlaying), onView: () => look(VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length] ?? 'outside') })
  const samples = points.map(([m, speedKmh, limitKmh, handle, atS]) => ({ m, speedKmh, limitKmh, handle, atS }))
  const bar = createReplayBar({ samples, stops: stops.map(({ station, m, errorM }) => ({ m, station, name: nameOf(station), errorM })), lengthS: run.lengthS, isLimitInferred: limitsOf(setup.route).rows.some(([, , , source]) => source === undefined) }, {
    onPlay: () => run.play(!run.isPlaying), onRate: run.setRate, onView: look, onSeek(timeS) { run.seek(timeS); onSeek() }, onClose,
  })
  page.append(bar.node)
  page.classList.add('is-replay')
  return {
    run, node: bar.node,
    pose() {
      if (view !== 'platform') return null
      const { x } = run.motion(), i = plan.stopsM.reduce((best, m, own) => (Math.abs(m - x) < Math.abs((plan.stopsM[best] ?? Infinity) - x) ? own : best), 0), stopM = plan.stopsM[i] ?? 0
      return Math.abs(stopM - x) > NEAR_M ? null : { pose: platformPose(whereAt, stopM, sides[i] === 'left' ? -1 : 1, x), value: PLATFORM_ZOOM }
    },
    update() { bar.update({ timeS: run.timeS, x: run.motion().x, isPlaying: run.isPlaying, rate: run.rate, view }) },
    close() {
      page.classList.remove('is-replay', 'is-on-platform')
      bar.node.remove()
    },
  }
}

/** 站在黄线里面，目光跟着车头，车过去了就看着车身 */
export function platformPose(whereAt: (m: number) => ZoomScene, stopM: number, side: -1 | 1, trainM: number): CameraPose {
  const { train, heading } = whereAt(stopM - STAND.behindM), aimM = Math.max(stopM - NEAR_M, Math.min(stopM, trainM - 6)), { train: aim } = whereAt(aimM)
  const x = train.x + Math.cos(heading) * STAND.asideM * side, z = train.z + Math.sin(heading) * STAND.asideM * side, y = train.y + STAND.eyeM
  const eastM = aim.x - x, southM = aim.z - z, farM = Math.hypot(eastM, southM)
  return { x, y, z, yaw: Math.atan2(eastM, -southM), pitch: Math.atan2(aim.y + 1.9 - y, farM), roll: 0, fovDeg: 58, near: 0.08, far: 1200, focus: { x: aim.x, z: aim.z } }
}
