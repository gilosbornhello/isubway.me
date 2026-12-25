// 执行 docs/02 第 13.1、13.3 和 6.3 节。先查结构和来源，都对了再查语义；哈希由 load.ts 最后查。
import { LEVELS, VEHICLE_NUMBERS, type Line, type Vehicle } from './schema.ts'

export const RULES = [
  'shape', 'provenance', 'mileage', 'blocks', 'speed-code', 'stop-point', 'platform-curve', 'door-side',
  'radius', 'gradient', 'heading-jump', 'false-gold', 'code-drop', 'hash',
] as const
export interface Problem { rule: (typeof RULES)[number]; path: string; message: string }

const STOP_OVERHANG_M = 2
const MIN_RADIUS_M = 150
const MAX_GRADE_PERMILLE = 40
const MAX_HEADING_STEP_RAD = Math.PI / 180
const REACTION_S = 4
const ASSURED_BRAKE_MS2 = 0.715
// 常用曲线限速式 V = 3.91√R，推定，见 docs/03 第 2 节
const CURVE_SPEED_FACTOR = 3.91

type Fields = Record<string, unknown>
type Check = (value: unknown) => boolean
type Checks = Record<string, Check>
type Report = (rule: Problem['rule'], path: string, message: string) => void

const isObject = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNumber: Check = (v) => typeof v === 'number' && Number.isFinite(v)
const isPositive: Check = (v) => isNumber(v) && Number(v) > 0
const isText: Check = (v) => typeof v === 'string' && v !== ''
// Array.from 会把空洞变成 undefined，every 本身会跳过空洞
const listOf = (check: Check, min = 1): Check => (v) => Array.isArray(v) && v.length >= min && Array.from(v).every(check)
const tuple = (size: number): Check => (v) => listOf(isNumber)(v) && Array.isArray(v) && v.length === size
const record = (checks: Checks): Check => (v) => isObject(v) && Object.entries(checks).every(([key, check]) => check(v[key]))
const oneOf = (...options: unknown[]): Check => (v) => options.includes(v)
const isName = record({ zh: isText, en: isText })

const HEADER = { id: isText, name: isName, sources: isObject, hash: isText }
const LINE_HEADER = {
  ...HEADER, schema: oneOf('itrain.line/1'), status: isText, grade: oneOf('gold', 'silver', 'catalogue'), direction: isName,
  stations: listOf(isObject, 2), curves: listOf(isObject, 0), samples: listOf(tuple(5), 2),
}
const LINE_VALUES = {
  profile: listOf(tuple(2), 2), speedCodesKmh: listOf(isNumber), stationMarkersM: listOf(isPositive), stopToleranceM: isPositive,
  blocks: listOf(record({ fromM: isNumber, toM: isNumber, clearCodeKmh: isNumber })),
  timetable: listOf(record({ from: isText, to: isText, runS: isPositive })),
}
const STATION_VALUES = { centreM: isNumber, stopM: isNumber, platformFromM: isNumber, platformToM: isNumber, dwellS: isPositive }
const STATION_OPTIONAL = { opened: isText, platformType: isText, lines: listOf(isText), platformDoors: isText, depthM: isNumber }
const CURVE_FIELDS = { id: isText, fromM: isNumber, toM: isNumber, radiusM: isPositive, transitionM: isPositive, hand: oneOf('left', 'right'), turnDeg: isNumber }
const ALIGNMENT_FIELDS = { seed: isText, attribution: isText, sourceUrl: isText, fromM: isNumber, stepM: isPositive, sampleFields: listOf(isText), maxDeviationM: isNumber }
const VEHICLE_VALUES = {
  ...Object.fromEntries(VEHICLE_NUMBERS.map((key) => [key, isPositive])),
  formation: listOf(isText), carLengthM: isObject, motors: record({ count: isPositive, kwEach: isPositive }),
}

/** 逐项核对结构和来源，问题都记在 problems 里 */
class Inspector {
  readonly problems: Problem[] = []
  readonly data: Fields
  private readonly sources: Fields

  constructor(raw: unknown, header: Checks) {
    this.data = isObject(raw) ? raw : {}
    this.sources = isObject(this.data['sources']) ? this.data['sources'] : {}
    this.fields(raw, '', header)
  }

  report: Report = (rule, path, message) => { this.problems.push({ rule, path, message }) }

  fields(node: unknown, path: string, checks: Checks): Fields {
    const fields = isObject(node) ? node : {}
    for (const [key, check] of Object.entries(checks)) {
      if (!check(fields[key])) this.report('shape', path + key, '缺少或格式不对')
    }
    return fields
  }

  provenance(node: Fields, path: string): boolean {
    const isLevelOk = oneOf(...LEVELS)(node['level'])
    const isSourceOk = typeof node['source'] === 'string' && Object.hasOwn(this.sources, node['source'])
    if (!isLevelOk) this.report('provenance', path, '缺少等级或等级不认识')
    if (!isSourceOk) this.report('provenance', path, '缺少来源，或来源不在 sources 中')
    return isLevelOk && isSourceOk
  }

  /** optional 为 true 时允许 unknown */
  values(node: Fields, path: string, checks: Checks, optional = false): void {
    for (const [key, check] of Object.entries(checks)) {
      const item = node[key]
      if (!isObject(item)) this.report('shape', path + key, '缺少或格式不对')
      else if (this.provenance(item, path + key)) {
        // 漏写 value 不算 null：未知也要明说
        const isNull = item['value'] === null
        if ((item['level'] === 'unknown') !== isNull) this.report('provenance', path + key, 'unknown 必须配 null，其余等级必须有值')
        else if (isNull ? !optional : !check(item['value'])) this.report('shape', path + key, isNull ? '这一项不能未知' : '值的格式不对')
      }
    }
  }
}

export function validateVehicle(raw: unknown): Problem[] {
  const inspector = new Inspector(raw, { ...HEADER, schema: oneOf('itrain.vehicle/1') })
  inspector.values(inspector.data, '', VEHICLE_VALUES)
  inspector.values(inspector.data, '', { designMaxKmh: isPositive }, true)
  if (inspector.problems.length === 0) checkElectricBrake(raw as Vehicle, inspector.report) // 上面已逐项核对过结构
  return inspector.problems
}

/** 两个车速相等会让线性段除以零；高过运营速度则电制动永远到不了满额 */
function checkElectricBrake({ electricBrakeZeroKmh: zero, electricBrakeFullKmh: full, operatingMaxKmh: max }: Vehicle, report: Report): void {
  if (zero.value < full.value && full.value < max.value) return
  report('shape', 'electricBrakeFullKmh', `电制动阈值不合理：须 ${zero.value} < ${full.value} < ${max.value} km/h`)
}

export function validateLine(raw: unknown): Problem[] {
  const inspector = new Inspector(raw, LINE_HEADER)
  const { data, problems } = inspector
  inspector.values(data, '', LINE_VALUES)
  inspector.provenance(inspector.fields(data['alignment'], 'alignment.', ALIGNMENT_FIELDS), 'alignment')
  const each = (key: string, visit: (item: Fields, path: string) => void) => {
    const list: unknown = data[key]
    if (Array.isArray(list)) list.forEach((item: unknown, i) => { if (isObject(item)) visit(item, `${key}.${i}`) })
  }
  each('curves', (curve, path) => inspector.provenance(inspector.fields(curve, `${path}.`, CURVE_FIELDS), path))
  each('stations', (station, path) => {
    inspector.fields(station, `${path}.`, { id: isText, name: isName })
    inspector.values(station, `${path}.`, STATION_VALUES)
    inspector.values(station, `${path}.`, STATION_OPTIONAL, true)
    const side = station['doorSide']
    if (isObject(side) && side['level'] === 'unknown') inspector.report('door-side', `${path}.doorSide`, '开门侧未知，不能上线')
    else inspector.values(station, `${path}.`, { doorSide: oneOf('left', 'right') })
  })
  if (problems.length === 0) checkMeaning(raw as Line, inspector.report) // 上面已逐项核对过结构
  return problems
}

function checkMeaning(line: Line, report: Report): void {
  const { fromM: startM, stepM } = line.alignment
  const endM = startM + (line.samples.length - 1) * stepM
  checkMileage(line, startM, endM, report)
  checkBlocks(line, startM, endM, report)
  for (const { id, platformFromM: { value: from }, platformToM: { value: to }, stopM: { value: stop } } of line.stations) {
    if (stop > to + STOP_OVERHANG_M || stop <= from) report('stop-point', id, `停车点 ${stop} 不在站台范围 ${from} 至 ${to}（前端可多出 ${STOP_OVERHANG_M} m）`)
    const isCurved = line.samples.some((sample, i) => sample[3] !== 0 && startM + i * stepM >= from && startM + i * stepM <= to)
    if (isCurved || line.curves.some((c) => c.fromM < to && c.toM > from)) report('platform-curve', id, '站台范围内有弯')
  }
  for (const { id, radiusM } of line.curves) {
    if (radiusM < MIN_RADIUS_M) report('radius', id, `半径 ${radiusM} m，小于 ${MIN_RADIUS_M} m`)
  }
  for (const [a, b] of pairs(line.profile.value)) {
    const permille = (b[1] - a[1]) / (b[0] - a[0]) * 1000
    if (b[0] > a[0] && Math.abs(permille) > MAX_GRADE_PERMILLE) report('gradient', `里程 ${a[0]}`, `坡度 ${permille.toFixed(1)}‰`)
  }
  pairs(line.samples).forEach(([a, b], i) => {
    if (Math.abs(b[2] - a[2]) > MAX_HEADING_STEP_RAD) report('heading-jump', `samples.${i + 1}`, '与前一点航向相差超过 1°')
  })
  const weak = (['profile', 'speedCodesKmh', 'blocks'] as const).filter((key) => !['measured', 'public'].includes(line[key].level))
  if (line.grade === 'gold' && weak.length > 0) report('false-gold', 'grade', `${weak.join('、')} 还是推定，不能标金线`)
  for (const drop of codeDrops(line)) {
    if (drop.needM > drop.haveM) report('code-drop', `里程 ${drop.atM}`, `${drop.fromKmh}→${drop.toKmh} 需 ${drop.needM.toFixed(1)} m，到${drop.limit}只有 ${drop.haveM.toFixed(1)} m`)
  }
}

function checkMileage(line: Line, startM: number, endM: number, report: Report): void {
  const profile = line.profile.value.map(([m]) => m)
  const rising = {
    'stations.centreM': line.stations.map((s) => s.centreM.value),
    'stations.stopM': line.stations.map((s) => s.stopM.value),
    'stations.platform': line.stations.flatMap((s) => [s.platformFromM.value, s.platformToM.value]),
    curves: line.curves.flatMap((c) => [c.fromM, c.toM]),
    profile,
  }
  for (const [path, values] of Object.entries(rising)) {
    if (pairs(values).some(([a, b]) => b <= a)) report('mileage', path, '里程没有递增')
  }
  if ((profile[0] ?? Infinity) > startM || (profile.at(-1) ?? -Infinity) < endM) report('mileage', 'profile', '没有盖满全线')
}

function checkBlocks(line: Line, startM: number, endM: number, report: Report): void {
  const blocks = line.blocks.value
  if (blocks.some((b, i) => b.toM <= b.fromM || b.fromM !== (blocks[i - 1]?.toM ?? b.fromM))) report('blocks', 'blocks', '分区倒置、重叠或有缝')
  if (blocks[0]?.fromM !== startM || blocks.at(-1)?.toM !== endM) report('blocks', 'blocks', '分区没有盖满全线')
  for (const { fromM, clearCodeKmh } of blocks) {
    if (!line.speedCodesKmh.value.includes(clearCodeKmh)) report('speed-code', `里程 ${fromM}`, `${clearCodeKmh} 不在档位表`)
  }
}

export interface CodeDrop { atM: number; fromKmh: number; toKmh: number; needM: number; haveM: number; limit: string }

/** 每处降码：4 秒无动作，再按 0.715 m/s² 减速，要在限制点前降到新码。限制点取限速弯起点和本分区终点中较近的 */
export function codeDrops(line: Line): CodeDrop[] {
  return pairs(line.blocks.value).filter(([a, b]) => b.clearCodeKmh < a.clearCodeKmh).map(([a, b]) => {
    const fromKmh = a.clearCodeKmh, toKmh = b.clearCodeKmh, atM = b.fromM
    const high = fromKmh / 3.6, low = toKmh / 3.6
    const needM = high * REACTION_S + (high * high - low * low) / 2 / ASSURED_BRAKE_MS2
    // 分界之前就已开始的限速弯也算，这时距离为负，必然不通过
    const curve = line.curves.find((c) => c.toM > atM && c.fromM < b.toM && CURVE_SPEED_FACTOR * Math.sqrt(c.radiusM) < fromKmh)
    return { atM, fromKmh, toKmh, needM, haveM: (curve?.fromM ?? b.toM) - atM, limit: curve ? `弯道 ${curve.id} 起点` : '分区终点' }
  })
}

function pairs<T>(list: readonly T[]): [T, T][] {
  return list.slice(1).map((item, i) => [list[i] as T, item]) // i 必在范围内
}
