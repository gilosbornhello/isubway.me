import config from '../../data/shanghai/metro-cabs.json'
import { fleetOf, shapeOf, type Fleet, type TrainShape } from './metro-fleet.ts'

// 各线平时怎么开、驾驶室和车头是哪一类、还能换哪列车。资料在 metro-cabs.json，核对在 metro-cabs-check.ts。

export const CAB_CONFIG: unknown = config

/** 自动化等级。GoA2 司机值守，GoA3 全自动但车上有人值守，GoA4 无人值守 */
export type WayId = 'GoA2' | 'GoA3' | 'GoA4'
/** dial 双针表，screen 屏幕，lid 盖板操作台，open 不设司机室，view 观景车头 */
export type CabKind = 'dial' | 'screen' | 'lid' | 'open' | 'view'
export type FrontKind = 'upright' | 'slant' | 'blunt' | 'glass' | 'fast' | 'view'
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
  readonly signal: CabFact<string>
  readonly topKmh: CabFact<number>
  readonly cab: CabFact<CabKind>
  readonly front: CabFact<FrontKind>
}
interface Look { readonly name: string; readonly note?: string; readonly look: CabFact<string> }
interface RawTrain { readonly line: string; readonly of: string; readonly name: string; /** 几列连着开 */ readonly units: number; readonly model: CabFact<string>; readonly cars: CabFact<number>; readonly lengthM?: CabFact<number>; readonly doorsPerCar?: CabFact<number> }
interface RawConfig {
  readonly levels: Readonly<Record<CabLevel, string>>
  readonly sources: Readonly<Record<string, CabSource>>
  readonly ways: Readonly<Record<WayId, Way>>
  readonly cabs: Readonly<Record<CabKind, Look>>
  readonly fronts: Readonly<Record<FrontKind, Look>>
  readonly lines: Readonly<Record<string, LineCab>>
  readonly trains: Readonly<Record<string, RawTrain>>
}
// JSON 里的字符串推不出字面量类型。内容由 cabProblems 逐项核对，见 metro-cabs.test.ts
const raw = config as unknown as RawConfig

export function lineCabOf(line: string): LineCab {
  const own = raw.lines[line]
  if (!own) throw new Error(`${line} 没有驾驶方式`)
  return own
}
export const wayOf = (id: WayId): Way => raw.ways[id]
export const cabLookOf = (kind: CabKind): Look => raw.cabs[kind]
export const frontLookOf = (kind: FrontKind): Look => raw.fronts[kind]
export const levelName = (level: CabLevel): string => raw.levels[level]
export function cabSourceOf(id: string): CabSource {
  const source = raw.sources[id]
  if (!source) throw new Error(`没有来源 ${id}`)
  return source
}

// ---- 自动运行的游戏参数 ----

const { play } = config
export const AUTO_PLAY = {
  dwellS: play.dwellS.value, departS: play.departS.value, recoverS: play.recoverS.value,
  brakeMs2: play.brakeMs2.value, underMs: play.underKmh.value / 3.6, handlePerStep: play.handlePerStep.value,
} as const

// ---- 可选的列车 ----

export interface Train { readonly fleet: Fleet; /** 几列连着开。连着开的中间还有两个车头 */ readonly units: number; /** 不是代表列车时，它自己的资料 */ readonly facts: Pick<RawTrain, 'model' | 'cars' | 'lengthM' | 'doorsPerCar'> | null }

/** 这条交路能开的车，第一个是代表列车。多数线只有一种 */
export function trainsOf(route: string): Train[] {
  const own = fleetOf(route)
  const others = Object.entries(raw.trains).filter(([, { of }]) => of === own.id).map(([id, { name, units, model, cars, lengthM, doorsPerCar }]): Train => ({
    units, facts: { model, cars, ...(lengthM ? { lengthM } : {}), ...(doorsPerCar ? { doorsPerCar } : {}) },
    // 没有写的尺寸和动力照同一条线的代表列车
    fleet: { ...own, id, name, cars: cars.value, lengthM: lengthM?.value ?? own.lengthM, doorsPerCar: doorsPerCar?.value ?? own.doorsPerCar, remark: model.note ?? null },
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
export function shapeOfTrain({ fleet, units }: Pick<Train, 'fleet' | 'units'>, line: string): TrainShape & { readonly units: number; readonly front: FrontKind; readonly mark?: string } {
  // 每多连一列，中间就多让出两个前脸的地方
  const shape = shapeOf(fleet), carM = shape.carLengthM[fleet.type] ?? 0, endsM = fleet.lengthM - carM * fleet.cars
  return { ...shape, carLengthM: { [fleet.type]: (fleet.lengthM - endsM * units) / fleet.cars }, units, front: lineCabOf(line).front.value, ...(/^\d+$/.test(line) ? { mark: line } : {}) }
}
