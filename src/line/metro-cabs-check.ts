import { isFormat } from './city-facts.ts'
import type { ShanghaiNetwork } from './shanghai-schema.ts'

// 核对 metro-cabs.json。只给测试用，不进正式脚本。

const LEVELS: readonly unknown[] = ['official', 'secondary', 'inferred', 'unknown'], WAYS = ['GoA2', 'GoA3', 'GoA4'], CABS = ['dial', 'screen', 'lid', 'open', 'view'], FRONTS = ['upright', 'slant', 'blunt', 'glass', 'fast', 'view']
const PLAY = ['dwellS', 'departS', 'recoverS', 'brakeMs2', 'underKmh', 'handlePerStep']
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isPositive = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value > 0
const oneOf = (list: readonly string[]) => (value: unknown): boolean => isText(value) && list.includes(value)

/** 返回问题，没有问题是空表 */
export function cabProblems(data: unknown, { lines }: Pick<ShanghaiNetwork, 'lines'>, fleets: ReadonlyMap<string, string>): string[] {
  if (!isRecord(data) || !isFormat(data.schema, 'cabs')) return ['格式不对']
  const { sources, ways, cabs, fronts, play, lines: own, trains } = data, problems: string[] = []
  if (!isRecord(sources) || !isRecord(ways) || !isRecord(cabs) || !isRecord(fronts) || !isRecord(play) || !isRecord(own) || !isRecord(trains)) return ['缺少一大项']
  for (const [id, source] of Object.entries(sources)) for (const key of ['title', 'publisher', 'url', 'date', 'accessed', 'scope']) if (!isRecord(source) || !isText(source[key])) problems.push(`来源 ${id} 缺 ${key}`)

  /** 公开的不能只引本项目自己；推定的要写明是本项目定的 */
  const check = (name: string, fact: unknown, isValue: (value: unknown) => boolean): void => {
    if (!isRecord(fact)) { problems.push(`${name} 没有写`); return }
    const cited: readonly unknown[] = Array.isArray(fact.sources) ? fact.sources : []
    if (!isValue(fact.value)) problems.push(`${name} 的值不对`)
    if (!LEVELS.includes(fact.level)) problems.push(`${name} 没有等级`)
    if (cited.length === 0 || cited.some((id) => !isText(id) || !Object.hasOwn(sources, id))) problems.push(`${name} 没有来源`)
    if ((fact.level === 'inferred') !== cited.includes('design')) problems.push(`${name} 的等级和来源对不上`)
  }
  // 有司机自己开的线，才多写一档 GoA1；有没查到等级的线，才多写一档 unknown
  const WAY_IDS = [...('GoA1' in ways ? ['GoA1'] : []), ...WAYS, ...('unknown' in ways ? ['unknown'] : [])]
  for (const [list, known] of [[ways, WAY_IDS], [cabs, CABS], [fronts, FRONTS]] as const) if (Object.keys(list).join() !== known.join()) problems.push(`${known[0] ?? ''} 那一组不全`)
  for (const [id, way] of Object.entries(ways)) {
    if (!isRecord(way) || !isText(way.name) || !isText(way.short) || !isText(way.who)) { problems.push(`${id} 没写全`); continue }
    check(`${id} 的步骤`, way.steps, (value) => Array.isArray(value) && value.length > 0 && value.every(isText))
    if (id === 'GoA4' || way.manual !== undefined) check(`${id} 的手动说明`, way.manual, isText)
  }
  if (data.practice !== undefined) check('换人开的说明', data.practice, isText)
  for (const [id, item] of [...Object.entries(cabs), ...Object.entries(fronts)]) check(`${id} 的样子`, isRecord(item) ? item.look : null, isText)
  if (Object.keys(play).join() !== PLAY.join()) problems.push('自动运行的参数不全')
  for (const [name, item] of Object.entries(play)) {
    check(name, item, isPositive)
    if (isRecord(item) && item.level !== 'inferred') problems.push(`${name} 是游戏参数，只能写推定`)
  }

  const ids = new Set(lines.map(({ id }) => id))
  for (const id of Object.keys(own)) if (!ids.has(id)) problems.push(`没有线路 ${id}`)
  for (const id of ids) {
    const line = own[id]
    if (!isRecord(line)) { problems.push(`${id} 没有写`); continue }
    check(`${id} 的驾驶方式`, line.way, oneOf(WAY_IDS))
    if (isRecord(line.way) && (line.way.value === 'unknown') !== (line.way.level === 'unknown')) problems.push(`${id} 没有查到等级，值和等级要都写未知`)
    check(`${id} 的信号`, line.signal, isText)
    if (line.formerSignal !== undefined) check(`${id} 以前的信号`, line.formerSignal, isText)
    check(`${id} 的最高速度`, line.topKmh, isPositive)
    check(`${id} 的驾驶室`, line.cab, oneOf(CABS))
    check(`${id} 的车头`, line.front, oneOf(FRONTS))
    if (line.byHand !== undefined) check(`${id} 的手动情形`, line.byHand, isText)
    if (isRecord(line.front) && line.front.leanM !== undefined && !(Math.abs(Number(line.front.leanM)) <= 0.4)) problems.push(`${id} 的车头收得太多`)
    if (line.foldedBows !== undefined) check(`${id} 收着的受电弓`, line.foldedBows, (value) => isRecord(value) && Object.values(value).every((cars) => Array.isArray(cars) && cars.length > 0 && cars.every(isPositive)))
    if (line.stand !== undefined) {
      check(`${id} 的短车停法`, line.stand, isText)
      if (!isRecord(line.stand) || !isText(line.stand.route) || !Array.isArray(line.stand.stations) || line.stand.stations.length === 0 || !line.stand.stations.every(isText)) problems.push(`${id} 的短车停法没写全`)
    }
    if (line.later !== undefined) check(`${id} 的打算`, line.later, isText)
  }
  if (data.routes !== undefined && !isRecord(data.routes)) problems.push('交路说明的格式不对')
  for (const [id, fact] of Object.entries(isRecord(data.routes) ? data.routes : {})) check(`${id} 的说明`, fact, isText)
  for (const [id, train] of Object.entries(trains)) {
    if (!isRecord(train) || !isText(train.name) || !isPositive(train.units) || !isText(train.of) || fleets.get(train.of) !== train.line) { problems.push(`${id} 没写全，或不是这条线的车`); continue }
    check(`${id} 的型号`, train.model, isText)
    check(`${id} 的节数`, train.cars, isPositive)
    for (const key of ['lengthM', 'doorsPerCar']) if (train[key] !== undefined) check(`${id} 的 ${key}`, train[key], isPositive)
  }
  return problems
}
