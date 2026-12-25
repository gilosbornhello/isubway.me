// 内核不能引用外层，所以只按结构描述需要的字段。src/line 的 toLineData、toVehicleData 的结果可以直接传入。

/** 整数，-1000..1000，正为牵引 */
export type Handle = number
export type LoadCase = 'AW0' | 'AW2'

export interface VehicleSpec {
  readonly lengthM: number
  readonly formation: readonly string[]
  readonly axles: number
  readonly frontAreaM2: number
  readonly massAw0T: number
  readonly passengersAw2: number
  readonly passengerKg: number
  readonly rotaryFactor: number
  readonly startAccelMs2: number
  readonly powerKW: number
  readonly tractionEfficiency: number
  readonly fullServiceMs2: number
  readonly emergencyMs2: number
  readonly jerkMs3: number
  readonly tunnelDragFactor: number
  readonly resistanceMassNPerT: number
  readonly resistanceAxleNPerAxle: number
  readonly resistanceSpeedNPerTKmh: number
  readonly dragFirstCarNPerM2Kmh2: number
  readonly dragPerExtraCarNPerM2Kmh2: number
  /** 曲线阻力与车重之比 = 此值 ÷ 半径（m） */
  readonly curveResistanceFactorM: number
  /** 电制动占比在 Zero 为 0，到 Full 为 1；数据校验保证 Zero < Full */
  readonly electricBrakeZeroKmh: number
  readonly electricBrakeFullKmh: number
}

export interface LineSpec {
  /** [里程 m, 相对高程 m]，里程递增 */
  readonly profile: readonly (readonly [m: number, elevationM: number])[]
  readonly curves: readonly CurveSpec[]
}
export interface CurveSpec { readonly fromM: number; readonly toM: number; readonly radiusM: number }

/** 每步交给动力学的指令。紧急锁定、超速、车门和回零的判断由信号与流程模块做完再传入 */
export interface DriveInput {
  readonly handle: Handle
  readonly emergency: boolean
  /** 信号自动制动：按全常用制动处理 */
  readonly serviceBrake: boolean
  /** 门已锁闭且不需要手柄回零。为 false 时只挡牵引，不挡制动 */
  readonly tractionAllowed: boolean
}

export interface Motion { readonly x: number; readonly v: number }

/** 可 JSON 往返。x 是车头里程；a 是刚走完这一步的加速度；forceKN 是轮周力，正为牵引 */
export interface TrainState extends Motion { readonly a: number; readonly forceKN: number }

// 车载信号，规则见 docs/02 第 6 节

/** km/h。0 表示没有速度码或停车 */
export type CodeKmh = 0 | 20 | 30 | 45 | 55 | 65 | 80
export interface BlockSpec { readonly fromM: number; readonly toM: number; readonly clearCodeKmh: number }
export type Intervention = 'none' | 'service' | 'emergency'

/** 可 JSON 往返。intervention 为 emergency 即紧急制动锁定，不论由信号还是司机触发 */
export interface AtcState {
  readonly intervention: Intervention
  /** 本次超速从哪一步开始，只在 service 期间有值 */
  readonly overspeedTick: number | null
  readonly needHandleNeutral: boolean
}

/** x、v、a 是这一步开始时的列车状态，其余是这一步的指令 */
export interface AtcInput extends Motion {
  readonly tick: number
  readonly a: number
  readonly handle: Handle
  readonly emergency: boolean
  readonly releaseEmergency: boolean
  /** 已进入慢速前行。进入和退出由流程模块判断 */
  readonly creepActive: boolean
  /** 前车所在分区的序号。第一版玩法里恒为 null */
  readonly occupiedBlock: number | null
}

export interface CodeChange { readonly atM: number; readonly codeKmh: CodeKmh }
export interface AtcSnapshot {
  readonly codeKmh: CodeKmh
  readonly next: CodeChange | null
  readonly overspeed: boolean
  readonly intervention: Intervention
  readonly needHandleNeutral: boolean
}

export type AtcEvent =
  | { readonly type: 'overspeed'; readonly tick: number; readonly x: number; readonly kmh: number; readonly codeKmh: CodeKmh }
  | { readonly type: 'intervention'; readonly tick: number; readonly level: 'service' | 'emergency'; readonly x: number }

// 车门、停站和流程，规则见 docs/02 第 3、7 节

export interface StationSpec { readonly id: string; readonly stopM: number; readonly doorSide: 'left' | 'right'; readonly dwellS: number }
/** 一趟车需要的全部线路数据 */
export interface RouteSpec extends LineSpec {
  readonly stations: readonly StationSpec[]
  readonly blocks: readonly BlockSpec[]
  readonly stationMarkersM: readonly number[]
  readonly stopToleranceM: number
  readonly timetable: readonly { readonly from: string; readonly to: string; readonly runS: number }[]
}

/** difficulty 只供界面和评分使用，不改变物理和信号 */
export interface SimOptions { readonly load: LoadCase; readonly difficulty: 'easy' | 'driver' | 'rules'; readonly fromStation: number }

export type OpenRequest = 'openLeft' | 'openRight' | 'requestOverride'
/** 每一步的输入，全部可记录 */
export interface Command {
  readonly handle: Handle
  readonly emergency: boolean
  /** 边沿，只在一步里为 true */
  readonly releaseEmergency: boolean
  readonly creep: boolean
  /** 边沿，只在一步里不为 none */
  readonly door: 'none' | 'close' | OpenRequest
  /** 只供声音使用，不影响状态 */
  readonly horn: boolean
}

export type Phase =
  | 'dwell' // 门开着停站，到门锁闭为止
  | 'readyToDepart' // 门已锁闭，未动
  | 'running' // 含站间停车
  | 'stopped' // 停在站台范围，门还没开完
  | 'finished' | 'failed'
/** ok 可开门，short 须补对标，over 须请求授权，missed 是越站 */
export type Alignment = 'none' | 'short' | 'ok' | 'over' | 'missed'
export type MarkerM = 350 | 150 | 25 | 8
/** notAvailable：已停准却请求授权，或门关上后又想打开 */
export type RefuseReason = 'moving' | 'notAligned' | 'wrongSide' | 'notAvailable'

/** ticks 是处于当前状态的步数，关好后恒为 0。closing 的前 100 步只响提示音，门还没动 */
export interface DoorState { readonly state: 'closed' | 'opening' | 'open' | 'closing'; readonly ticks: number }

/** tick 是发生在第几步，从 0 数起；station 是 stations 的下标 */
export type SimEvent =
  | AtcEvent
  | { readonly type: 'marker'; readonly tick: number; readonly station: number; readonly distance: MarkerM }
  /** 每次停在站台范围都发，补对标后会再发。realigned 表示本站用过慢速前行；decelAtStop 减速为正 */
  | { readonly type: 'arrived'; readonly tick: number; readonly station: number; readonly errorM: number; readonly decelAtStop: number; readonly realigned: boolean }
  | { readonly type: 'doorRefused'; readonly tick: number; readonly station: number; readonly request: OpenRequest; readonly reason: RefuseReason }
  /** 按下关门、提示音开始。early 表示没停够站，始发站除外 */
  | { readonly type: 'doorClosing'; readonly tick: number; readonly station: number; readonly early: boolean }
  /** 门已开完。override 表示停过头、经授权才开 */
  | { readonly type: 'doorOpened'; readonly tick: number; readonly station: number; readonly override: boolean }
  /** station 是离开的那一站 */
  | { readonly type: 'doorClosed' | 'departed'; readonly tick: number; readonly station: number }
  | { readonly type: 'missed'; readonly tick: number; readonly station: number; readonly errorM: number; readonly kmh: number }
  | { readonly type: 'finished'; readonly tick: number }
  | { readonly type: 'failed'; readonly tick: number; readonly reason: 'missed' | 'emergencyLimit' }

export interface SimProgress {
  /** 已走完的步数 */
  readonly tick: number
  readonly phase: Phase
  /** 停着的那一站；发车后是下一站 */
  readonly stationIndex: number
  readonly train: TrainState
  readonly handle: Handle
  readonly atc: AtcState
  readonly doors: DoorState
  readonly marker: MarkerM | null
  readonly creepActive: boolean
  readonly realigned: boolean
  readonly emergencyCount: number
  /** 最近一次发车、以及那之后到站的步号，与事件的 tick 相同 */
  readonly departedTick: number | null
  readonly arrivedTick: number | null
}
/** 可 JSON 往返。departure 是最近一次发车前一刻的状态，供重开本区间 */
export interface SimState extends SimProgress { readonly departure: SimProgress | null }

export interface Snapshot {
  readonly tick: number
  readonly train: {
    readonly x: number; readonly v: number; readonly a: number
    /** 玩家的手柄值，不是有效值 */
    readonly handle: Handle
    readonly forceKN: number
    /** 0..1，分别相对当前车速的最大牵引力和全常用制动力，紧急制动也记 1 */
    readonly tractionRatio: number; readonly brakeRatio: number
    readonly electricBrakeShare: number
  }
  readonly atc: AtcSnapshot
  /** progress 1 为全开。closeReady 表示现在关门不算提前 */
  readonly doors: { readonly state: DoorState['state']; readonly progress: number; readonly locked: boolean; readonly closeReady: boolean }
  readonly stop: {
    readonly stationIndex: number
    /** 到停车点还有多远，冲过为负 */
    readonly distanceM: number
    readonly marker: MarkerM | null
    readonly alignment: Alignment
    /** 车头减停车点。只在停于站台范围或越站时有值 */
    readonly errorM: number | null
  }
  readonly phase: Phase
  readonly clockS: number
  /** 运行中为现在减计划到站时刻，到站后停在到站那一刻；正为晚点。首次发车前为 null */
  readonly scheduleDeltaS: number | null
}

export interface Sim {
  /** 恰好推进 20 ms。结束或失败后不再推进，返回空表 */
  step(command: Command): readonly SimEvent[]
  snapshot(): Snapshot
  save(): SimState
  /** 当前状态的哈希，16 位小写十六进制，规则见 docs/02 第 9 节。不改变状态 */
  hash(): string
}
