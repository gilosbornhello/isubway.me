// 线路包和车辆包的格式，见 docs/02 第 13 节。

export const LEVELS = ['measured', 'public', 'inferred', 'unknown'] as const
export interface Provenance { level: (typeof LEVELS)[number]; source: string; note?: string }
/** level 为 unknown 时 value 必为 null，其余不得为 null。允许未知的项把 null 写进 T */
export interface Sourced<T> extends Provenance { value: T }
/** local 是当地文字，kana 是日文读音，外国的城才有 */
export interface Name { zh: string; en: string; local?: string; kana?: string }
export type Sources = Record<string, { title: string; url: string; caveat: string; accessed: string }>

export interface Station {
  id: string; name: Name
  centreM: Sourced<number>; stopM: Sourced<number>
  platformFromM: Sourced<number>; platformToM: Sourced<number>
  doorSide: Sourced<'left' | 'right'>; dwellS: Sourced<number>
  opened: Sourced<string | null>; platformType: Sourced<string | null>; platformDoors: Sourced<string | null>
  lines: Sourced<string[] | null>; depthM: Sourced<number | null>
}

/** 起止里程含两端各 transitionM 长的缓和段；radiusM 是中间圆弧的半径 */
export interface Curve extends Provenance {
  id: string; fromM: number; toM: number
  radiusM: number; transitionM: number
  hand: 'left' | 'right'; turnDeg: number
}
export interface Block { fromM: number; toM: number; clearCodeKmh: number }
export type ProfilePoint = [m: number, elevationM: number]

/**
 * 东、北（m），航向（弧度，从正北顺时针，连续展开），曲率（每千米弧度，右转为正），相对高程（m）。
 * 曲率用每千米，是因为按 1/m 保留 3 位小数会把半径 355 m 变成 333 m。
 */
export type Sample = [xM: number, yM: number, headingRad: number, curvaturePerKm: number, elevationM: number]

export interface Alignment extends Provenance {
  seed: string; attribution: string; sourceUrl: string
  origin: { lat: number; lon: number; note: string }
  fromM: number; stepM: number; sampleFields: string[]
  /** 与地图折线的最大横向偏差 */
  maxDeviationM: number
}

export interface Line {
  schema: 'itrain.line/1'; id: string; name: Name; direction: Name
  status: string; grade: 'gold' | 'silver' | 'catalogue'
  sources: Sources
  stations: Station[]
  alignment: Alignment; curves: Curve[]; samples: Sample[]
  profile: Sourced<ProfilePoint[]>
  speedCodesKmh: Sourced<number[]>; blocks: Sourced<Block[]>
  stationMarkersM: Sourced<number[]>; stopToleranceM: Sourced<number>
  timetable: Sourced<{ from: string; to: string; runS: number }[]>
  hash: string
}

/**
 * 种子里没有、由生成器按文档补充的常量。基本阻力（N）=
 * MassNPerT·M + AxleNPerAxle·n + SpeedNPerTKmh·M·V + (FirstCar + PerExtraCar·(N−1))·A·V²，M 为 t，V 为 km/h，A 为 m²。
 * 曲线阻力 = 车重 × curveResistanceFactorM / 半径（m）。电制动占比在 Zero 为 0，到 Full 为 1，中间线性。
 */
export const DERIVED_VEHICLE_NUMBERS = [
  'resistanceMassNPerT', 'resistanceAxleNPerAxle', 'resistanceSpeedNPerTKmh', 'dragFirstCarNPerM2Kmh2', 'dragPerExtraCarNPerM2Kmh2',
  'curveResistanceFactorM', 'electricBrakeZeroKmh', 'electricBrakeFullKmh',
] as const

/** 单个数值，全部必须已知且为正 */
export const VEHICLE_NUMBERS = [
  ...DERIVED_VEHICLE_NUMBERS,
  'lengthM', 'widthM', 'heightM', 'powerKW', 'operatingMaxKmh', 'massAw0T', 'passengersAw2', 'passengerKg', 'axles', 'rotaryFactor',
  'frontAreaM2', 'startAccelMs2', 'tractionEfficiency', 'fullServiceMs2', 'emergencyMs2', 'jerkMs3', 'tunnelDragFactor',
] as const

export interface Vehicle extends Record<(typeof VEHICLE_NUMBERS)[number], Sourced<number>> {
  schema: 'itrain.vehicle/1'; id: string; name: Name
  sources: Sources
  formation: Sourced<string[]>; carLengthM: Sourced<Record<string, number>>
  motors: Sourced<{ count: number; kwEach: number }>
  designMaxKmh: Sourced<number | null>
  hash: string
}

/** 车站卡上的各项，见 docs/01 第 7 节。次序就是卡片上的次序 */
export const STATION_FIELDS = [
  'opened', 'lines', 'transfers', 'platformType', 'doorSide', 'centreM', 'structure', 'floors', 'depthM', 'platformLengthM', 'platformDoors', 'feature', 'trivia',
] as const
export type StationField = (typeof STATION_FIELDS)[number]
/** checked 是核对日期。source 是同一份资料里 sources 的键 */
export interface StationFact extends Sourced<string | number | readonly string[] | null> { checked: string }
/** id 是「线路/英文名」，与全网站点编号相同。没写的项一律按未知显示，不必逐项写 null */
export interface StationEntry { id: string; name: Name; nameEn: StationFact; lead: StationFact; facts: Partial<Record<StationField, StationFact>> }
export interface StationPack { schema: 'itrain.stations/1'; version: string; note: string; sources: Sources; stations: StationEntry[] }
