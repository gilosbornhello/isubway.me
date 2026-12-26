import { MAX_POINTS, replayMismatches, type Command, type Replay, type ScoreCard, type SimOptions, type SimState } from '../core/index.ts'
import { PREFIX, cityKey, isKeyOf } from './store-key.ts'
import { ACTIONS, DEFAULT_BINDINGS, rebind, type Bindings } from '../input/actions.ts'

// 本机存储的唯一出入口，规则见 docs/02 第 13.4 节。
// 读写都只经过登记过的字段，多出来的（包括任何玩家信息）存不进去。

const RUNS_KEY = `${PREFIX}runs`
const MAX_RUNS = 20
const curvesKey = (): string => cityKey('curves')
/** 每条约 40 KB */
const MAX_CURVES = 8

/** 从第几站到第几站，都是线路包 stations 的下标 */
export interface Section { readonly from: number; readonly to: number }

export interface RunRecord {
  readonly lineId: string; readonly lineHash: string
  readonly vehicleId: string; readonly vehicleHash: string
  readonly section: Section
  readonly load: SimOptions['load']
  readonly difficulty: SimOptions['difficulty']
  readonly card: Pick<ScoreCard, 'items' | 'total' | 'medal' | 'isFinished'>
}

export interface BestRun {
  readonly total: number
  /** 从发车存档开始的，重放时要把它交给 createSim；从头开的为 null */
  readonly start: SimState | null
  readonly replay: Replay
}

export interface Settings {
  readonly difficulty: SimOptions['difficulty']
  /** 音量和镜头晃动都是 0 至 100 */
  readonly volume: { readonly master: number; readonly vehicle: number; readonly ambience: number; readonly alerts: number }
  readonly mute: boolean
  /** 合成语音报站。默认关，字幕一直有 */
  readonly speech: boolean
  readonly quality: 'auto' | 'low' | 'medium' | 'high'
  readonly bindings: Bindings
  readonly cameraShake: number
  readonly cameraRecenter: boolean
  readonly showTopBar: boolean
  readonly showNextCode: boolean
  readonly largeText: boolean
  readonly reduceFlashing: boolean
  /** null 为不限 */
  readonly maxTrips: number | null
}

export const DEFAULT_SETTINGS: Settings = {
  difficulty: 'driver', volume: { master: 80, vehicle: 80, ambience: 80, alerts: 80 }, mute: false, speech: false, quality: 'auto', bindings: DEFAULT_BINDINGS,
  cameraShake: 50, cameraRecenter: true, showTopBar: true, showNextCode: true, largeText: false, reduceFlashing: false, maxTrips: null,
}

/** 挑错记录，见 docs/01 第 6.4 节。界面由 T16 做 */
export interface ReportRecord {
  readonly lineId: string; readonly lineHash: string
  /** 哪座城。旧记录没有，读的时候算上海，不改写 */
  readonly city?: string
  readonly category: 'speedLimit' | 'grade' | 'curve' | 'signal' | 'station' | 'vehicle' | 'sound' | 'other'
  readonly note: string
  readonly clockS: number; readonly x: number; readonly speedMs: number
  readonly evidence: readonly { readonly field: string; readonly level: 'measured' | 'public' | 'inferred' | 'unknown'; readonly value?: string }[]
  /** data: 图片地址 */
  readonly screenshot: string | null
  /** 什么时候记的，世界时，只到分钟。旧记录没有 */
  readonly madeAt?: string
  /** 给人看的位置。lineId 只够查资料，全网还要知道哪条交路、哪两站之间 */
  readonly place?: ReportPlace
}
export interface ReportPlace { readonly line: string; readonly route: string | null; readonly station: string; /** 离这一站还有多远，过了为负 */ readonly aheadM: number }

/** 某一趟最近一次开出来的速度曲线，结算图上的虚线。trip 是哪条线从哪到哪，hash 是当时的资料 */
export interface CurveRecord {
  readonly trip: string; readonly hash: string
  readonly points: readonly (readonly [m: number, speedKmh: number, limitKmh: number | null, handle: number, atS: number])[]
}

/** 已看过的首次提示，见 docs/01 第 6.3 节 */
export type HintId = 'closeDoors' | 'start' | 'brake'

export type StoreArea = 'settings' | 'runs' | 'best' | 'reports' | 'hints' | 'curves'
/** damaged：读到坏数据，已改用默认值。full、unavailable：没有保存，或存储用不了 */
export interface StoreProblem { readonly area: StoreArea; readonly reason: 'damaged' | 'full' | 'unavailable' }

export type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

export interface Room { readonly keepsOld?: boolean }

/** 保存成功返回 true。失败不抛错，原因看 problems；数据本身不合格是程序错误，抛 RangeError */
export interface Store {
  loadSettings(): Settings
  saveSettings(settings: Settings): boolean
  /** 由旧到新 */
  loadRuns(): RunRecord[]
  /** keepsOld：写满时不删旧成绩，直接返回 false，由界面先说明 */
  addRun(run: RunRecord, room?: Room): boolean
  loadBest(lineId: string, section: Section): BestRun | null
  /** 分数更高，或旧的因资料更新不再可比，才替换。kept 是保留了旧的 */
  offerBest(section: Section, best: BestRun, room?: Room): 'saved' | 'kept' | 'notSaved'
  loadReports(): ReportRecord[]
  saveReports(reports: readonly ReportRecord[], room?: Room): boolean
  loadCurve(trip: string): CurveRecord | null
  /** 每趟只留最近一次。写满时只会丢别的曲线，不动成绩 */
  saveCurve(curve: CurveRecord): boolean
  loadHints(): HintId[]
  saveHints(hints: readonly HintId[]): boolean
  /** 只删本站的键 */
  clear(): boolean
  /** 每类最多一条。保存成功后「没有保存」自动消除，「损坏」要由 dismiss 消除 */
  readonly problems: readonly StoreProblem[]
  dismiss(area: StoreArea): void
}

/** 传取得存储的函数而不是存储本身：浏览器禁用时，光是读 window.localStorage 就会抛错 */
export function createStore(open: () => StorageLike, onProblemsChange?: () => void): Store {
  const problems = new Map<StoreArea, StoreProblem['reason']>()
  /** 提醒过的坏数据，重复读到时不再提醒 */
  const reported = new Map<string, string>()
  /** 最近一次没存下的键 */
  const unsaved = new Map<string, StoreArea>()

  const setProblem = (area: StoreArea, reason: StoreProblem['reason'] | null): void => {
    if ((problems.get(area) ?? null) === reason) return
    if (reason) problems.set(area, reason)
    else problems.delete(area)
    onProblemsChange?.()
  }

  const load = <T>(area: StoreArea, key: string, fallback: T, parse: (value: unknown, onDamage: () => void) => T): T => {
    let text: string | null
    try {
      text = open().getItem(key)
    } catch {
      setProblem(area, 'unavailable')
      return fallback
    }
    if (text === null) return fallback
    const raw = text
    const onDamage = (): void => {
      if (reported.get(key) === raw) return
      reported.set(key, raw)
      setProblem(area, 'damaged')
    }
    try {
      return parse(JSON.parse(raw), onDamage)
    } catch {
      onDamage()
      return fallback
    }
  }

  const write = (key: string, text: string): 'full' | 'unavailable' | null => {
    try {
      open().setItem(key, text)
      reported.delete(key)
      return null
    } catch (error) {
      return isQuotaError(error) ? 'full' : 'unavailable'
    }
  }

  const finish = (area: StoreArea, key: string, failure: 'full' | 'unavailable' | null): boolean => {
    if (failure) {
      unsaved.set(key, area)
      setProblem(area, failure)
      return false
    }
    unsaved.delete(key)
    // 最佳回放有好几个键，还有一份没存下就不能消除
    if (problems.get(area) !== 'damaged' && ![...unsaved.values()].includes(area)) setProblem(area, null)
    return true
  }

  const loadRuns = (): RunRecord[] => load('runs', RUNS_KEY, [], (value, onDamage) => salvage(parseRun, value, onDamage))

  /** 写满时先丢速度曲线：它只是图上的虚线，再开一趟就有。成绩和挑错比它要紧 */
  const writeOverCurves = (key: string, text: string): ReturnType<typeof write> => {
    const failure = write(key, text)
    if (failure !== 'full') return failure
    try {
      // 别的城的曲线也算，成绩和挑错比它们都要紧
      const storage = open(), curves = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((own) => own !== null && isKeyOf(own, 'curves'))
      if (curves.length === 0) return failure
      for (const own of curves) if (own !== null) storage.removeItem(own)
    } catch {
      return failure
    }
    return write(key, text)
  }

  /** 写满就从最旧的成绩删起，留最新一趟。还是放不下就把成绩恢复原样，不白删 */
  const save = (area: StoreArea, key: string, value: unknown, { keepsOld = false }: Room = {}): boolean => {
    const text = JSON.stringify(value)
    let failure = writeOverCurves(key, text)
    if (failure !== 'full' || keepsOld) return finish(area, key, failure)
    let runs = loadRuns()
    const before = JSON.stringify(runs)
    while (failure === 'full' && runs.length > 1) {
      runs = runs.slice(1)
      if (write(RUNS_KEY, JSON.stringify(runs))) break
      failure = write(key, text)
    }
    // 腾出的空间可能被别的标签页占走，恢复不了就是真丢了成绩，要说明
    const lost = failure && runs.length > 0 ? write(RUNS_KEY, before) : null
    if (lost) setProblem('runs', lost)
    return finish(area, key, failure)
  }

  const loadBest = (lineId: string, section: Section): BestRun | null =>
    load('best', bestKey(lineId, section), null, (value) => parseBest(value, lineId, section))

  const loadCurves = (): CurveRecord[] => load('curves', curvesKey(), [], (value, onDamage) => salvage(parseCurve, value, onDamage))

  return {
    loadSettings: () => load('settings', `${PREFIX}settings`, DEFAULT_SETTINGS, salvageSettings),
    saveSettings: (settings) => save('settings', `${PREFIX}settings`, parseSettings(settings)),
    loadRuns,
    addRun(run, { keepsOld = false } = {}) {
      const added = parseRun(run)
      let runs = [...loadRuns(), added].slice(-MAX_RUNS)
      let failure = writeOverCurves(RUNS_KEY, JSON.stringify(runs))
      if (keepsOld) return finish('runs', RUNS_KEY, failure)
      // 写入失败时旧内容还在，所以一直删到只剩新的一趟也不会丢旧成绩
      while (failure === 'full' && runs.length > 1) {
        runs = runs.slice(1)
        failure = write(RUNS_KEY, JSON.stringify(runs))
      }
      return finish('runs', RUNS_KEY, failure)
    },
    loadBest,
    offerBest(section, offered, room) {
      const { lineId, lineHash, vehicleId, vehicleHash } = offered.replay
      const best = parseBest(offered, lineId, section)
      const old = loadBest(lineId, section)
      const source = { line: { id: lineId, hash: lineHash }, vehicle: { id: vehicleId, hash: vehicleHash } }
      if (old && old.total >= best.total && replayMismatches(old.replay, source).length === 0) return 'kept'
      return save('best', bestKey(lineId, section), best, room) ? 'saved' : 'notSaved'
    },
    loadReports: () => load('reports', `${PREFIX}reports`, [], (value, onDamage) => salvage(parseReport, value, onDamage)),
    saveReports: (reports, room) => save('reports', `${PREFIX}reports`, listOf(parseReport)(reports), room),
    loadCurve: (trip) => loadCurves().find((curve) => curve.trip === trip) ?? null,
    saveCurve(curve) {
      const added = parseCurve(curve)
      let curves = [...loadCurves().filter(({ trip }) => trip !== added.trip), added].slice(-MAX_CURVES)
      let failure = write(curvesKey(), JSON.stringify(curves))
      while (failure === 'full' && curves.length > 1) {
        curves = curves.slice(1)
        failure = write(curvesKey(), JSON.stringify(curves))
      }
      return finish('curves', curvesKey(), failure)
    },
    loadHints: () => load('hints', `${PREFIX}hints`, [], (value, onDamage) => salvage(parseHint, value, onDamage)),
    saveHints: (hints) => save('hints', `${PREFIX}hints`, listOf(parseHint)(hints)),
    clear() {
      try {
        const storage = open()
        const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i))
        for (const key of keys) if (key?.startsWith(PREFIX)) storage.removeItem(key)
        return true
      } catch {
        return false
      }
    },
    get problems() { return [...problems].map(([area, reason]) => ({ area, reason })) },
    dismiss(area) {
      for (const [key, owner] of unsaved) if (owner === area) unsaved.delete(key)
      setProblem(area, null)
    },
  }
}

const bestKey = (lineId: string, { from, to }: Section): string => `${PREFIX}best:${lineId}:${from}-${to}`

/** Firefox 旧版用自己的名字 */
const isQuotaError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')

// 以下是结构校验。不合格就抛 RangeError；合格时返回只含登记字段的新对象

type Parser<T> = (value: unknown) => T

function demand(isValid: boolean, what: string): asserts isValid {
  if (!isValid) throw new RangeError(`存档数据不合格：${what}`)
}

function fieldsOf(value: unknown): Readonly<Record<string, unknown>> {
  demand(typeof value === 'object' && value !== null && !Array.isArray(value), '不是对象')
  return value as Record<string, unknown> // 上一行刚查过
}

const shapeOf = <T extends object>(parsers: { readonly [K in keyof T]-?: Parser<T[K]> }): Parser<T> => (value) => {
  const fields = fieldsOf(value)
  const entries = Object.entries<Parser<unknown>>(parsers).map(([name, parse]) => [name, parse(fields[name])] as const).filter(([, field]) => field !== undefined) // 可以不写的，没写就不留空字段
  return Object.fromEntries(entries) as T // 每个字段都由 T 对应的 parser 产出
}

const listOf = <T>(parse: Parser<T>): Parser<T[]> => (value) => {
  demand(Array.isArray(value), '不是列表')
  return value.map((item) => parse(item))
}

const oneOf = <const T extends string | number>(...allowed: readonly T[]): Parser<T> => (value) => {
  const found = allowed.find((item) => item === value)
  demand(found !== undefined, `不认识的值 ${String(value)}`)
  return found
}

const orAbsent = <T>(parse: Parser<T>): Parser<T | undefined> => (value) => (value === undefined ? undefined : parse(value))
const orNull = <T>(parse: Parser<T>): Parser<T | null> => (value) => (value === null ? null : parse(value))

const numberIn = (min: number, max: number): Parser<number> => (value) => {
  demand(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max, `数值 ${String(value)}`)
  return value
}

const integerIn = (min: number, max: number): Parser<number> => (value) => {
  demand(Number.isInteger(value), `不是整数 ${String(value)}`)
  return numberIn(min, max)(value)
}

const textLike = (pattern: RegExp): Parser<string> => (value) => {
  demand(typeof value === 'string' && pattern.test(value), '文字格式')
  return value
}

const flag: Parser<boolean> = (value) => {
  demand(typeof value === 'boolean', '不是开关值')
  return value
}

/** 坏了的几条丢掉，其余照用 */
function salvage<T>(parse: Parser<T>, value: unknown, onDamage: () => void): T[] {
  return listOf((item) => item)(value).flatMap((item) => {
    try {
      return [parse(item)]
    } catch {
      onDamage()
      return []
    }
  })
}

const anyNumber = numberIn(-Number.MAX_VALUE, Number.MAX_VALUE)
const tick = integerIn(0, Number.MAX_SAFE_INTEGER)
const stationIndex = integerIn(0, 999)
const percent = integerIn(0, 100)
const handle = integerIn(-1000, 1000)
/** 会写进键名，不能有冒号 */
const packageId = textLike(/^[\w.-]{1,64}$/)
const packageHash = textLike(/^[0-9a-f]{64}$/)
const parseLoad = oneOf<SimOptions['load']>('AW0', 'AW2')
const parseDifficulty = oneOf<SimOptions['difficulty']>('easy', 'driver', 'rules')
const parseHint = oneOf<HintId>('closeDoors', 'start', 'brake')

const parseSection: Parser<Section> = (value) => {
  const section = shapeOf<Section>({ from: stationIndex, to: stationIndex })(value)
  demand(section.from < section.to, '区间方向')
  return section
}

const parseCard: Parser<RunRecord['card']> = (value) => {
  const card = shapeOf<RunRecord['card']>({
    items: shapeOf<ScoreCard['items']>({
      stop: integerIn(0, MAX_POINTS.stop), smooth: integerIn(0, MAX_POINTS.smooth), speed: integerIn(0, MAX_POINTS.speed),
      schedule: integerIn(0, MAX_POINTS.schedule), doors: integerIn(0, MAX_POINTS.doors),
    }),
    total: percent, medal: orNull(oneOf('gold', 'silver', 'bronze')), isFinished: flag,
  })(value)
  const { stop, smooth, speed, schedule, doors } = card.items
  demand(stop + smooth + speed + schedule + doors === card.total, '五项之和不等于总分')
  return card
}

const parseRun = shapeOf<RunRecord>({
  lineId: packageId, lineHash: packageHash, vehicleId: packageId, vehicleHash: packageHash,
  section: parseSection, load: parseLoad, difficulty: parseDifficulty, card: parseCard,
})

const shortText = textLike(/^.{1,100}$/)
const parseReport = shapeOf<ReportRecord>({
  lineId: packageId, lineHash: packageHash, city: orAbsent(textLike(/^[a-z]{1,32}$/)),
  category: oneOf('speedLimit', 'grade', 'curve', 'signal', 'station', 'vehicle', 'sound', 'other'),
  note: textLike(/^[^]{0,500}$/), clockS: numberIn(0, Number.MAX_VALUE), x: anyNumber, speedMs: numberIn(0, Number.MAX_VALUE),
  evidence: listOf(shapeOf<ReportRecord['evidence'][number]>({ field: textLike(/^.{1,100}$/), level: oneOf('measured', 'public', 'inferred', 'unknown'), value: orAbsent(shortText) })),
  screenshot: orNull(textLike(/^data:image\/(png|jpeg|webp);base64,/)),
  madeAt: orAbsent(textLike(/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/)),
  place: orAbsent(shapeOf<ReportPlace>({ line: shortText, route: orNull(shortText), station: shortText, aheadM: anyNumber })),
})

const parsePoint: Parser<CurveRecord['points'][number]> = (value) => {
  demand(Array.isArray(value) && value.length === 5, '曲线上的点')
  return [anyNumber(value[0]), numberIn(0, 1000)(value[1]), orNull(numberIn(0, 1000))(value[2]), handle(value[3]), numberIn(0, Number.MAX_VALUE)(value[4])]
}
const parseCurve = shapeOf<CurveRecord>({ trip: textLike(/^.{1,200}$/), hash: textLike(/^.{1,200}$/), points: listOf(parsePoint) })

const COMMAND_PARSERS: { readonly [K in keyof Command]: Parser<Command[K]> } = {
  handle, emergency: flag, releaseEmergency: flag, creep: flag, horn: flag,
  door: oneOf('none', 'close', 'openLeft', 'openRight', 'requestOverride'),
}

/** 只记变化，所以字段可以缺，但不能认不出 */
const parseChange: Parser<Partial<Command>> = (value) =>
  Object.fromEntries(Object.entries(fieldsOf(value)).map(([name, field]) => {
    demand(Object.hasOwn(COMMAND_PARSERS, name), `不认识的指令 ${name}`)
    return [name, COMMAND_PARSERS[name as keyof Command](field)] // 上一行刚查过
  }))

const parseEntry: Parser<Replay['commands'][number]> = (value) => {
  demand(Array.isArray(value) && value.length === 2, '指令条目')
  return [tick(value[0]), parseChange(value[1])]
}

const parseReplay = shapeOf<Replay>({
  format: oneOf<Replay['format']>('itrain.replay/1'), build: textLike(/^.{1,100}$/),
  lineId: packageId, lineHash: packageHash, vehicleId: packageId, vehicleHash: packageHash,
  options: shapeOf<SimOptions>({ load: parseLoad, difficulty: parseDifficulty, fromStation: stationIndex }),
  commands: listOf(parseEntry), finalTick: tick, finalHash: textLike(/^[0-9a-f]{16}$/),
})

type Progress = Omit<SimState, 'departure'>
const PROGRESS_PARSERS: { readonly [K in keyof Progress]: Parser<Progress[K]> } = {
  tick, phase: oneOf('dwell', 'readyToDepart', 'running', 'stopped', 'finished', 'failed'), stationIndex,
  train: shapeOf<Progress['train']>({ x: anyNumber, v: numberIn(0, Number.MAX_VALUE), a: anyNumber, forceKN: anyNumber }),
  handle,
  atc: shapeOf<Progress['atc']>({ intervention: oneOf('none', 'service', 'emergency'), overspeedTick: orNull(tick), needHandleNeutral: flag }),
  doors: shapeOf<Progress['doors']>({ state: oneOf('closed', 'opening', 'open', 'closing'), ticks: tick }),
  marker: orNull(oneOf(350, 150, 25, 8)), creepActive: flag, realigned: flag, emergencyCount: tick,
  departedTick: orNull(tick), arrivedTick: orNull(tick),
}
const parseState = shapeOf<SimState>({ ...PROGRESS_PARSERS, departure: orNull(shapeOf<Progress>(PROGRESS_PARSERS)) })

/** 除了结构，还要与键名里的线路、区间对得上，步号能放得完 */
function parseBest(value: unknown, lineId: string, section: Section): BestRun {
  const { from } = parseSection(section)
  const best = shapeOf<BestRun>({ total: percent, start: orNull(parseState), replay: parseReplay })(value)
  const { start, replay } = best
  demand(replay.lineId === lineId, '回放属于别的线路')
  if (start) demand(start.phase === 'readyToDepart' && start.train.v === 0 && start.stationIndex === from, '不是这一站的发车存档')
  else demand(replay.options.fromStation === from, '回放不是从这一站出发')
  let previousTick = (start?.tick ?? 0) - 1
  for (const [at] of replay.commands) {
    demand(at > previousTick && at < replay.finalTick, `指令的步号 ${at}`)
    previousTick = at
  }
  return best
}

const parseBindings: Parser<Bindings> = (value) => {
  const saved = fieldsOf(value)
  const empty = Object.fromEntries(ACTIONS.map((action) => [action, []])) as unknown as Bindings // 键就是全部动作
  return ACTIONS.reduce((bindings, action) => {
    const result = rebind(bindings, action, listOf(textLike(/^\w{1,32}$/))(saved[action]))
    demand(result.ok, `键位 ${action}`)
    return result.bindings
  }, empty)
}

const SETTING_PARSERS: { readonly [K in keyof Settings]: Parser<Settings[K]> } = {
  difficulty: parseDifficulty,
  volume: shapeOf<Settings['volume']>({ master: percent, vehicle: percent, ambience: percent, alerts: percent }), mute: flag, speech: flag,
  quality: oneOf('auto', 'low', 'medium', 'high'), bindings: parseBindings, cameraShake: percent,
  cameraRecenter: flag, showTopBar: flag, showNextCode: flag, largeText: flag, reduceFlashing: flag, maxTrips: orNull(integerIn(1, 99)),
}
const parseSettings = shapeOf<Settings>(SETTING_PARSERS)

/** 一项一项看：坏的和以后新增而旧存档里没有的，用默认值，其余保留 */
function salvageSettings(value: unknown, onDamage: () => void): Settings {
  const saved = fieldsOf(value)
  const kept = Object.entries<Parser<unknown>>(SETTING_PARSERS).flatMap(([name, parse]) => {
    if (saved[name] === undefined) return []
    try {
      return [[name, parse(saved[name])]]
    } catch {
      onDamage()
      return []
    }
  })
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(kept) as Partial<Settings> } // 每项都由对应的 parser 产出
}
