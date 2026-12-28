// 驾驶状态 → 声音参数。规则见 docs/02 第 12 节。全是算式，不碰 Web Audio，三站和全网共用。

/** 声音要听的一刻。两种仿真各自换成这个样子再送来，不看画面 */
export type Notice = 'held' | 'released' | 'blocked' | 'ahead'
export interface SoundMoment {
  /** 仿真的钟，暂停时不走 */
  readonly timeS: number
  readonly speedMs: number
  /** 0..1，取自快照 */
  readonly tractionRatio: number; readonly brakeRatio: number; readonly electricShare: number
  /** 每米转多少弧度，左右弯正负不同 */
  readonly curvature: number
  /** 0..1：在洞里几分、在站里几分、在高架上几分 */
  readonly cover: number; readonly room: number; readonly viaduct: number
  /** 镜头离车多远：0 在驾驶室，1 看全城 */
  readonly away: number
  readonly door: 'closed' | 'opening' | 'open' | 'closing'
  /** 1 为全开 */
  readonly doorProgress: number
  readonly alarm: 'overspeed' | 'emergency' | null
  /** 路上的事，换成别的一件时响一短声。三站任务没有 */
  readonly notice?: Notice | null
  /** 正在错车：几分、两车合起来多快。三站任务没有 */
  readonly passing?: { readonly share: number; readonly closingMs: number } | null
  /** 到终点、越站、没在开车：什么都不响 */
  readonly isOver: boolean
}
export const SILENT_MOMENT: SoundMoment = {
  timeS: 0, speedMs: 0, tractionRatio: 0, brakeRatio: 0, electricShare: 0, curvature: 0, cover: 0, room: 0, viaduct: 0, away: 0, door: 'closed', doorProgress: 0, alarm: null, isOver: true,
}

/** 一列车听起来有什么不同。数和等级见 data/shanghai/metro-sound.json */
export interface TrainSound {
  /** 车速每 1 m/s 对应的电机电频率 */
  readonly motorHzPerMs: number
  /** 起步时逆变器固定的那个音 */
  readonly inverterHz: number
  readonly cars: number; readonly carLengthM: number
  /** 胶轮车没有钢轨 */
  readonly isTyred: boolean
  /** 磁浮车：没有轮子、齿轮和闸瓦，只有电磁声和风声，末了滑橇磨一小段 */
  readonly isGliding?: true
}
/** 三站任务那列车：传动比 6.5、极对数 2、轮径 0.84 m，均为推定 */
export const STEEL_TRAIN: TrainSound = { motorHzPerMs: 6.5 * 2 / (Math.PI * 0.84), inverterHz: 700, cars: 8, carLengthM: 23.2, isTyred: false }

/** 名字以 Level、Wet 结尾的是增益，以 Hz 结尾的是频率 */
export interface SoundTargets {
  readonly motorLevel: number; readonly motorHz: number; readonly motorCutHz: number
  readonly inverterLevel: number; readonly inverterHz: number
  readonly rollLevel: number; readonly rollHz: number; readonly beatHz: number
  readonly bridgeLevel: number
  readonly squealLevel: number; readonly squealHz: number
  readonly frictionLevel: number
  readonly airLevel: number; readonly airHz: number
  readonly slideLevel: number
  readonly alarmLevel: number; readonly alarmHz: number
  readonly tunnelWet: number; readonly stationWet: number
  /** 镜头远近：整列车的大小，和隔着车厢有多闷 */
  readonly trainLevel: number; readonly cabinHz: number
  /** 闸缸里还压着多少，缓解时放气。不直接发声 */
  readonly airPressure: number
}

const clamp = (value: number): number => Math.max(0, Math.min(1, value))
const ramp = (from: number, to: number, value: number): number => clamp((value - from) / (to - from))
const mix = (a: number, b: number, t: number): number => a + (b - a) * t

/** 逆变器换挡的车速和倍频 */
const GEARS = { fixedBelowKmh: 25, middleBelowKmh: 45, middle: 9, high: 3 } as const
const SQUEAL = { overCurvature: 1 / 450, fullCurvature: 1 / 200, overMs: 8 } as const
/** 滚动声按这个车速算满 */
const FULL_MS = 22
/** 快停下时摩擦声跟着车速收掉，停稳正好为 0 */
const RUB_FADE_MS = 1.5
/** 磁浮车的风声按这个车速算满，再快也不更响；滑橇从这个车速往下才磨 */
const GLIDE = { fullMs: 83, skidMs: 3 } as const
/** 超速音一声多长、一秒几声 */
const BEEP = { perS: 2.5, share: 0.5 } as const

function inverterHzOf(kmh: number, motorHz: number, { inverterHz }: TrainSound): number {
  if (kmh < GEARS.fixedBelowKmh) return inverterHz + kmh // 略微往上爬，听得出在加速
  return motorHz * (kmh < GEARS.middleBelowKmh ? GEARS.middle : GEARS.high)
}

export function soundOf(now: SoundMoment, train: TrainSound = STEEL_TRAIN): SoundTargets {
  const speed = Math.abs(now.speedMs), kmh = speed * 3.6, fast = speed / FULL_MS, live = now.isOver ? 0 : 1
  const electric = speed > 0 ? now.brakeRatio * now.electricShare : 0, pressure = now.brakeRatio * (1 - now.electricShare)
  const isBraking = electric > now.tractionRatio, force = Math.max(now.tractionRatio, electric)
  const motorHz = speed * train.motorHzPerMs, bend = Math.abs(now.curvature)
  const { cover, room, away } = now, dry = 1 - clamp(away / 0.4)
  /** 长车同时压着轨道的轮子多 */
  const weight = Math.sqrt(train.cars / 8)
  /** 错车时对面的风和轮轨声，越快越响，远看时一起变小 */
  const { isGliding } = train, rub = isGliding ? (speed < GLIDE.skidMs ? now.brakeRatio * 0.6 : 0) : pressure, rush = isGliding ? 1.7 * Math.min(1, speed / GLIDE.fullMs) ** 1.5 : fast ** 1.5
  const gust = now.passing ? now.passing.share * clamp(now.passing.closingMs / 40) : 0
  return {
    motorLevel: live * force * (isBraking ? 0.16 : 0.2), motorHz, motorCutHz: isBraking ? 420 : 2600,
    inverterLevel: isGliding ? 0 : live * force * (isBraking ? 0.02 : 0.1), inverterHz: inverterHzOf(kmh, motorHz, train) * (isBraking ? 0.5 : 1),
    // 没有洞壁和站台挡回来，露天要轻一些
    rollLevel: live * weight * mix(0.76, 1, Math.max(cover, room)) * (isGliding ? 0 : train.isTyred ? 0.5 : 0.9) * fast ** 1.2 + live * 0.3 * gust, rollHz: (train.isTyred ? 75 : 115) + (train.isTyred ? 6 : 10) * speed,
    beatHz: isGliding ? 0 : speed / train.carLengthM,
    bridgeLevel: isGliding ? 0 : live * weight * now.viaduct * (1 - cover) * 0.55 * fast,
    squealLevel: isGliding || train.isTyred || speed <= SQUEAL.overMs || bend <= SQUEAL.overCurvature ? 0 : live * 0.09 * mix(0.25, 1, ramp(SQUEAL.overCurvature, SQUEAL.fullCurvature, bend)) * ramp(SQUEAL.overMs - 2, 16, speed),
    squealHz: 2200 + 800 * clamp(fast),
    frictionLevel: live * 0.5 * rub * Math.min(1, speed / RUB_FADE_MS),
    // 站里留一点底噪，停着也不是真空；露天的风更轻、更亮
    airLevel: live * (mix(0.1, 0.3, cover * (1 - 0.6 * room)) * rush + 0.012 * room + 0.34 * gust), airHz: mix(850, 380, cover * (1 - room)) + 500 * gust,
    slideLevel: live * (now.door === 'opening' || (now.door === 'closing' && now.doorProgress < 1) ? 0.16 : 0),
    alarmLevel: live * (now.alarm === 'emergency' ? 0.16 : now.alarm === 'overspeed' && now.timeS * BEEP.perS % 1 < BEEP.share ? 0.13 : 0), alarmHz: now.alarm === 'emergency' ? 620 : 880,
    tunnelWet: 0.5 * cover * (1 - room) * dry, stationWet: room * mix(0.18, 0.6, cover) * dry,
    trainLevel: (1 - clamp(away)) ** 2 * 0.95 + 0.05, cabinHz: mix(3400, 9000, ramp(0, 0.15, away)),
    airPressure: isGliding ? 0 : pressure,
  }
}
