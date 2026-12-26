// 有站只在一个方向停的线，和到市中心绕环一圈再开回来的线。登记了才放开“两个方向站序正好相反”这一条，别的线照旧报错。

/** 只有一个方向停的站。往 toward 开的车停，对向不停 */
export interface CityOneWayStops { /** 站序的首站或末站，写法和 stationOrder 一样 */ readonly toward: string; /** 写法和 stationOrder 一样，这些站也写在站序里 */ readonly stations: readonly string[]; readonly level: 'public' | 'inferred'; readonly source: string; readonly note?: string }
export type LoopTurn = 'clockwise' | 'anticlockwise'
export type LoopCorner = 'northwest' | 'northeast' | 'southwest' | 'southeast'
/** 进城到环上算终点，回程接着从同一个地方绕完一圈，从进环的地方出去 */
export interface CityLoopEnd {
  /** 从上往下看朝哪边绕 */ readonly turn: LoopTurn
  /** 进城这一程在环上哪一站算终点 */ readonly arrive: string
  /** 回程从环上哪一站开始。轨道要首尾相接，所以和 arrive 是同一站 */ readonly depart: string
  /** 环上各站，照行车次序，从 depart 数起 */ readonly stations: readonly string[]
  /** 出环的地方：在环的哪个角，出去头一站是哪站。进环前最后停的也是这一站 */ readonly rejoin: { readonly corner: LoopCorner; readonly station: string; readonly source: string }
  /** 哪边绕、停哪些站的来源 */ readonly level: 'public' | 'inferred'; readonly source: string
  /** 终点和起点是谁说的。没有运营方说法就写推定 */ readonly endLevel: 'public' | 'inferred'; readonly note: string
}
type OneWayLine = { readonly stationOrder: { readonly value: readonly string[] | null }; readonly oneWayStops?: readonly CityOneWayStops[] }

/** 往末站开的、往首站开的，各按次序停哪些站 */
export function calledOrders({ stationOrder, oneWayStops = [] }: OneWayLine): { readonly down: readonly string[]; readonly up: readonly string[] } {
  const order = stationOrder.value ?? [], only = (toward: string | undefined) => new Set(oneWayStops.filter((own) => own.toward === toward).flatMap(({ stations }) => stations)), [toFirst, toLast] = [only(order[0]), only(order.at(-1))]
  return { down: order.filter((name) => !toFirst.has(name)), up: order.filter((name) => !toLast.has(name)).reverse() }
}

type Fields = Record<string, unknown>
const isRecord = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const texts = (value: unknown): string[] => (Array.isArray(value) && value.every(isText) ? value : [])
const isLevel = (value: unknown): boolean => value === 'public' || value === 'inferred'

/** pack 里写得对不对。和线网对不对得上，由 tools/city-loop-end.ts 核 */
export function oneWayLineProblems(line: string, { oneWayStops, loopEnd }: Fields, order: readonly unknown[], hasSource: (id: unknown) => boolean): string[] {
  if (oneWayStops === undefined && loopEnd === undefined) return []
  const items = Array.isArray(oneWayStops) ? oneWayStops : [], ends = [order[0], order.at(-1)], seen = items.flatMap((own) => (isRecord(own) ? texts(own.stations) : []))
  const isGood = items.length > 0 && seen.length > 0 && new Set(seen).size === seen.length && items.every((own) => isRecord(own) && ends.includes(own.toward) && texts(own.stations).length > 0 && texts(own.stations).every((name) => order.includes(name) && !ends.includes(name)) && isLevel(own.level) && hasSource(own.source))
  if (!isGood) return [`${line} 只有一个方向停的站没有写对：往首站还是末站、停站序里的哪几站、来源，首末站不能写`]
  if (loopEnd === undefined) return []
  if (!isRecord(loopEnd) || !isRecord(loopEnd.rejoin) || !['clockwise', 'anticlockwise'].includes(String(loopEnd.turn)) || !['northwest', 'northeast', 'southwest', 'southeast'].includes(String(loopEnd.rejoin.corner)) || ![loopEnd.level, loopEnd.endLevel].every(isLevel) || !hasSource(loopEnd.source) || !hasSource(loopEnd.rejoin.source) || !isText(loopEnd.note)) return [`${line} 绕环折返没有写全`]
  const ring = texts(loopEnd.stations), onlyUp = items.flatMap((own) => (isRecord(own) && own.toward === order[0] ? texts(own.stations) : [])), out = order[order.length - ring.length - 1], problems: string[] = []
  if (loopEnd.arrive !== loopEnd.depart || loopEnd.depart !== order.at(-1) || ring[0] !== loopEnd.depart) problems.push(`${line} 进城的终点、回程的起点和站序末站要是环上同一站`)
  if (ring.length < 3 || order.slice(-ring.length).reverse().join() !== ring.join()) problems.push(`${line} 环上各站和站序末尾倒过来的不一样`)
  if (ring.slice(1).sort().join() !== [...onlyUp].sort().join()) problems.push(`${line} 环上除了起点，都应登记成只有出城方向停`)
  if (loopEnd.rejoin.station !== out) problems.push(`${line} 出环头一站写 ${String(loopEnd.rejoin.station)}，站序上是 ${String(out)}`)
  if (loopEnd.endLevel === 'inferred' && !loopEnd.note.includes('推定')) problems.push(`${line} 终点和起点是推的，说明里要写推定`)
  return problems
}
