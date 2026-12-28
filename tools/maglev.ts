import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cityProjection, packLine, unpackLine, type CityOrigin } from '../src/line/shanghai-geo.ts'

// 由 data/shanghai/research/maglev.json 生成 data/shanghai/maglev.json：能开磁浮线要的全部数。
// 用法：node --import tsx tools/maglev.ts [--check]。--check 只比对，不写。
// 公开值从资料文件读，不在这里抄；没有公开值的在这里推，写明怎么推，等级一律是推定。

type Level = '公开一手' | '公开二手' | '推定' | '未知'
interface Leaf { readonly value: unknown; readonly level: Level; readonly sources: readonly string[]; readonly how?: string; readonly options?: readonly { readonly value: unknown }[] }
type Tree = { readonly [key: string]: Tree | Leaf }
interface Research { readonly sources: Readonly<Record<string, Readonly<Record<string, string>>>>; readonly lines: { readonly maglev: { readonly model: Tree } } }
interface Net { readonly origin: CityOrigin; readonly tracks: readonly { readonly points: readonly number[] }[]; readonly routes: readonly { readonly id: string; readonly line: string; readonly tracks: readonly number[]; readonly lengthM: number; readonly stops: readonly { readonly station: string; readonly m: number }[] }[] }
interface Fact { readonly value: unknown; readonly level: 'public' | 'inferred'; readonly source: string; readonly note?: string }

const ROOT = new URL('../data/shanghai/', import.meta.url), OUT = new URL('maglev.json', ROOT)
const EAST = 'maglev-longyang-road-to-pudong-airport-terminal-1-and-2', WEST = 'maglev-pudong-airport-terminal-1-and-2-to-longyang-road'
interface Spur { readonly url: string; readonly ways: readonly { readonly way: number; readonly nodes: readonly [number, number]; readonly points: readonly (readonly [lat: number, lon: number])[] }[] }
const LONGYANG = 'maglev/longyang-road', AIRPORT = 'maglev/pudong-airport-terminal-1-and-2'
const read = (name: string): unknown => JSON.parse(readFileSync(new URL(name, ROOT), 'utf8'))
const round = (value: number, digits = 3): number => Number(value.toFixed(digits))

export function buildMaglev(research: Research, network: Net) {
  const { model } = research.lines.maglev, used = new Set<string>()
  const leaf = (path: string): Leaf => {
    let own: Tree | Leaf | undefined = model
    for (const key of path.split('.')) own = (own as Tree | undefined)?.[key]
    if (!own || !('level' in own)) throw new Error(`资料里没有 ${path}`)
    return own as Leaf
  }
  const mark = (ids: readonly string[]): string => { for (const id of ids) { if (!research.sources[id]) throw new Error(`没有来源 ${id}`); used.add(id) } return ids[0] ?? 'design' }
  /** 资料里的一项。量出来、数出来的照样是推定，来源写它量的那份 */
  const fact = (path: string, change: (value: never) => unknown = (value) => value, note?: string): Fact => {
    const { value, level, sources, how } = leaf(path)
    if (value === null) throw new Error(`${path} 没有值`)
    const said = [note, how].filter(Boolean).join('；')
    return { value: change(value as never), level: level.startsWith('公开') && sources.length > 0 ? 'public' : 'inferred', source: mark(sources), ...(said && { note: said }) }
  }
  const guess = (value: unknown, note: string): Fact => ({ value, level: 'inferred', source: 'design', note })
  /** 有公开值就用，没有才推 */
  const orGuess = (path: string, value: unknown, note: string): Fact => (leaf(path).value === null ? guess(value, `没有查到公开值。${note}`) : fact(path))
  const numberOf = (own: Fact): number => { if (typeof own.value !== 'number') throw new Error('要一个数'); return own.value }

  // ---- 快慢 ----
  const topKmh = numberOf(fact('motion.maxSpeedKmh')), designKmh = numberOf(fact('motion.designSpeedKmh')), [slow, fast] = leaf('motion.accelerationMs2').value as readonly { readonly fromKmh: number; readonly toKmh: number; readonly value: number }[]
  if (!slow || !fast) throw new Error('加速度要两段')
  const middleMs = slow.toKmh / 3.6, topMs = fast.toKmh / 3.6, slowS = middleMs / slow.value, fastS = (topMs - middleMs) / fast.value, massT = numberOf(fact('train.fullMassT')), cars = numberOf(fact('train.cars'))
  const resistAt = resistanceOf(leaf('resistance.aerodynamic').value as Aero, leaf('resistance.magnetic').value as Magnetic, leaf('resistance.generator').value as readonly Generator[], cars, massT)
  for (const name of ['aerodynamic', 'magnetic', 'generator']) mark(leaf(`resistance.${name}`).sources)
  const { startMs2, kneeMs } = solvePull(middleMs, topMs, slowS, fastS, resistAt)
  const accelHow = `报道约 ${Math.round(slowS)} 秒到 ${slow.toKmh}、再约 ${Math.round(fastS)} 秒到 ${fast.toKmh}，阻力照公式算，反解出起步的力和多快以后功率不变。车上实测起步约 ${String(leaf('motion.startMs2').value)} m/s²，比反解的大，没有取`
  const brake = fact('motion.serviceBrakeMs2'), skidKmh = numberOf(fact('motion.skidBelowKmh')), skidMs2 = numberOf(fact('motion.skidDecelerationMs2')), skidMs = skidKmh / 3.6
  // 由快到慢给的几个点，倒过来排；落到滑橇以后是一个数
  const brakes = (leaf('motion.emergencyBrakeMs2').value as readonly { readonly atKmh: number; readonly value: number }[]).map(({ atKmh, value }) => [round(atKmh / 3.6), value] as const).sort(([a], [b]) => a - b), slowest = brakes[0]?.[1] ?? 0
  const eddy = [[0, skidMs2], [round(skidMs), skidMs2], [round(skidMs + 0.5), slowest], ...brakes], emergencyHow = `${leaf('motion.emergencyBrakeMs2').how ?? ''}；${skidKmh} km/h 以下落到滑橇上，减速度 ${skidMs2} m/s²`
  // 阻力在 20 和 70 km/h 两处拐弯（车载发电机），表里要有这两处
  const speeds = [0, 19.9, 20, 45, 70, 85, 100, 130, 160, 200, 250, 300, 350, 400, fast.toKmh], resist = speeds.map((kmh) => [round(kmh / 3.6), round(resistAt(Math.max(kmh, 19.9) / 3.6), 4)]) // 公式到 0 就没有阻力，惰行永远停不下来，所以低速照 20 km/h 以前那个数
  const emergencyMs2 = round(brakes.reduce((least, [, value], k) => { const [a, x] = brakes[k - 1] ?? [0, value], [b] = brakes[k] ?? [0]; return topMs > a && topMs <= b ? x + (value - x) * (topMs - a) / (b - a) : least }, slowest), 2)

  // ---- 限速 ----
  const sections = leaf('limits.sectionSpeedKmh').value as readonly { readonly fromM: number; readonly toM: number; readonly kmh: number }[], curves = leaf('limits.sections').value as readonly { readonly fromM: number; readonly radiusM: number }[]
  const rowsOf = (lengthM: number, isBack: boolean): (readonly [number, number, number | null, string?])[] => {
    const slowest = sections.filter(({ kmh }) => kmh < topKmh).map(({ fromM, toM, kmh }) => ({ fromM: isBack ? lengthM - toM : fromM, toM: isBack ? lengthM - fromM : toM, kmh, radiusM: curves.find((own) => own.fromM === fromM)?.radiusM ?? null })).sort((a, b) => a.fromM - b.fromM)
    const out: (readonly [number, number, number | null, string?])[] = []
    for (const { fromM, toM, kmh, radiusM } of slowest) out.push([round(fromM, 1), topKmh, null, 'op-timetable'], [round(toM, 1), kmh, radiusM])
    return [...out, [lengthM, topKmh, null, 'op-timetable']]
  }
  mark(['op-timetable'])
  const limits = Object.fromEntries(network.routes.filter(({ line }) => line === 'maglev').map(({ id, lengthM }) => [id, { topKmh: designKmh, lengthM, rows: rowsOf(lengthM, id === WEST) }]))

  // ---- 车 ----
  const lengthM = numberOf(fact('train.lengthM')), [firstDoor = 0, lastDoor = 0] = leaf('train.doorCentresMiddleCarM').value as readonly number[]
  const topHalfM = numberOf(fact('guideway.beamOuterWidthM')) / 2, widthM = numberOf(fact('train.widthM')), gapM = numberOf(fact('levitation.gapMm')) / 1000, endM = numberOf(fact('train.endCarLengthM')), middleM = numberOf(fact('train.middleCarLengthM'))
  const maglev = {
    type: { value: 'maglev', level: 'public', source: mark(['magnetbahn']) }, cars: fact('train.cars'), lengthM: fact('train.lengthM'), widthM: fact('train.widthM'),
    // 画面的零点是梁顶，公开的车高含裙边
    heightM: guess(round(numberOf(fact('train.heightM')) - WRAP_M, 2), `从梁顶量：公开车高 ${numberOf(fact('train.heightM'))} m 含裙边，减去裙边包到梁顶以下的 ${WRAP_M} m`),
    doorsPerCar: fact('train.doorsPerCarSide'), doorWidthM: orGuess('train.doorWidthM', 1.4, '取和本项目 A 型车一样的宽度，没有依据'), doorGapM: { ...fact('train.doorCentresMiddleCarM', () => round(lastDoor - firstDoor, 1)), note: '照片上量的两扇门的中心距，误差约 0.5 m' },
    topKmh: fact('motion.designSpeedKmh', undefined, `车的设计最高速。现在全天按 ${topKmh} km/h 运营，写在限速里`), nowKmh: fact('motion.maxSpeedKmh'),
    startAccelMs2: guess(round(startMs2), accelHow), fullForceToKmh: guess(round(kneeMs * 3.6, 0), accelHow), serviceBrakeMs2: brake, emergencyBrakeMs2: guess(emergencyMs2, `最高速时的值，别的车速照表查。${emergencyHow}`),
    glide: { resist: { ...guess(resist, `车速 m/s、减速度 m/s²。空气、磁和车载发电机三项阻力照公开公式算，除以满载 ${massT} t。20 km/h 以下不再变小，惰行才停得下来，是游戏约定`), source: mark(leaf('resistance.aerodynamic').sources) }, eddy: { ...guess(eddy, `车速 m/s、减速度 m/s²。${emergencyHow}`), source: mark(leaf('motion.emergencyBrakeMs2').sources) }, liftS: orGuess('levitation.raiseS', 4, '游戏取值，没有依据，只为看得出起落'), landS: orGuess('levitation.lowerS', 4, '游戏取值，和起浮一样快') },
  }
  if (Math.abs(2 * endM + (cars - 2) * middleM - lengthM) > 0.5) throw new Error('各节车长和全长对不上')

  const doorsAt = (side: string, route: string, station: string, note: string, path: string, level = 'public'): object => ({ side, level, source: mark(leaf(path).sources), routes: [route], stations: [station], note })
  const minutes = (leaf('service.headway').value as readonly { readonly from: string; readonly min: number }[]).at(-1)?.min ?? 0
  const secondary = <T>(value: T, sources: readonly string[], note?: string): object => { mark(sources); return { value, level: 'secondary', sources, ...(note && { note }) } }
  const files = {
    'metro-fleets': { classes: { maglev: {} }, fleets: { 'maglev-5': { line: 'maglev', remark: '磁浮车没有轮子，浮在导轨梁上走。车上的人平时不推手柄，车速由地面控制；手动开是游戏约定。', ...maglev } }, routes: { [EAST]: 'maglev-5', [WEST]: 'maglev-5' } },
    'metro-limits': { sources: { 'op-timetable': limitSource(research.sources['op-timetable']) }, routes: limits },
    'metro-doors': { lines: { maglev: [
      doorsAt('left', EAST, LONGYANG, '一岛两侧，两边都有站台。岛式上客，往机场发车时开岛式站台那一侧；两股道靠右行，岛在左边，是推定', 'stations.maglev/longyang-road.doors', 'inferred'),
      doorsAt('right', WEST, LONGYANG, '一岛两侧，两边都有站台。侧式下客，到站时开外侧', 'stations.maglev/longyang-road.doors'),
      doorsAt('right', EAST, AIRPORT, '两座侧式站台，开外侧', 'stations.maglev/pudong-airport-terminal-1-and-2.doors'), doorsAt('right', WEST, AIRPORT, '两座侧式站台，开外侧', 'stations.maglev/pudong-airport-terminal-1-and-2.doors'),
    ] } },
    'metro-forms': { lines: { maglev: { source: mark(['course-station']), mixed: ['longyang-road'], side: ['pudong-airport-terminal-1-and-2'] } } },
    'metro-traffic': { lines: { maglev: { level: 'public', hours: [7, 9, 17, 20], zones: [{ between: ['longyang-road', 'pudong-airport-terminal-1-and-2'], am: minutes * 60, flat: minutes * 60, pm: minutes * 60, other: minutes * 60 }] } } },
    'metro-cabs': { lines: { maglev: {
      way: secondary('GoA2', ['wiki-en', 'sina-driver'], '资料说法不一，另一份写 GoA4。车上有司机坐在车头，按启动按钮、看线路，不调速度，所以取 GoA2'),
      signal: secondary('地面控制中心定车速', ['sina-driver']), topKmh: { value: topKmh, level: 'official', sources: [mark(['op-timetable'])], note: `现在全天的最高速。设计最高 ${designKmh} km/h` },
      cab: { value: 'screen', level: 'inferred', sources: ['design'] }, front: { value: 'fast', level: 'inferred', sources: ['design'], note: '流线车头自绘，不仿真车涂装' },
    } } },
    'metro-sound': { classes: { maglev: { polePitchM: guess(0.258, '长定子直线电机相邻两极隔多远。这条线没有查到公开值，按同类磁浮车常见的约 0.26 m 取。车速除以两倍极距就是电频率') } } },
    'street-scenes': { lines: { maglev: [{ from: 'longyang-road', to: 'pudong-airport-terminal-1-and-2', kind: 'field', facts: ['outskirts', 'elevated'], source: 'network', basis: '两站之间只能登记一种。沿线多半是浦东的田野和村镇，有真实街道的地方照真实的画' }] } },
    'metro-drive': { lineNotes: { maglev: { value: '磁浮的车速平时由地面控制，车上的人不推手柄。手动开是游戏约定。', level: 'public', source: 'sina-driver' } } },
  }
  const sources = Object.fromEntries([...used].sort().map((id) => { const own = research.sources[id]; return [id, { ...own, date: own?.date ?? '页面没写日期', ...(own?.level?.includes('二手') && !own.scope?.includes('二手') && { scope: `${own.scope ?? ''}。二手资料` }) }] }))
  for (const name of ['metro-fleets', 'metro-doors', 'metro-forms', 'metro-cabs', 'metro-drive'] as const) Object.assign(files[name], { sources: prefixed(sources, name, JSON.stringify(files[name])) })
  return {
    schema: 'itrain.shanghai-maglev/1', version: '1.0.0', line: 'maglev', note: `由 tools/maglev.ts 从 research/maglev.json 生成，不要手改。没有公开值的写推定和算法。弯道限速是推定：${leaf('limits.sectionSpeedKmh').how ?? ''}`, files,
    beam: {
      topHalfM: fact('guideway.beamOuterWidthM', (value: number) => value / 2, '功能件外缘的一半'), depthM: fact('guideway.beamHeightM'), spanM: fact('guideway.spanM'), webHalfM: guess(0.6, '腹板没有公开尺寸，按梁顶宽 1.78 m 收进去'),
      flangeM: guess(0.35, '功能件多厚没有公开尺寸'), wrapM: guess(WRAP_M, '裙边包到梁顶以下多深没有公开尺寸，按功能件厚度加悬浮磁铁估'), clearM: guess(Math.max(gapM, 0.03), '画面上放大到 3 cm，免得两个面叠在一起闪'),
      highM: fact('guideway.beamTopAboveGroundM', ([a, b]: readonly [number, number]) => (a + b) / 2),
    },
    ...spurOf(network, read('source/maglev-spur.json') as Spur, leaf('guideway.switches'), numberOf(fact('guideway.switchLengthM')), mark(leaf('guideway.switches').sources)),
    sources,
  }
}
/** 裙边包到梁顶以下多深，推定，见 beam.wrapM */
const WRAP_M = 0.85

const limitSource = (own: Readonly<Record<string, string>> | undefined): object => { if (!own) throw new Error('缺限速来源'); const { title, publisher, url, date, accessed, scope } = own; return { title, publisher, url, date, accessed, scope } }
/** 只带这份资料用到的来源；原来就有的（如 design）不重写 */
function prefixed(sources: Readonly<Record<string, unknown>>, name: string, text: string): Readonly<Record<string, unknown>> {
  const { sources: old = {} } = read(`${name}.json`) as { readonly sources?: Readonly<Record<string, unknown>> }
  return Object.fromEntries(Object.entries(sources).filter(([id]) => text.includes(`"${id}"`) && !Object.hasOwn(old, id)))
}
type Spot = readonly [x: number, y: number]
/** 一条中线，米 */
function lineOf({ tracks, routes }: Net, id: string): Spot[] {
  const own = routes.find((route) => route.id === id)?.tracks.map((index) => unpackLine(tracks[index]?.points ?? []).map(([x, y]): Spot => [x / 100, y / 100])) ?? []
  return own.flatMap((points, i) => (i === 0 ? points : points.slice(1)))
}
/** 一点落在中线的哪一里程、离多远，行车方向右边为正 */
function footOf(line: readonly Spot[], [x, y]: Spot): { readonly m: number; readonly offM: number } {
  let alongM = 0, best = { m: 0, offM: Infinity }
  line.slice(1).forEach(([bx, by], i) => {
    const [ax, ay] = line[i] ?? [bx, by], dx = bx - ax, dy = by - ay, long = Math.hypot(dx, dy)
    if (long === 0) return
    const t = Math.max(0, Math.min(long, ((x - ax) * dx + (y - ay) * dy) / long)), offM = ((x - ax) * dy - (y - ay) * dx) / long, awayM = Math.hypot(x - ax - dx * t / long, y - ay - dy * t / long)
    if (awayM < Math.abs(best.offM)) best = { m: alongM + t, offM: awayM * (offM < 0 ? -1 : 1) }
    alongM += long
  })
  return best
}
const lengthOf = (line: readonly Spot[]): number => line.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - (line[i]?.[0] ?? x), y - (line[i]?.[1] ?? y)), 0)
/** 从头量去掉 lengthM */
function without(line: readonly Spot[], lengthM: number): Spot[] {
  let leftM = lengthM
  for (const [i, [bx, by]] of line.slice(1).entries()) {
    const [ax, ay] = line[i] ?? [bx, by], long = Math.hypot(bx - ax, by - ay)
    if (long > leftM) return [[ax + (bx - ax) * leftM / long, ay + (by - ay) * leftM / long], ...line.slice(i + 1)]
    leftM -= long
  }
  return []
}
/**
 * 进维修基地的一股和三处道岔。地图上基地那一股从往龙阳路的中线上岔出去；真的是整根钢梁弯过去，固定的梁从钢梁会动的那一头开始，所以掐掉一个道岔长。
 * 机场站后的渡线，两股各一组，会动的两头在两股中间碰上。龙阳路站前的位置没有量到，不画。
 */
function spurOf(network: Net, spur: Spur, { value }: Leaf, lengthM: number, source: string): object {
  const { toLocal } = cityProjection(network.origin), east = lineOf(network, EAST), west = lineOf(network, WEST)
  const whole = spur.ways.flatMap(({ points }, i) => points.slice(i === 0 ? 0 : 1).map(([lat, lon]): Spot => { const { x, y } = toLocal({ lat, lon }); return [x, y] })), [root] = whole, line = without(whole, lengthM), [tip] = line, first = spur.ways[0], last = spur.ways.at(-1)
  const crossing = (value as readonly { readonly atM: number | null; readonly toM: number | null }[]).find(({ atM, toM }) => atM !== null && toM !== null)
  if (!root || !tip || !first || !last || crossing?.atM == null) throw new Error('道岔的资料不全')
  const from = footOf(west, root), to = footOf(west, tip)
  if (Math.abs(from.offM) > 0.1) throw new Error(`基地那一股没有接在中线上，差 ${from.offM} m`)
  const depot = (line: readonly Spot[], isBack: boolean): object => { const [a, b] = [footOf(line, root), footOf(line, tip)].map(({ m }) => round(m, 1)); return { fromM: isBack ? b : a, toM: isBack ? a : b, reachM: round(isBack ? -to.offM : to.offM, 2), ...(isBack && { isBack }) } }
  const crossover = (isWest: boolean): object[] => {
    const full = lengthOf(isWest ? west : east), fromM = isWest ? full * (1 - ((crossing.atM ?? 0) + lengthM) / lengthOf(east)) : crossing.atM ?? 0, span = { fromM: round(fromM, 1), toM: round(fromM + lengthM, 1) }, halfM = round(Math.abs(footOf(west, [...without(east, crossing.atM ?? 0)][0] ?? root).offM) / 2, 2)
    return [{ ...span, reachM: -halfM, isBack: true }, { ...span, reachM: halfM, isMate: true }]
  }
  return {
    stationTracks: [{ station: AIRPORT, way: first.way, nodes: [first.nodes[0], last.nodes[1]], part: [0, line.length - 1], structure: 'elevated', level: 'inferred', source, note: '进维修基地的一股，不载客。中线照抄公开地图，头上掐掉一个道岔长；高低没有资料，照旁边的正线', points: packLine(line.map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)])), usedBy: [] }],
    switches: { [EAST]: [{ ...depot(east, true), isMate: true }, ...crossover(false)], [WEST]: [...crossover(true), depot(west, false)] },
  }
}

interface Aero { readonly k: number; readonly perCar: number; readonly fixed: number }
interface Magnetic { readonly a: number; readonly b: number }
interface Generator { readonly fromKmh: number; readonly toKmh: number | null; readonly newton?: number; readonly formula?: string }
/** 三项阻力的公式照资料：空气用 m/s，另两项用 km/h。发电机那条的公式写成字，认得的只有这一种，换了就报错 */
function resistanceOf({ k, perCar, fixed }: Aero, { a, b }: Magnetic, generator: readonly Generator[], cars: number, massT: number): (v: number) => number {
  const powerOf = (kmh: number): number => {
    const own = generator.find(({ fromKmh, toKmh }) => kmh >= fromKmh && (toKmh === null || kmh < toKmh))
    if (own?.newton !== undefined) return own.newton
    const found = /^3\.6\*(\d+)\/V-(\d+)$/.exec(own?.formula ?? '')
    if (!found) throw new Error(`发电机阻力的公式不认得：${own?.formula ?? '没有'}`)
    return 3.6 * Number(found[1]) / kmh - Number(found[2])
  }
  return (v) => { const kmh = v * 3.6; return (k * (perCar * cars + fixed) * v * v + cars * (a * kmh ** 0.5 + b * kmh ** 0.7) + cars * powerOf(kmh)) / (massT * 1000) }
}
/** 起步的牵引和功率不变的起点：让开到两个车速用的时间正好等于资料里的 */
function solvePull(middleMs: number, topMs: number, slowS: number, fastS: number, resistAt: (v: number) => number): { readonly startMs2: number; readonly kneeMs: number } {
  const count = 1000
  const secondsOf = (from: number, to: number, start: number, knee: number): number => {
    const step = (to - from) / count
    let sum = 0
    for (let i = 0; i < count; i++) { const v = from + (i + 0.5) * step, ms2 = start * Math.min(1, knee / v) - resistAt(v); if (ms2 <= 0) return Infinity; sum += step / ms2 }
    return sum
  }
  const halve = (low: number, high: number, isLow: (at: number) => boolean): number => { for (let i = 0; i < 40; i++) { const middle = (low + high) / 2; if (isLow(middle)) low = middle; else high = middle } return (low + high) / 2 }
  const startFor = (knee: number): number => halve(0.1, 5, (start) => secondsOf(0, middleMs, start, knee) > slowS), kneeMs = halve(20, topMs, (knee) => secondsOf(middleMs, topMs, startFor(knee), knee) > fastS)
  return { startMs2: startFor(kneeMs), kneeMs }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = `${JSON.stringify(buildMaglev(read('research/maglev.json') as Research, read('network.json') as Net), null, 1)}\n`
  if (process.argv.includes('--check')) {
    if (readFileSync(OUT, 'utf8') !== text) { console.error('maglev.json 过期，重跑 tools/maglev.ts'); process.exitCode = 1 }
  } else { writeFileSync(OUT, text); console.log(`maglev.json ${(text.length / 1000).toFixed(1)} KB`) }
}
