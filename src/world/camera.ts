import type { PerspectiveCamera } from 'three'
import type { Section, TrackFrame } from './frame.ts'

// 视点见 docs/02 第 11.1 节，均为推定。

const EYE_HEIGHT_M = 2.5
export const EYE_BEHIND_FRONT_M = 1.6
/** 资料没有写驾驶位在哪一侧，暂取左侧，也就是站台一侧 */
const EYE_LATERAL_M = -0.3
const FOV_DEG = 58
const NEAR_M = 0.05
const FAR_M = 900

const DEG = Math.PI / 180

/** 左侧视角：站到车头旁的站台边，回头看车门和站台。位置和朝向都是推定 */
const LEFT = { behindFrontM: 0.2, lateral: -2.6, heightM: 2.68, yaw: -160 * DEG, pitch: -4 * DEG } as const

export type View = 'front' | 'left'
/** 转头的角度，弧度。yaw 往右为正，pitch 往上为正 */
export interface HeadAngles { readonly yaw: number; readonly pitch: number; /** 车身在动。不给就稳稳当当 */ readonly sway?: Sway }
/** 车身带着人离开原位多少，向右、向上、向右倾为正 */
export interface Sway { readonly lateralM: number; readonly heightM: number; readonly rollRad: number }
export interface SwayMoment { readonly frontM: number; readonly speedMs: number; /** 每米转多少弧度 */ readonly curvature: number }
export interface Gaze extends HeadAngles { readonly view: View }
export const FRONT_GAZE: Gaze = { view: 'front', yaw: 0, pitch: 0 }

/** docs/01 第 6.1 节：左侧视角只在低于 5 km/h 时可用 */
export const canLookLeft = (speedMs: number): boolean => speedMs * 3.6 < 5

// ---- 车身 ----

const STILL: Sway = { lateralM: 0, heightM: 0, rollRad: 0 }
/** 左右、上下合起来最多 6 毫米，见 docs/02 第 11.4 节 */
const SWAY = { lateralM: 0.005, heightM: 0.0033, rollRad: 0.12 * DEG } as const
/**
 * 晃动由里程算出，不计时：暂停就停住，重开、倒回都一样。长波为主，相位固定。
 * amount 是设置里的 0 至 1
 */
export function swayOf({ frontM, speedMs, curvature }: SwayMoment, amount: number): Sway {
  const size = amount * Math.min(1, Math.abs(speedMs) / 32 * (1 + Math.min(0.5, Math.abs(curvature) * 150)))
  if (size === 0) return STILL
  const wave = (longM: number, shortM: number, at: number): number => 0.7 * Math.sin(frontM / longM + at) + 0.3 * Math.sin(frontM / shortM + 2 * at)
  return { lateralM: SWAY.lateralM * size * wave(4.7, 1.9, 1.3), heightM: SWAY.heightM * size * wave(3.1, 1.7, 4.1), rollRad: SWAY.rollRad * size * wave(5.9, 2.3, 2.6) }
}
/** 错车：对方车头到了，气流把车身轻轻推开，车尾过去时吸回来一下。只看位置，暂停就停住。amount 是设置里的 0 至 1 */
export function gustOf({ side, sinceM, lengthM, closingMs }: { readonly side: -1 | 1; readonly sinceM: number; readonly lengthM: number; readonly closingMs: number }, amount: number): Sway {
  const bump = (m: number): number => Math.exp(-m * m / 72), push = -side * (bump(sinceM - 4) - 0.7 * bump(sinceM - lengthM)) * amount * Math.min(1, closingMs / 40)
  return { lateralM: GUST.lateralM * push, heightM: 0, rollRad: GUST.rollRad * push }
}
const GUST = { lateralM: 0.012, rollRad: 0.3 * DEG } as const
/** 全网的轨道没有超高资料，过弯时车身往弯里倾一点，推定。三站的超高在线路包里，不用这一份 */
export const leanOf = (speedMs: number, curvature: number): number => 2.5 * DEG * Math.tanh(speedMs * speedMs * curvature / 9.81 * 8)

/** 坐在驾驶位看出去的镜头，线路坐标。与 placeCamera 的前视同一套数，缩放的最近端就是它 */
export function eyeOf(frame: Pick<TrackFrame, 'at'>, frontM: number, { yaw, pitch, sway = STILL }: HeadAngles = FRONT_GAZE): { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number; readonly pitch: number; readonly roll: number; readonly fovDeg: number } {
  const section = frame.at(frontM - EYE_BEHIND_FRONT_M), [x, y, z] = section.placeOnTrack(EYE_LATERAL_M + sway.lateralM, EYE_HEIGHT_M + sway.heightM)
  return { x, y, z, yaw: section.heading + yaw, pitch: section.slope + pitch, roll: section.cant + sway.rollRad, fovDeg: FOV_DEG }
}

/** 把镜头放到车头里程对应的视点，位置相对 origin */
export function placeCamera(camera: PerspectiveCamera, frame: TrackFrame, frontM: number, origin: Section, { view, yaw, pitch, sway = STILL }: Gaze = FRONT_GAZE): void {
  const isLeft = view === 'left', section = frame.at(frontM - (isLeft ? LEFT.behindFrontM : EYE_BEHIND_FRONT_M))
  const [x, y, z] = isLeft ? section.place(LEFT.lateral, LEFT.heightM) : section.placeOnTrack(EYE_LATERAL_M + sway.lateralM, EYE_HEIGHT_M + sway.heightM)
  camera.position.set(x - origin.x, y - origin.y, z - origin.z)
  // 先转航向，再抬头，最后侧倾；three 的转角逆时针为正，与航向和侧倾相反
  if (isLeft) camera.rotation.set(LEFT.pitch + pitch, -section.heading - LEFT.yaw - yaw, 0, 'YXZ')
  else camera.rotation.set(section.slope + pitch, -section.heading - yaw, -section.cant - sway.rollRad, 'YXZ')
  if (camera.fov !== FOV_DEG || camera.near !== NEAR_M || camera.far !== FAR_M) {
    camera.fov = FOV_DEG
    camera.near = NEAR_M
    camera.far = FAR_M
    camera.updateProjectionMatrix()
  }
}

// ---- 转头 ----
// 规则见 docs/01 第 6.1 节。只管角度，不碰页面；鼠标由 app 接进来，触屏留给 T17。

const LIMIT = { yaw: 60 * DEG, pitch: 25 * DEG } as const
/** 每个 CSS 像素转多少，推定 */
const PER_PIXEL = 0.2 * DEG
const HOLD_MS = 1500
const RETURN_MS = 700

export interface HeadTurn {
  /** 往右、往下拖了多少像素。时刻与 at 用同一时钟 */
  drag(rightPx: number, downPx: number, nowMs: number): void
  release(nowMs: number): void
  at(nowMs: number): HeadAngles
  /** 立即回正，重开时用 */
  reset(): void
}

export function createHeadTurn({ recenters }: { readonly recenters: boolean }): HeadTurn {
  const AHEAD: HeadAngles = { yaw: 0, pitch: 0 }
  const limit = (angle: number, most: number) => Math.max(-most, Math.min(most, angle))
  let angles = AHEAD
  /** 松手的时刻。还按着为 null */
  let releasedMs: number | null = null

  const at = (nowMs: number): HeadAngles => {
    if (!recenters || releasedMs === null) return angles
    const t = Math.max(0, Math.min(1, (nowMs - releasedMs - HOLD_MS) / RETURN_MS))
    if (t === 0) return angles
    const left = 1 - t * t * (3 - 2 * t)
    return left === 0 ? AHEAD : { yaw: angles.yaw * left, pitch: angles.pitch * left }
  }
  return {
    at,
    drag(rightPx, downPx, nowMs) {
      const { yaw, pitch } = at(nowMs) // 回正到一半又拖，从当时的角度接着转
      angles = { yaw: limit(yaw + rightPx * PER_PIXEL, LIMIT.yaw), pitch: limit(pitch - downPx * PER_PIXEL, LIMIT.pitch) }
      releasedMs = null
    },
    release(nowMs) { releasedMs ??= nowMs },
    reset() {
      angles = AHEAD
      releasedMs = null
    },
  }
}
