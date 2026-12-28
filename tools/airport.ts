// 由 data/shanghai/research/airport-line.json 和 source/supplements/airport.json 生成 data/shanghai/airport.json：能开市域机场线要的全部数。
// 用法：node --import tsx tools/airport.ts [--check]。--check 只比对，不写。
// 公开值从资料文件读，不在这里抄；没有公开值的在这里推，写明怎么推，等级一律是推定。
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { idealRunS, plannedRunS } from '../src/core/metro-score.ts'
import { openLine, withAdded, type AddedLine } from '../src/line/added-lines.ts'
import { planTrip } from '../src/line/metro-drive.ts'
import { dwellOfCity, easesHere } from '../src/line/metro-dwell.ts'
import { fleetOf, rulesOf } from '../src/line/metro-fleet.ts'
import { limitsOf, tripLimits, type LimitRow } from '../src/line/metro-limits.ts'
import { spreadOf } from '../src/line/metro-transfers.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { readRise } from './city-rise.ts'
import { yardsOf } from './city-yards.ts'
import { AIRPORT_LINE, buildAirport, type AirportNetwork } from './airport-lines.ts'
import { readGround, shapeAirport, type Ground } from './airport-shape.ts'
import type { SourceFile } from './shanghai-source.ts'

type Level = '公开一手' | '公开二手' | '推定' | '未知'
interface Leaf { readonly value: unknown; readonly level: Level; readonly sources: readonly string[]; readonly how?: string | null }
type Tree = { readonly [key: string]: Tree | Leaf }
type Source = Readonly<Record<string, string>>
export interface Research { readonly sources: Readonly<Record<string, Source>>; readonly lines: { readonly airport: { readonly model: Tree } } }
interface Fact { readonly value: unknown; readonly level: 'public' | 'inferred'; readonly source: string; readonly note?: string }
interface Section { readonly fromM: number; readonly toM: number }

const ROOT = new URL('../data/shanghai/', import.meta.url), OUT = new URL('airport.json', ROOT)
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, ROOT), 'utf8'))
const round = (value: number, digits = 1): number => Number(value.toFixed(digits))
/** 首页、地图上认这条线的颜色。本项目自己挑的，不是运营方的线路色 */
const COLOUR = '#2e3f8a'
/** 平时开 4 节还是 8 节没有查到公开的比例。车队 14 列 4 节、3 列 8 节，按多的那种配，推定 */
const TRAIN = 'four'
/** 凌空路跨过线路的地方，去浦东的里程。同一份提取包里量的，推定。资料说从这里往东每洞一股，往西是一个大洞走两股 */
const LINGKONG_ROAD_M = 48_150

type Pack = AddedLine & { readonly version: string; readonly note: string; readonly sources: object }
/** 没有来源的不留空位 */
const rowOf = (toM: number, kmh: number, radiusM: number | null, source?: string): LimitRow => (source === undefined ? [toM, kmh, radiusM] : [toM, kmh, radiusM, source])
type Clocks = readonly (readonly [first: string, last: string])[]
const minutesOf = (clock: string): number => { const [hour = NaN, minute = NaN] = clock.split(':').map(Number); return hour * 60 + minute }
/**
 * 各站发车照公开的首班时刻：前后两站发车差几分钟，减去参考时分，剩下的算停站。公开时刻只到分，区间和停站怎么分没有公开值，推定。
 * 起点和终点没有这样的差，照全市最大的一档。时刻都照虹桥到浦东的站序，回来的倒过来用
 */
function dwellsBy(pack: Pack, base: ShanghaiNetwork, { toPudong, toHongqiao }: { readonly toPudong: Clocks; readonly toHongqiao: Clocks }): Record<string, number[]> {
  const routes = createShanghaiRoutes(openLine(base, pack)), { hubS: endS, ordinaryS } = dwellOfCity()
  return Object.fromEntries((pack.own?.routes ?? []).map(({ id }, way) => {
    const route = routes.route(id), fleet = fleetOf(id), rules = rulesOf(fleet), plan = planTrip(route), { stopsM } = plan, trip = { limits: tripLimits(limitsOf(id), plan, route.loop), lengthM: fleet.lengthM }
    const atMin = (way === 0 ? toPudong : [...toHongqiao].reverse()).map(([first]) => minutesOf(first))
    if (atMin.length !== stopsM.length) throw new Error(`${id} 的时刻和车站对不上`)
    return [id, stopsM.map((toM, i) => {
      if (i === 0 || i === stopsM.length - 1) return endS
      const fromM = stopsM[i - 1] ?? 0, stopS = ((atMin[i] ?? NaN) - (atMin[i - 1] ?? NaN)) * 60 - plannedRunS(idealRunS(fromM, toM, trip, rules), easesHere().eased, rules)
      if (!(stopS >= ordinaryS)) throw new Error(`${id} 第 ${i} 站照公开时刻只剩 ${stopS} 秒停站`)
      return stopS
    })]
  }))
}

/** 换乘资料里和本站不同名的那几条线，停的是哪一站 */
const NEXT_DOOR: Readonly<Record<string, string>> = { 17: '17/hongqiao-railway-station' }
const fail = (said: string): never => { throw new Error(said) }

/** 站台有效长。度假区有 220 和 450 两种说法，取和另外六站一样的那个；七站说法不齐就停下，不替资料选 */
function platformLengthOf(stations: Tree): number {
  const all = Object.values(stations).map((station) => { const own = (station as Tree)['platformLengthM'] as Leaf & { readonly options?: readonly Leaf[] }; return own.value ?? own.options?.map(({ value }) => value) })
  const first = all[0]
  if (typeof first !== 'number' || !all.every((own) => own === first || (Array.isArray(own) && own.includes(first)))) throw new Error('站台长度几站不一样')
  return first
}

export function buildPack(research: Research, source: SourceFile, base: ShanghaiNetwork, ground: Ground): Pack {
  const { model } = research.lines.airport, used = new Set<string>()
  const leaf = (path: string): Leaf => {
    let own: Tree | Leaf | undefined = model
    for (const key of path.split('.')) own = (own as Tree | undefined)?.[key]
    if (!own || !('level' in own)) throw new Error(`资料里没有 ${path}`)
    return own as Leaf
  }
  /** 各份资料并到一起时来源不能重名，这条线的一律加前缀 */
  const cite = (id: string | undefined): string => { if (id === undefined || !research.sources[id]) throw new Error(`没有来源 ${id ?? ''}`); used.add(id); return `airport-${id}` }
  const fact = (path: string, change: (value: never) => unknown = (value) => value, note?: string): Fact => {
    const { value, level, sources, how } = leaf(path)
    if (value === null) throw new Error(`${path} 没有值`)
    const said = [note, how].filter(Boolean).join('；')
    return { value: change(value as never), level: level.startsWith('公开') ? 'public' : 'inferred', source: cite(sources[0]), ...(said && { note: said }) }
  }
  const guess = (value: unknown, note: string): Fact => ({ value, level: 'inferred', source: 'design', note })
  const orGuess = (path: string, value: unknown, note: string): Fact => (leaf(path).value === null ? guess(value, `没有查到公开值。${note}`) : fact(path))
  const numberAt = (path: string): number => { const { value } = leaf(path); if (typeof value !== 'number') throw new Error(`${path} 不是一个数`); return value }
  const LEVELS = { 公开一手: 'official', 公开二手: 'secondary', 推定: 'inferred', 未知: 'unknown' } as const
  const cabFact = (path: string, value: unknown, note?: string): object => { const { level, sources } = leaf(path); return { value, level: LEVELS[level], sources: sources.map(cite), ...(note && { note }) } }

  const lengthM = numberAt(`train.${TRAIN}.lengthM`), platformM = platformLengthOf(model['stations'] as Tree), cars = numberAt(`train.${TRAIN}.cars`), topKmh = numberAt('limits.maxKmh')
  const own = buildAirport(source, base.origin, base), shape = shapeAirport(own, base, source, lengthM, platformM, ground), [out, back] = own.routes
  if (!out || !back) throw new Error('缺一个方向')
  const both = [out.id, back.id], short = (id: string): string => id.split('/')[1] ?? id, names = out.stops.map(({ station }) => short(station))

  // ---- 限速 ----
  const [behindM = 0, aheadM = 0] = shape.rise.platforms?.[AIRPORT_LINE] ?? [], platformKmh = numberAt('limits.platformKmh')
  const limitsOf = (route: AirportNetwork['routes'][number], isBack: boolean): object => {
    // 资料的里程和这里的换算公式不同，照站和站之间的比例折过来
    const theirs = leaf(isBack ? 'line.mapChainageToHongqiaoM' : 'line.mapChainageToPudongM').value as readonly number[], mine = route.stops.map(({ m }) => m)
    const toMine = (m: number): number => { const i = Math.max(1, theirs.findIndex((at) => at >= m)), a = theirs[i - 1] ?? 0, b = theirs[i] ?? 1; return (mine[i - 1] ?? 0) + (m - a) / (b - a) * ((mine[i] ?? 0) - (mine[i - 1] ?? 0)) }
    const slow: (Section & { readonly kmh: number; readonly radiusM: number | null; readonly source?: string })[] = []
    const curves = leaf('limits.curves').value as readonly (Section & { readonly radiusM: number })[], full = theirs.at(-1) ?? 0
    for (const { fromM, toM, kmh } of leaf('limits.curveKmh').value as readonly (Section & { readonly kmh: number })[]) {
      // 资料只写了去浦东方向，另一头照全长倒过来
      const [a, b] = isBack ? [full - toM, full - fromM] : [fromM, toM]
      slow.push({ fromM: toMine(a), toM: toMine(b), kmh, radiusM: curves.find((curve) => curve.fromM === fromM)?.radiusM ?? null }) // 推定的不写来源，牌上才不会说成公开资料
    }
    for (const row of leaf('limits.loopStations').value as readonly { readonly kmh: number; readonly toPudongM: readonly [number, number]; readonly toHongqiaoM: readonly [number, number] }[]) {
      const [a, b] = isBack ? row.toHongqiaoM : row.toPudongM
      slow.push({ fromM: toMine(a), toM: toMine(b), kmh: row.kmh, radiusM: null, source: cite(leaf('limits.loopStations').sources[0]) })
    }
    const marks = shape.marks.routes[route.id] ?? {}
    for (const { station, m } of route.stops) { const stopM = m + (marks[station]?.aheadM ?? 0); slow.push({ fromM: Math.max(0, stopM - behindM), toM: Math.min(route.lengthM, stopM + aheadM), kmh: platformKmh, radiusM: null, source: cite(leaf('limits.platformKmh').sources[0]) }) }
    // 叠在一起的取最低，切成首尾相接的几段
    const cuts = [...new Set([0, route.lengthM, ...slow.flatMap(({ fromM, toM }) => [round(fromM), Math.min(route.lengthM, round(toM))])])].sort((a, b) => a - b), rows: LimitRow[] = [], usual = cite(leaf('limits.maxKmh').sources[0])
    cuts.slice(1).forEach((toM, i) => {
      const middle = ((cuts[i] ?? 0) + toM) / 2, low = slow.filter((row) => row.fromM < middle && row.toM > middle).sort((a, b) => a.kmh - b.kmh)[0], from = low ? low.source : usual, row: LimitRow = rowOf(toM, low?.kmh ?? topKmh, low?.radiusM ?? null, from), last = rows.at(-1)
      if (last && last[1] === row[1] && last[3] === row[3]) rows[rows.length - 1] = rowOf(toM, last[1], last[2], last[3]); else rows.push(row)
    })
    return { topKmh, lengthM: route.lengthM, rows }
  }

  // ---- 车 ----
  const startMs2 = numberAt(`train.${TRAIN}.startAccelerationMs2`), kwPerT = numberAt('train.powerPerTonneKw'), doors = leaf('train.doorsPerCarSide').value as { readonly end: number; readonly middle: number }
  const [firstDoor = 0, nextDoor = 0] = leaf('train.doorCentresMiddleCarM').value as readonly number[]
  const signals = String(leaf('control.system').value), guard = leaf('control.doorOperator').value === null ? '车门是系统开还是司机按，没有查到，手动开车和自己开关门是游戏约定' : '手动开车是游戏约定'
  const fleet = {
    line: AIRPORT_LINE, remark: `市域 C 型动车组，走的是市域铁路，不是地铁车。信号是 ${signals}，${String(leaf('control.signals').value).split('，')[0] ?? ''}；这里的超速防护照游戏规则，不是它的真实制式。`, type: { ...fact('train.model', () => 'CCD'), note: '市域 C 型动车组，和地铁的 C 型车不是一回事' }, cars: fact(`train.${TRAIN}.cars`), lengthM: fact(`train.${TRAIN}.lengthM`), widthM: fact('train.widthM'), heightM: fact('train.heightM'),
    doorsPerCar: fact('train.doorsPerCarSide', () => round((doors.end * 2 + doors.middle * (cars - 2)) / cars, 2), `头尾车 ${doors.end} 扇、中间车 ${doors.middle} 扇，这里是平均数`),
    doorWidthM: orGuess('train.doorWidthM', 1.3, '借北京同类车的净开宽度'), doorGapM: fact('train.doorCentresMiddleCarM', () => round(nextDoor - firstDoor, 2)),
    topKmh: fact('train.maxSpeedKmh'), startAccelMs2: fact(`train.${TRAIN}.startAccelerationMs2`),
    fullForceToKmh: guess(round(kwPerT / startMs2 * 3.6), `每吨 ${kwPerT} kW 除以起步加速度，再快就是功率不变。每吨多少千瓦是由公开的两段站间时分倒推的`),
    serviceBrakeMs2: fact('train.serviceBrakeMs2'), emergencyBrakeMs2: orGuess('train.emergencyBrakeMs2', 1.0, '比常用制动大两成多，没有依据'),
  }
  const minutes = numberAt('service.headwayMin') * 60
  /** 开门侧的等级和来源逐站取：站页写明开哪边的是公开，照站台样子和靠左行车推的是推定。推定的把另一份依据也列上 */
  const sideOf = (name: string): object => {
    const station = `${AIRPORT_LINE}/${name}`, { value, level, sources, how } = leaf(`stations.${station}.doors`), said = value as { readonly toPudong: string; readonly toHongqiao: string }, isGuess = level === '推定'
    const isLeft = said.toPudong === '左', [first, ...more] = names.indexOf(name) === names.length - 1 ? sources.slice(-1) : name === names[0] ? sources.slice(0, 1) : sources // 两座岛式站共用一句，各列自己那一页
    if (said.toPudong !== said.toHongqiao || (!isLeft && said.toPudong !== '右')) throw new Error(`${name} 的开门侧不认得`)
    return { side: isLeft ? 'left' : 'right', level: isGuess ? 'inferred' : 'public', source: cite(first), ...(isGuess && more.length > 0 && { also: more.map((source) => ({ source: cite(source) })) }), routes: both, stations: [station], note: isGuess ? `没有写明开哪一侧，推定：${how ?? ''}` : `站页的楼层表写明${how === null || how === undefined ? '' : `；${how}`}` }
  }
  const ends = [names[0] ?? '', names.at(-1) ?? ''], middles = names.slice(1, -1), open = names.slice(0, 2)
  /** 同名、资料写站内能换，可地图上两座站的中心隔得远，按同名规则认不出来的：景洪路。其余的靠站名就认得 */
  const linksOf = (): object[] => (leaf('service.transfers').value as readonly { readonly station: string; readonly lines: readonly string[]; readonly how: string }[]).flatMap(({ station, lines, how }) => {
    const here = own.stations.find(({ name }) => name.zh === station)?.id ?? '', alike = own.nameGroups.find(({ name, near }) => name === station && near)?.stations ?? []
    // 资料写能换、这个站名却没有的线：虹桥2号写了 17 号线，它的站叫虹桥火车站
    const away = lines.map((name) => name.replace('号线', '')).flatMap((id) => (alike.length === 0 || !/^\d+$/.test(id) || alike.some((own_) => own_.startsWith(`${id}/`)) ? [] : NEXT_DOOR[id] ?? fail(`${station} 能换的 ${id} 号线不知道是哪一站`)))
    if (away.length > 0) return away.map((far) => ({ stations: [far, here], walk: how === '站内' ? 'inside' : 'outside', isPair: true, spreadM: spreadOf({ ...base, stations: [...base.stations, ...own.stations], routes: [...base.routes, ...own.routes.map((route) => ({ ...route, tracks: route.tracks.map((track) => track + base.tracks.length) }))], tracks: [...base.tracks, ...own.tracks] })([far, here]), level: 'public', source: cite('op-transfer'), note: `${how}换乘。资料只说市域机场线能换这条线` }))
    const group = own.nameGroups.find(({ name, near }) => name === station && !near)
    if (!group) return []
    if (group.stations.length !== lines.length + 1) throw new Error(`${station} 能换的线和同名的站对不上`)
    return [{ stations: group.stations, walk: how === '站内' ? 'inside' : 'outside', spreadM: group.spreadM, level: 'public', source: cite('jh-transfer'), note: `${how}换乘。${leaf('service.transfers').how ?? ''}` }]
  })
  // 两份公开资料的停站和全程对不上，并列写，不替玩家选边
  const run = leaf('service.runMin').value as { readonly toPudong: number; readonly toHongqiao: number }, simDwells = (leaf('service.dwellS').value as readonly number[]).slice(1, -1), simS = [...simDwells, ...leaf('service.sectionRunS').value as readonly number[]].reduce((sum, own) => sum + own, 0)
  const dwellNote = `各站发车照公开的首班时刻，时刻只到分。两站之间开多久是照限速推算的，剩下的都算停站。两份资料说法不同：公开时刻全程 ${run.toPudong} 到 ${run.toHongqiao} 分；论文仿真中间站停 ${Math.min(...simDwells)} 到 ${Math.max(...simDwells)} 秒，全程 ${Math.floor(simS / 60)} 分 ${Math.round(simS % 60)} 秒`
  const files = {
    'metro-fleets': { classes: { CCD: {} }, fleets: { [`airport-${cars}c`]: fleet }, routes: Object.fromEntries(both.map((id) => [id, `airport-${cars}c`])) },
    'metro-limits': { routes: { [out.id]: limitsOf(out, false), [back.id]: limitsOf(back, true) } },
    'metro-doors': { lines: { [AIRPORT_LINE]: names.map(sideOf) } },
    'metro-forms': { lines: { [AIRPORT_LINE]: { source: cite('op-open'), island: ends, side: middles } } },
    'metro-gates': { lines: { [AIRPORT_LINE]: [{ kind: 'half', level: 'public', hand: 'first', source: cite('psd-bid'), since: '开通时', stations: open }, { kind: 'high', level: 'public', hand: 'first', source: cite('psd-bid'), since: '开通时', stations: names.slice(2) }] } },
    'metro-power': { lines: { [AIRPORT_LINE]: { ...fact('power.system', () => 'catenary'), note: `${String(leaf('power.system').value)}，头顶的接触网` } } },
    'metro-traffic': { lines: { [AIRPORT_LINE]: { hours: [7, 9, 17, 20], zones: [{ between: ends, am: minutes, flat: minutes, pm: minutes, other: minutes }] } } },
    'metro-cabs': { lines: { [AIRPORT_LINE]: {
      way: cabFact('control.driver', 'GoA2', '车上有司机，区间由系统开'), signal: cabFact('control.system', leaf('control.system').value), topKmh: cabFact('limits.maxKmh', topKmh, '全线最高速度，不是分段限速'),
      cab: { value: 'screen', level: 'inferred', sources: ['design'] }, front: { value: 'fast', level: 'inferred', sources: ['design'], note: '流线车头自绘，不仿真车涂装' },
      dwell: { value: '各站停多久不一样', level: 'inferred', sources: ['service.firstLastByStation', 'service.dwellS'].map((path) => cite(leaf(path).sources[0])), note: dwellNote },
    } } },
    'metro-sound': { classes: { CCD: { gearRatio: guess(3.8, '跑得快，齿轮比取得小；没有查到资料'), polePairs: guess(2, '没有查到资料'), wheelM: fact('train.wheelDiameterM'), inverterHz: guess(580, '没有查到资料') } } },
    'street-scenes': { lines: { [AIRPORT_LINE]: [
      { from: names[0], to: names[1], kind: 'estate', facts: ['outskirts'], source: 'network', basis: '虹桥往南，桥两边多是七宝一带的居民区' }, ...names.slice(1, -1).map((from, i) => ({ from, to: names[i + 2], kind: 'estate', facts: ['underground'], source: 'network', basis: '在洞里，地面上看不见' })),
    ] } },
    'stop-marks': { routes: shape.marks.routes, tails: shape.marks.tails },
    'metro-drive': { lineNotes: { [AIRPORT_LINE]: { value: `这是市域铁路，靠左行车。平时区间由系统开，车上有司机。${guard}。`, level: 'public', source: cite(leaf('control.driver').sources[0]) } } },
    'metro-transfers': { interchanges: linksOf() },
  }
  const radiusM = numberAt('structure.boreInnerDiameterM') / 2, wide = { fromM: 0, toM: LINGKONG_ROAD_M }
  cite(leaf('structure.boreInnerDiameterM').sources[0])
  // 虹桥2号航站楼站两边都是国铁站台的雨棚，车头在这一段时镜头从正后方看。离停车点多远用 airport-hood.test.ts 照画出来的雨棚量
  const hoods = { [out.id]: { fromM: 0, toM: 200 }, [back.id]: { fromM: round(back.lengthM - 250), toM: round(back.lengthM + 100) } }
  const tall = { wireM: numberAt('power.contactWireM'), singleM: numberAt('structure.singleBoreInnerDiameterM') / 2 }
  const sources = Object.fromEntries([...used].sort().map((id) => { const { level: _, ...rest } = research.sources[id] ?? {}; return [`airport-${id}`, { ...rest, date: rest['date'] ?? '页面没写日期' }] }))
  for (const own_ of Object.values(files)) { const text = JSON.stringify(own_), mine = Object.fromEntries(Object.entries(sources).filter(([id]) => text.includes(`"${id}"`))); if (Object.keys(mine).length > 0) Object.assign(own_, { sources: mine }) }
  // 限速牌照来源写一手还是二手，见 metro-limits.ts 的 LimitSource
  const limitPart = files['metro-limits'] as { sources?: Record<string, Source> }
  limitPart.sources = Object.fromEntries(Object.entries(limitPart.sources ?? {}).map(([id, own_]) => [id, research.sources[id.slice('airport-'.length)]?.['level'] === '公开二手' ? { ...own_, level: 'secondary' } : own_]))
  // 换乘的来源要写等级，别的资料的等级写在每个数上
  const transferPart = files['metro-transfers'] as { sources?: Record<string, Source> }
  transferPart.sources = Object.fromEntries(Object.entries(transferPart.sources ?? {}).map(([id, own_]) => [id, { ...own_, level: 'public' }]))
  const line = { id: AIRPORT_LINE, name: { zh: '市域机场线', en: 'Airport Link Line' }, mode: 'suburban' as const, colour: { value: COLOUR, level: 'inferred' as const, source: 'design', note: '只用于在地图上区分线路' }, stations: out.stops.map(({ station }) => station), routes: both }
  const pack: Pack = {
    schema: 'itrain.shanghai-airport/1', version: '1.0.0', line: AIRPORT_LINE, note: '由 tools/airport.ts 从 research/airport-line.json 和 source/supplements/airport.json 生成，不要手改。它是市域铁路，不是地铁。没有公开值的写推定和算法。轨道的下标从 0 数起，载入时接在线网包后面',
    own: { lines: [line], stations: own.stations, routes: own.routes, tracks: own.tracks, nameGroups: own.nameGroups, sources: own.sources }, round: shape.round, rise: shape.rise, hoods, bore: { [out.id]: { ...wide, radiusM, ...tall }, [back.id]: { fromM: round(back.lengthM * (1 - wide.toM / out.lengthM), 0), toM: back.lengthM, radiusM, ...tall } }, files, sources,
  }
  // 夹在国铁中间走的一段，近处的围栏、支柱给国铁的股道让开。照画出来的高低，所以等这条线的高低定了再算
  const whole = openLine(base, pack), rise = readRise('shanghai')
  if (!rise) throw new Error('没有 track-rise.json')
  const yards = yardsOf(whole, createTrackHeights(whole, withAdded(rise)), ground.tiles, AIRPORT_LINE)
  return { ...pack, rise: { ...shape.rise, yards }, dwells: dwellsBy(pack, base, leaf('service.firstLastByStation').value as { readonly toPudong: Clocks; readonly toHongqiao: Clocks }) }
}
/** 每股轨道、每条交路一行，便于看差异 */
export const packText = (pack: object): string => `{\n${Object.entries(pack).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`).join(',\n')}\n}\n`

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = packText(buildPack(read('research/airport-line.json') as Research, read('source/supplements/airport.json') as SourceFile, read('network.json') as ShanghaiNetwork, readGround()))
  if (process.argv.includes('--check')) { if (readFileSync(OUT, 'utf8') !== text) { console.error('airport.json 过期，重跑 tools/airport.ts'); process.exitCode = 1 } } else { writeFileSync(OUT, text); console.log(`airport.json ${(text.length / 1000).toFixed(1)} KB`) }
}
