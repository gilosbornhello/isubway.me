// 从司机眼睛到全上海的一条连续镜头。value 0 在驾驶室，1 看全网，中间任何值都有画面，来回走同一条路。
// 只算数，不碰显卡和页面；角度都是弧度，朝向从正北顺时针，抬头为正，与 camera.ts 相同。

const DEG = Math.PI / 180

export const ZOOM = {
  /** 到这里顶盖揭开、台面沉下，镜头还没动 */
  opened: 0.05,
  /** 到这里已经完全在车外 */
  outside: 0.17,
  /** 剖开的槽，离线路中线这么远以内没有土 */
  slotM: 7,
} as const
const NEAR_DISTANCE_M = 14, FAR_DISTANCE_M = 92_000
/** 剖口高度：揭开前在管片和站厅顶以上，揭开后在车窗上沿，看得见站台和人 */
const LID = { shutM: 6.2, openM: 3.75 } as const
const FOV = { orbit: 40, flat: 11 } as const
const PITCH = { nearRad: 26 * DEG, middleRad: 36 * DEG, farRad: 62 * DEG, leastRad: 5 * DEG, mostRad: 88 * DEG } as const
/** 最远端的默认取景，朝正北 */
export const WHOLE_VIEW = { distanceM: FAR_DISTANCE_M, pitchRad: PITCH.farRad, fovDeg: FOV.orbit, flatFovDeg: FOV.flat } as const
/** 默认从侧后方看，看得到车身和车头前方 */
const SIDE_RAD = -32 * DEG
/**
 * 跟车的角度，都偏在侧后方，前方轨道留在画面里。露天放低，从站棚下面看得见车身；
 * 地下要越过剖口的边沿往下看，偏多了、低了都会被土挡住。fromHead 是对准车头到列车中部之间的哪里
 */
const CHASE = { distanceM: 50, fromHead: 0.1, open: { sideRad: -34 * DEG, pitchRad: 17 * DEG }, buried: { sideRad: -21 * DEG, pitchRad: 30 * DEG } } as const
/** 镜头追目标、转角回正、换目标的快慢，每秒 */
const RATE = { zoom: 5.5, turn: 3, focus: 2.6, flat: 4, surface: 1.6 } as const
const EPSILON = 2e-4

export interface Spot { readonly x: number; readonly y: number; readonly z: number }
export interface CameraPose extends Spot {
  readonly yaw: number; readonly pitch: number; readonly roll: number
  readonly fovDeg: number; readonly near: number; readonly far: number
  /** 画面正中对着的地方。在驾驶室里就是眼睛自己 */
  readonly focus: { readonly x: number; readonly z: number }
}
export interface ZoomScene {
  /** 坐在驾驶位看出去的镜头，回到最近端就是它 */
  readonly eye: Spot & { readonly yaw: number; readonly pitch: number; readonly roll: number; readonly fovDeg: number }
  /** 列车朝向 */
  readonly heading: number
  /** 车头，轨面高度 */
  readonly train: Spot
  /** 列车中部 */
  readonly middle: Spot
  readonly groundY: number
  /** 看全网时对准哪里，比平常退远多少倍（默认 1），见 city-frame.ts */
  readonly whole: { readonly x: number; readonly z: number; readonly scale?: number }
  /** 车在地下，两边是土 */
  readonly isBuried: boolean
  /** 两边紧挨着别人的雨棚，只有正后方看得见车 */
  readonly isHooded?: boolean
}
export interface Cut {
  /** 隧道和车站从轨面以上多高处切开 */
  readonly lidM: number
  /** 驾驶台还剩多少，1 完整、0 没有 */
  readonly cab: number
  /** 车外的整列车画出多少，从下往上长 */
  readonly train: number
}

export const smooth = (from: number, to: number, value: number): number => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
export const mix = (a: number, b: number, t: number): number => (t === 0 ? a : t === 1 ? b : a + (b - a) * t)
export const wrap = (rad: number): number => rad - 2 * Math.PI * Math.round(rad / (2 * Math.PI))
const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value))

/** 镜头离目标多远，每走一格拉远同样的倍数 */
export const distanceAt = (value: number): number =>
  NEAR_DISTANCE_M * Math.exp(Math.log(FAR_DISTANCE_M / NEAR_DISTANCE_M) * Math.max(0, value - ZOOM.opened) / (1 - ZOOM.opened))
/** 反过来：想离这么远，该缩放到哪里 */
export const zoomFor = (distanceM: number): number =>
  clamp(ZOOM.opened + (1 - ZOOM.opened) * Math.log(distanceM / NEAR_DISTANCE_M) / Math.log(FAR_DISTANCE_M / NEAR_DISTANCE_M), 0, 1)

/** 「回到车头」停在这里 */
export const CHASE_AT = zoomFor(CHASE.distanceM)

export const cutOf =(value: number): Cut => ({
  lidM: mix(LID.shutM, LID.openM, smooth(0, 0.035, value)),
  cab: 1 - smooth(0.004, 0.046, value),
  train: smooth(0.085, 0.15, value),
})

export interface ZoomRig {
  readonly value: number
  readonly target: number
  /** 往外为正 */
  nudge(by: number): void
  goTo(value: number): void
  /** 立刻到，不经过中间 */
  jump(value: number): void
  /** 最多先到这里，等资料载好。null 表示不限 */
  hold(most: number | null): void
  /** 往右、往上转多少，弧度 */
  orbit(right: number, up: number): void
  /** 看某个地点；null 表示跟车。镜头从现在的位置滑过去 */
  focus(spot: Spot | null, where: ZoomScene): void
  readonly isFollowing: boolean
  setFlat(isFlat: boolean): void
  readonly isFlat: boolean
  /** 角度、目标回到默认，缩放不变 */
  reset(): void
  advance(seconds: number, where: ZoomScene): void
  pose(where: ZoomScene): CameraPose
}

export function createZoomRig(): ZoomRig {
  let value = 0, target = 0, most = 1
  let isFlat = false, flat = 0
  /** 玩家拖出来的角度，加在默认角度上 */
  let turned = 0, raised = 0
  /** 现在的朝向比默认的多多少；默认值突然变了，差额记在这里慢慢消掉 */
  let yawLag = 0
  let lastBase: number | null = null
  /** 0 在地下、1 在露天，进出隧道时慢慢换 */
  let surface = 0
  /** 1 时跟到正后方，驶出雨棚慢慢转回来 */
  let hood = 0
  let spot: Spot | null = null
  let focusLag = { x: 0, y: 0, z: 0 }

  /** 近处跟着列车转，远处上北下南 */
  const northAt = (at: number) => (at > 0.66 ? 1 : 0)
  /** 用跟车角度的份量：只在看得清车的那一段 */
  const chaseAt = () => smooth(0.1, 0.185, value) * (1 - smooth(0.24, 0.44, value))
  const chaseOf = (key: 'sideRad' | 'pitchRad') => mix(CHASE.buried[key], CHASE.open[key], surface)
  const chaseSide = () => mix(chaseOf('sideRad'), 0, hood)
  const baseYaw = ({ heading }: ZoomScene) => (spot || northAt(value) ? 0 : heading) + (northAt(value) ? 0 : mix(SIDE_RAD * smooth(0.1, 0.32, value), chaseSide(), chaseAt()))
  /** 从对准列车慢慢换成对准全网 */
  const farAt = () => smooth(0.74, 0.97, value)
  const wanted = ({ train, middle, whole, groundY }: ZoomScene): Spot => {
    const t = mix(smooth(0.17, 0.32, value), CHASE.fromHead, chaseAt()), far = farAt()
    const near = spot ?? { x: mix(train.x, middle.x, t), y: mix(train.y, middle.y, t) + 2.2, z: mix(train.z, middle.z, t) }
    return { x: mix(near.x, whole.x, far), y: mix(near.y, groundY, far), z: mix(near.z, whole.z, far) }
  }
  const focusOf = (where: ZoomScene): Spot => {
    const { x, y, z } = wanted(where)
    return { x: x + focusLag.x, y: y + focusLag.y, z: z + focusLag.z }
  }
  const pitchOf = () => {
    const base = mix(mix(mix(PITCH.nearRad, PITCH.middleRad, smooth(0.15, 0.4, value)), PITCH.farRad, smooth(0.55, 1, value)), chaseOf('pitchRad'), chaseAt())
    return clamp(base + raised, PITCH.leastRad, PITCH.mostRad)
  }

  function orbitPose(where: ZoomScene): CameraPose {
    const fovDeg = mix(FOV.orbit, FOV.flat, flat), distanceM = distanceAt(value) * mix(1, where.whole.scale ?? 1, farAt()) * Math.tan(FOV.orbit * DEG / 2) / Math.tan(fovDeg * DEG / 2)
    const focus = focusOf(where), yaw = baseYaw(where) + yawLag + turned, pitch = pitchOf(), flatM = Math.cos(pitch) * distanceM
    const x = focus.x - Math.sin(yaw) * flatM, z = focus.z + Math.cos(yaw) * flatM, y = focus.y + Math.sin(pitch) * distanceM
    // 在槽里可以低，出了槽就要到地面以上
    const sideM = Math.abs((x - where.train.x) * Math.cos(where.heading) + (z - where.train.z) * Math.sin(where.heading))
    const leastY = where.isBuried ? mix(where.train.y + 3.4, where.groundY + 2, smooth(ZOOM.slotM * 0.35, ZOOM.slotM, sideM)) : Math.max(where.groundY + 1.8, where.train.y + 2.6)
    const liftedY = Math.max(y, leastY)
    return {
      x, y: liftedY, z, yaw, roll: 0, fovDeg, pitch: -Math.atan2(liftedY - focus.y, flatM),
      near: clamp(distanceM * 0.02, 0.12, 400), far: 6000 + distanceM * 7, focus: { x: focus.x, z: focus.z },
    }
  }

  return {
    get value() { return value },
    get target() { return target },
    get isFollowing() { return spot === null },
    get isFlat() { return isFlat },
    nudge(by) { target = clamp(target + by, 0, 1) },
    goTo(next) { target = clamp(next, 0, 1) },
    jump(next) { value = target = clamp(next, 0, 1) },
    hold(limit) { most = limit ?? 1 },
    orbit(right, up) {
      turned = wrap(turned + right)
      const before = pitchOf()
      raised += up
      raised += clamp(before + up, PITCH.leastRad, PITCH.mostRad) - (before + up) // 顶到头之后往回拖马上有反应
    },
    focus(next, where) {
      const from = focusOf(where), yaw = baseYaw(where) + yawLag
      spot = next
      const to = wanted(where)
      focusLag = { x: from.x - to.x, y: from.y - to.y, z: from.z - to.z }
      lastBase = baseYaw(where)
      yawLag = wrap(yaw - lastBase)
    },
    setFlat(next) { isFlat = next },
    reset() {
      yawLag = wrap(yawLag + turned)
      turned = raised = 0
    },
    advance(seconds, where) {
      const open = where.isBuried ? 0 : 1, under = where.isHooded ? 1 : 0
      hood = lastBase === null || Math.abs(under - hood) < 1e-3 ? under : hood + (under - hood) * (1 - Math.exp(-RATE.surface * seconds))
      // 第一次直接到位；之后默认角度跟着慢慢变，不算突变
      surface = lastBase === null || Math.abs(open - surface) < 1e-3 ? open : surface + (open - surface) * (1 - Math.exp(-RATE.surface * seconds))
      const goal = Math.min(target, most), wasNorth = northAt(value), before = baseYaw(where)
      value = Math.abs(goal - value) < EPSILON ? goal : value + (goal - value) * (1 - Math.exp(-RATE.zoom * seconds))
      const base = baseYaw(where)
      // 跨过「跟车转」和「上北下南」的分界时默认朝向会突变，记成差额；平常的转弯不算
      if (lastBase !== null && wasNorth !== northAt(value)) yawLag = wrap(yawLag + before - base)
      lastBase = base
      yawLag *= Math.exp(-RATE.turn * seconds)
      const left = Math.exp(-RATE.focus * seconds)
      focusLag = { x: focusLag.x * left, y: focusLag.y * left, z: focusLag.z * left }
      const flatGoal = isFlat ? 1 : 0
      flat = Math.abs(flatGoal - flat) < 1e-3 ? flatGoal : flat + (flatGoal - flat) * (1 - Math.exp(-RATE.flat * seconds))
    },
    pose(where) {
      const { eye } = where, up = smooth(ZOOM.opened * 0.9, 0.125, value), away = smooth(0.1, ZOOM.outside, value)
      if (up === 0) return { ...eye, near: 0.05, far: 900, focus: { x: eye.x, z: eye.z } }
      const out = orbitPose(where)
      return {
        x: mix(eye.x, out.x, away), y: mix(eye.y, Math.max(out.y, eye.y + 4), up), z: mix(eye.z, out.z, away),
        yaw: away === 1 ? out.yaw : eye.yaw + wrap(out.yaw - eye.yaw) * away, pitch: mix(eye.pitch, out.pitch, up), roll: mix(eye.roll, 0, up),
        fovDeg: mix(eye.fovDeg, out.fovDeg, away), near: mix(0.05, out.near, away), far: mix(900, out.far, up), focus: out.focus,
      }
    },
  }
}
