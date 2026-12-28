import config from '../../data/shanghai/metro-cabs.json'
import type { AutoLevel, AutoPlan } from '../core/metro-auto.ts'
import type { MetroRules } from '../core/metro.ts'
import { cityHas, isShanghai, perCity } from './city-facts.ts'
import { isFormer } from './former-rules.ts'
import { fleetOf, shapeOf, type Fact, type Fleet, type TrainShape } from './metro-fleet.ts'

// 各线平时怎么开、驾驶室和车头是哪一类、还能换哪列车。资料在 metro-cabs.json，核对在 metro-cabs-check.ts。

export const CAB_CONFIG: unknown = config

/** 自动化等级。GoA1 司机自己开，GoA2 司机值守，GoA3 全自动但车上有人值守，GoA4 无人值守。上海没有 GoA1。unknown 没有查到等级，先按有司机开 */
export type WayId = 'GoA1' | 'GoA2' | 'GoA3' | 'GoA4' | 'unknown'
/** dial 双针表，screen 屏幕，lid 盖板操作台，open 不设司机室，view 观景车头 */
export type CabKind = 'dial' | 'screen' | 'lid' | 'open' | 'view'
export type FrontKind = 'upright' | 'slant' | 'blunt' | 'glass' | 'fast' | 'view'
/** leanM 是前窗上沿比这一类再往后收多少，负的是更直；hasDoor 是前窗中间有应急门 */
export interface FrontCut { readonly leanM?: number; readonly hasDoor?: boolean }
export type CabLevel = 'official' | 'secondary' | 'inferred' | 'unknown'
export interface CabFact<T> { readonly value: T; readonly level: CabLevel; readonly sources: readonly string[]; readonly note?: string }
export interface CabSource { readonly title: string; readonly publisher: string; readonly url: string; readonly date: string; readonly accessed: string; readonly scope: string }

export interface Way {
  readonly name: string
  readonly short: string
  readonly who: string
  readonly steps: CabFact<readonly string[]>
  /** 手动开不是这条线平时的样子时才有 */
  readonly manual?: CabFact<string>
}
export interface LineCab {
  readonly way: CabFact<WayId>
  /** 正在试用或打算换的等级 */
  readonly later?: CabFact<string>
  /** 平时系统开的线，查得到的，真线路上什么时候由人手动开 */
  readonly byHand?: CabFact<string>
  readonly signal: CabFact<string>
  /** 换信号以前的，只给那时的录像用 */
  readonly formerSignal?: CabFact<string>
  /** claims 是几份资料的不同说法，资料条里并列写出来 */
  readonly topKmh: CabFact<number> & { readonly claims?: readonly number[] }
  readonly cab: CabFact<CabKind>
  /** 同一类车头里，这条线自己的差别，见 FrontCut */
  readonly front: CabFact<FrontKind> & FrontCut
  /** 停站另有算法的线，写怎么算的；没有就写全市那一套 */
  readonly dwell?: CabFact<string>
  /** 长短车共用站台的线：短车停哪一段。站台和站台门照 route 这条交路的代表列车画，stations 是两种车都停的站 */
  readonly stand?: CabFact<string> & { readonly route: string; readonly stations: readonly string[] }
  /** 平时收着不用的受电弓在第几节，从 1 数，按车分开写 */
  readonly foldedBows?: CabFact<Readonly<Record<string, readonly number[]>>>
}
interface Look { readonly name: string; readonly note?: string; readonly look: CabFact<string> }
interface RawTrain { readonly line: string; readonly of: string; readonly name: string; /** 几列连着开 */ readonly units: number; readonly model: CabFact<string>; readonly cars: CabFact<number>; readonly lengthM?: CabFact<number>; readonly doorsPerCar?: CabFact<number> }
interface RawConfig {
  readonly levels: Readonly<Record<CabLevel, string>>
  readonly sources: Readonly<Record<string, CabSource>>
  readonly ways: Readonly<Record<WayId, Way>>
  /** 平时系统开的线换人开时说什么。没有写的城，照 ways 里的 */
  readonly practice?: CabFact<string>
  readonly cabs: Readonly<Record<CabKind, Look>>
  readonly fronts: Readonly<Record<FrontKind, Look>>
  readonly lines: Readonly<Record<string, LineCab>>
  readonly trains: Readonly<Record<string, RawTrain>>
  /** 交路的一句说明，只有推定的、写了出处年份的才有。放在这里不放进线网，免得改一句话就让旧录像作废 */
  readonly routes?: Readonly<Record<string, CabFact<string>>>
}
// JSON 里的字符串推不出字面量类型。内容由 cabProblems 逐项核对，见 metro-cabs.test.ts
const cabs = perCity('metro-cabs', config, (raw) => raw as RawConfig)

export function lineCabOf(line: string): LineCab {
  const own = cabs().lines[line]
  if (!own) throw new Error(`${line} 没有驾驶方式`)
  return isFormer() && own.formerSignal ? { ...own, signal: own.formerSignal } : own
}
/** 这条交路的线换过信号没有。还没开放的城可能没有这份资料 */
export const hasNewSignal = (route: string): boolean => cityHas('metro-cabs') && cabs().lines[route.split('-')[0] ?? '']?.formerSignal !== undefined
/** 系统开车时照哪一档。司机自己开的线请系统代开时，和没有查到等级的线，都和有司机值守的一样按键 */
export function autoLevelOf(line: string): AutoLevel {
  const { value } = lineCabOf(line).way
  return value === 'GoA1' || value === 'unknown' ? 'GoA2' : value
}
export function wayOf(id: WayId): Way {
  const { ways, practice } = cabs(), way = ways[id]
  return practice && (id === 'GoA3' || id === 'GoA4') ? { ...way, manual: practice } : way
}
/** 叫法后面跟等级。没有查到等级的，叫法里已经说明白了 */
export const wayTitle = (id: WayId): string => (id === 'unknown' ? wayOf(id).name : `${wayOf(id).name} ${id}`)
export const routeNoteOf = (route: string): CabFact<string> | undefined => cabs().routes?.[route]
export const cabLookOf = (kind: CabKind): Look => cabs().cabs[kind]
export const frontLookOf = (kind: FrontKind): Look => cabs().fronts[kind]
export const levelName = (level: CabLevel): string => cabs().levels[level]
export function cabSourceOf(id: string): CabSource {
  const source = cabs().sources[id]
  if (!source) throw new Error(`没有来源 ${id}`)
  return source
}

// ---- 自动运行的游戏参数，各城共用 ----

const { play } = config
export const AUTO_PLAY = {
  dwellS: play.dwellS.value, departS: play.departS.value, recoverS: play.recoverS.value,
  brakeMs2: play.brakeMs2.value, underMs: play.underKmh.value / 3.6, handlePerStep: play.handlePerStep.value,
} as const
/** 只有上海另给：为限速降过速以后，离站还远就先松开，不一路轻刹进站，不然会晚到二十来秒。0.8 是推定，游戏约定。磁浮全程只有一段，照旧 */
export const keepsHere = ({ glide }: Pick<MetroRules, 'glide'> = {}): Pick<AutoPlan, 'keepStopping'> => (isShanghai() && !glide ? { keepStopping: 0.8 } : {})

// ---- 可选的列车 ----

export interface Train { readonly fleet: Fleet; /** 几列连着开。连着开的中间还有两个车头 */ readonly units: number; /** 不是代表列车时，它自己的资料 */ readonly facts: Pick<RawTrain, 'model' | 'cars' | 'lengthM' | 'doorsPerCar'> | null }

/** 列车资料只分公开和推定，公开的一手二手都算公开 */
const fleetFact = <T>({ value, level, sources, note }: CabFact<T>): Fact<T> => ({ value, level: level === 'official' || level === 'secondary' ? 'public' : 'inferred', source: sources[0] ?? '', ...(note === undefined ? {} : { note }) })
/** 这条交路能开的车，第一个是代表列车。多数线只有一种 */
export function trainsOf(route: string): Train[] {
  const own = fleetOf(route)
  const others = Object.entries(cabs().trains).filter(([, { of }]) => of === own.id).map(([id, { name, units, model, cars, lengthM, doorsPerCar }]): Train => ({
    units, facts: { model, cars, ...(lengthM ? { lengthM } : {}), ...(doorsPerCar ? { doorsPerCar } : {}) },
    // 没有写的尺寸和动力照同一条线的代表列车
    fleet: { ...own, id, name, cars: cars.value, lengthM: lengthM?.value ?? own.lengthM, doorsPerCar: doorsPerCar?.value ?? own.doorsPerCar, remark: model.note ?? null,
      // 数字换了，等级和来源也要跟着换，不然公开的节数会照代表列车写成推定
      facts: { ...own.facts, cars: fleetFact(cars), ...(lengthM ? { lengthM: fleetFact(lengthM) } : {}), ...(doorsPerCar ? { doorsPerCar: fleetFact(doorsPerCar) } : {}) } },
  }))
  return [{ fleet: own, units: 1, facts: null }, ...others]
}
/** 没有这列车时退回代表列车 */
export function trainOf(route: string, id: string | null): Train {
  const all = trainsOf(route), found = all.find(({ fleet }) => fleet.id === id) ?? all[0]
  if (!found) throw new Error(`${route} 没有配车`)
  return found
}

/** 画这列车要用的：大小、连着开几列、车头哪一类、车头上写几号线 */
export function shapeOfTrain({ fleet, units }: Pick<Train, 'fleet' | 'units'>, line: string): TrainShape & { readonly units: number; readonly front: FrontKind; readonly cut: FrontCut; readonly folded?: readonly number[]; readonly mark?: string } {
  // 每多连一列，中间就多让出两个前脸的地方
  const shape = shapeOf(fleet), carM = shape.carLengthM[fleet.type] ?? 0, endsM = fleet.lengthM - carM * fleet.cars, { front, foldedBows } = lineCabOf(line), folded = foldedBows?.value[fleet.id]
  return { ...shape, carLengthM: { [fleet.type]: (fleet.lengthM - endsM * units) / fleet.cars }, units, front: front.value, cut: front, ...(folded && { folded }), ...(/^\d+$/.test(line) ? { mark: line } : {}) }
}
/** 不止一种长度的车都停的站台，照最长的那种画，不跟着玩家选的车变。只有一种车停的是 null */
export function longestAt(line: string, station: string): ReturnType<typeof shapeOfTrain> | null {
  const stand = cityHas('metro-cabs') ? cabs().lines[line]?.stand : undefined
  return stand?.stations.includes(station) ? shapeOfTrain(trainOf(stand.route, null), line) : null
}
