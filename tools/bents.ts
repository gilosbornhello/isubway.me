// 有自己桥资料的城（data/<城市>/street-style.json 的 bridges）：一排排柱子立在哪，结果写进 data/<城市>/piers.json 和 piers.md。
// 压在街上面的照那条街的真实做法，立在车道线上或者路缘里侧，见 bridges.streets；别处找最近的空地。
// 照上海画法的城见 tools/piers.ts。用法：node --import tsx tools/bents.ts [--check] [城市 …]
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { packMoves, PIER_SCHEMA, type PierSpot } from '../src/line/pier-plan.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { MetroNetwork, ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { createStreetScenes } from '../src/line/street-scenes.ts'
import type { StreetStyle } from '../src/line/street-style.ts'
import { type Bent, bentOf, gapsOf, layBridges, legsOf, legTopOf, ownBridges } from '../src/world/bridge-style.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { dressCity } from '../src/world/city-style.ts'
import { levelled, openTracks, thinned } from '../src/world/city-viaducts.ts'
import type { Deck } from '../src/world/city-geometry.ts'
import { footOf } from '../src/world/street-piers.ts'
import { nearestOn, spotOn, type Road } from '../src/world/street-net.ts'
import { turned } from '../src/world/street-side.ts'
import { createFloor, linesOf, type Floor, type Harm } from './street-floor.ts'
import { METRO_LOW_M } from '../src/world/main-rail-metro.ts'
import { readRise } from './city-rise.ts'
import { decodeAll, readStreetFiles } from './street-check.ts'

const CITIES = ['newyork', 'tokyo', 'moscow']
/** 找空地时一根柱子最多横着挪多少，每次多少；两根至少隔这么远 */
const MOST_M = 14, STEP_M = 0.5, LEAST_GAP_M = 2.4
/** 只立一根细的，从正中往外依次试 */
const ASIDES_M: readonly number[] = Array.from({ length: 13 }, (_, i) => Math.ceil(i / 2) * (i % 2 ? 0.5 : -0.5) || 0)
/** 一边的路太宽跨不过去：两根都立在另一边，离桥边最近的不超过这么远；只有窄窄一条隔离带的，正中一根。都比两边各一根难看，最后才用 */
const ONE_SIDE_M = 2.5, UNDER_M = 3, LAST_COST = 30
/** 顺着桥每次挪多少。最多挪半个排距 */
const SLIDE_M = 0.5
/** 换到别的车道线、别的站法，碰着楼，立在大路口的边角上，立在大院和停车场的小路上，各抵横着挪几米 */
const OTHER_COST = 7, BUILT_COST = 9, CORNER_COST = 14, ALLEY_COST = 22
/** 顺着桥挪一米抵横着挪几米；一串的头尾挨着别的桥，尽量不动 */
const ALONG_COST = 0.12, END_COST = 0.6
/** 省掉一排抵横着挪几米 */
const GONE_COST = 40
/** 量出过长的一跨以后最多重排几遍 */
const ROUNDS = 12
/** 没有写明最长一跨的城，按平常排距的两倍 */
const MOST_BAYS = 2
type Stand = 'lane' | 'kerb'
interface Way { readonly road: Road; readonly at: Stand; readonly kerbM: number; readonly apartM: number }
interface Option { readonly alongM: number; readonly spot: PierSpot; readonly costM: number }
const readJson = (city: string, name: string): unknown => JSON.parse(readFileSync(new URL(`../data/${city}/${name}.json`, import.meta.url), 'utf8'))

/** 一排里几根柱子能立在哪几处，各抵挪了几米。拱和桁架只在原处 */
export function optionsOf({ kind, by, ...pier }: Bent, floor: Floor, way: Way | null): Option[] {
  const { isOne, acrossM, alongM: thickM } = kind.legs, halfM = acrossM / 2, endM = Math.max(0, thickM - acrossM) / 2, isFixed = kind.lowM[0] !== kind.lowM[1] || kind.truss !== undefined || kind.isSingle === true, [l, r] = legsOf(kind, by), middle = (l + r) / 2, half = (r - l) / 2, topM = pier.y - legTopOf(kind), out: Option[] = []
  const harm = (alongM: number, asideM: number): boolean => (endM ? [-endM, 0, endM] : [0]).some((m) => ![null, 'alley'].includes(floor.harmAt(footOf(pier, alongM + m, Math.round(asideM * 10) / 10), halfM, topM)))
  // 横梁也不许从底下那条地铁的车上扫过去。只托自己一股的，正在纵梁底下那一截不算：它比纵梁低不了多少，碰着的话是两股道本来就挤
  const isTracked = (alongM: number, legs: readonly number[], isSlim = false): boolean => { const { beam: [from, to], beamM } = bentOf(kind, by, { alongM, isSlim, legs }), n = Math.ceil(to - from); return beamM > 0 && Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n)
    .some((off) => (by[1] - by[0] >= 1 || Math.abs(off) > kind.farM) && floor.isTracked(footOf(pier, alongM, off), topM - beamM, topM)) }
  const count = isFixed ? 0 : Math.floor(kind.everyM * 0.5 / SLIDE_M)
  for (let k = -count; k <= count; k++) {
    const alongM = k * SLIDE_M, built = (legs: readonly number[]): number => legs.reduce((sum, off) => { const at = footOf(pier, alongM, off); return sum + (floor.isBuilt(at) ? BUILT_COST : 0) + (floor.isCorner(at, halfM) ? CORNER_COST : 0) + (floor.harmAt(at, halfM, topM) === 'alley' ? ALLEY_COST : 0) }, 0)
    let best: Option | null = null
    const see = (legs: readonly number[], costM: number): void => { if (isTracked(alongM, legs)) return; const all = costM + built(legs); if (!best || all < best.costM) best = { alongM, costM: all, spot: { alongM, isSlim: false, legs: legs.map((v) => Math.round(v * 10) / 10) } } }
    const own = way && targetsOf(footOf(pier, alongM, 0), pier.turnRad, way)
    if (own) for (const left of own.left) for (const right of own.right) { const legs = [left.off, right.off] as const; if (legs[0] < middle - 0.5 && legs[1] > middle + 0.5 && legs.every((off) => !harm(alongM, off))) see(legs, left.cost + right.cost) }
    // 照街的做法立得下就不再找别处；找空地慢，隔两步找一次
    if ((!own || !best || (best as Option).costM >= OTHER_COST) && k % 2 === 0) {
      const more = own ? OTHER_COST : 0
      const near = (from: number, side: -1 | 1, inM: number): number | null => { for (let d = 0; d <= MOST_M; d += STEP_M) { if (!harm(alongM, from + side * d)) return from + side * d; if (d <= inM && !harm(alongM, from - side * d)) return from - side * d } return null }
      if (isOne) { const under = [0, 0.5, -0.5, 1, -1, 1.5, -1.5].find((d) => !harm(alongM, l + d)); if (under !== undefined) see([l + under], Math.abs(under) + more) }
      if (!isOne || !best) {
        const a = near(l, -1, half - LEAST_GAP_M / 2), b = near(r, 1, half - LEAST_GAP_M / 2)
        if (a !== null && b !== null) see([a, b], Math.abs(a - l) + Math.abs(b - r) + more + (isOne ? 6 : 0))
        else if (!isOne) {
          const offs = Array.from({ length: 41 }, (_, i) => (i - 20) * STEP_M).sort((p, q) => Math.abs(p) - Math.abs(q))
          const side = offs.find((d) => d !== 0 && Math.abs(d) <= half + ONE_SIDE_M && [0, LEAST_GAP_M].every((plus) => !harm(alongM, middle + d + Math.sign(d) * plus))), under = offs.find((d) => Math.abs(d) <= UNDER_M && !harm(alongM, middle + d))
          if (side !== undefined) see([side, side + Math.sign(side) * LEAST_GAP_M].map((d) => middle + d).sort((p, q) => p - q), LAST_COST + Math.abs(side) + more)
          else if (under !== undefined) see([middle + under], LAST_COST + 6 + Math.abs(under) + more)
        }
      }
    }
    // 紧挨着低得多的一股，两根柱子怎么放横梁都会碰着它的车：只立一根，托梁收窄。一排要托几股的不行
    if (!best && by[1] - by[0] < 1) { const off = ASIDES_M.find((m) => !harm(alongM, m) && !isTracked(alongM, m ? [m] : [], true)); if (off !== undefined) best = { alongM, costM: LAST_COST + Math.abs(off) + built([off]), spot: { alongM, isSlim: true, legs: off ? [off] : [] } } }
    if (best) out.push(best)
  }
  return out
}
/** 照这条街的做法，左右两根各能站哪几条线。cost 是离该站的那条差多少 */
function targetsOf(p: Flat, turnRad: number, { road, at, kerbM, apartM }: Way): { readonly left: Target[]; readonly right: Target[] } {
  const own = turned({ x: p.x, z: p.z }), m = nearestOn(road, own), n = { x: -Math.sin(turnRad), z: Math.cos(turnRad) }, all: Target[] = []
  const put = (offM: number, cost: number): void => { const q = turned(spotOn(road, m, offM)); all.push({ off: (q.x - p.x) * n.x + (q.z - p.z) * n.z, cost }) }
  for (const line of linesOf(road)) put(line, (at === 'lane' ? 0 : OTHER_COST) + Math.abs(Math.abs(line) - apartM / 2))
  for (const side of [-1, 1]) put(side * (road.halfM + kerbM), at === 'kerb' ? 0 : OTHER_COST)
  // 街歪着或者桥偏在一边时也照街分左右
  const middle = spotOn(road, m), centre = (turned({ x: middle.x, z: middle.z }).x - p.x) * n.x + (turned({ x: middle.x, z: middle.z }).z - p.z) * n.z
  return { left: all.filter(({ off }) => off < centre), right: all.filter(({ off }) => off > centre) }
}
interface Flat { readonly x: number; readonly z: number }
interface Target { readonly off: number; readonly cost: number }

/** 每跨越匀越好；超过 mostM 的非到没办法不用 */
const spanCost = (gapM: number, everyM: number, mostM: number): number => 0.02 * (gapM - everyM) ** 2 + (gapM < everyM * 0.45 ? 200 : 0) + (gapM > mostM ? 1000 + (gapM - mostM) * 60 : 0)
/** 一串相接的几排一起排：哪排立在哪处，哪排省掉。返回每排选中的一处，null 是省掉 */
function settle(chain: readonly { readonly at: number; readonly everyM: number; readonly options: readonly Option[] }[], mostOf: (everyM: number) => number): (Option | null)[] {
  interface Node { readonly i: number; readonly own: Option; readonly at: number; readonly cost: number; readonly from: Node | null }
  const rows: Node[][] = []
  for (const [i, { at, everyM, options }] of chain.entries()) {
    const mostM = mostOf(everyM)
    rows.push(options.map((own) => {
      const m = at + own.alongM
      // 前面全省掉的，照第一排该在的地方算这一跨
      let cost = i === 0 ? 0 : i * GONE_COST + spanCost(m - (chain[0]?.at ?? 0) + everyM, everyM, mostM), from: Node | null = null
      for (let back = 1; back <= i && (back <= 12 || !from); back++) for (const node of rows[i - back] ?? []) { const all = node.cost + (back - 1) * GONE_COST + spanCost(m - node.at, everyM, mostM); if (all < cost) { cost = all; from = node } }
      return { i, own, at: m, cost: cost + own.costM + Math.abs(own.alongM) * (i === 0 || i === chain.length - 1 ? END_COST : ALONG_COST), from }
    }))
  }
  const out: (Option | null)[] = chain.map(() => null), last = chain.at(-1)?.at ?? 0, everyM = chain.at(-1)?.everyM ?? 1, mostM = mostOf(everyM)
  let best: Node | null = null, bestCost = Infinity
  // 末尾连着十几排都没处立的，从还立得下的那一排往前接
  for (const row of rows.slice(Math.min(-12, rows.reduce((last, own, i) => (own.length ? i : last), 0) - rows.length))) for (const node of row) { const all = node.cost + (node.i === chain.length - 1 ? 0 : (chain.length - 1 - node.i) * GONE_COST + spanCost(last - node.at + everyM, everyM, mostM)); if (all < bestCost) { best = node; bestCost = all } }
  for (let node = best; node; node = node.from) out[node.i] = node.own
  return out
}

/** 这一排和前一排之间照几米一跨排。大梁只有它自己那一孔照大的 */
const bayOf = (own: Bent | undefined, last: Bent | undefined): number => (own?.kind.isSingle && last && !last.kind.isSingle ? last.kind.everyM : own?.kind.everyM ?? 1)
export interface StreetRow { readonly street: string; readonly line: string; readonly at: Stand | null; readonly level: string; readonly source: string; readonly note: string; bents: number; lane: number; kerb: number; else: number; gone: number; widthM: number }
type Before = Record<Harm, number>
export function planBents(city: string) {
  const network = readJson(city, 'network') as MetroNetwork, style = readJson(city, 'street-style') as StreetStyle, { bridges } = style, problems: string[] = [] // 格式由各自的用例查
  if (!bridges) throw new Error(`${city} 没有自己的桥`)
  const { roadSide } = readJson(city, 'pack') as { readonly roadSide: { readonly value: 'left' | 'right' } } // 同上
  const tiles = decodeAll(readStreetFiles(fileURLToPath(new URL(`../data/${city}/streets`, import.meta.url))), problems), shanghai = readJson('shanghai', 'network') as ShanghaiNetwork // 同上
  if (problems.length) throw new Error(problems.join('\n'))
  const [kind] = createStreetScenes(shanghai).kinds
  if (!kind) throw new Error('没有街景')
  dressCity(style, roadSide.value)
  layBridges(bridges, network)
  const heights = createTrackHeights(network, readRise(city)), sunk = openTracks(network, heights, METRO_LOW_M), work = ownBridges(levelled(openTracks(network, heights)), thinned, sunk)
  let step = work.next()
  while (!step.done) step = work.next()
  layBridges(undefined, network)
  const bents = step.value?.bents ?? [], floor = createFloor(tiles, bents, kind, sunk), lineAt = linesNear(network), { streets } = bridges
  const names = bents.map((bent) => { const at = footOf(bent, 0, (bent.by[0] + bent.by[1]) / 2), road = floor.streetAt(at, bent.turnRad); return { road, line: lineAt(at) } })
  const rowOf = (street: string, line: string) => streets?.rows.find((row) => row.street === street && row.lines.includes(line)) ?? null
  const wayOf = (i: number): Way | null => {
    const { road, line } = names[i] ?? {}
    if (!road || !streets || !line) return null
    const { leastM, kerbM, apartM } = streets
    return { road, kerbM, apartM, at: rowOf(road.name ?? '', line)?.at ?? (road.halfM * 2 >= leastM ? 'lane' : 'kerb') }
  }
  const far = new Map<number, PierSpot | null>(), gaps = new Map<number, Map<number, null>>(), before: Before = { lane: 0, parked: 0, zebra: 0, cross: 0, rail: 0, metro: 0, kerb: 0, alley: 0 }, after: Before = { ...before }
  const harmOf = (bent: Bent, spot?: PierSpot): Harm | null => { for (const off of bentOf(bent.kind, bent.by, spot).legs) { const harm = floor.harmAt(footOf(bent, spot?.alongM ?? 0, off), bent.kind.legs.acrossM / 2, bent.y - legTopOf(bent.kind)); if (harm) return harm } return null }
  const rows = new Map<string, StreetRow>(), lines = new Map<string, { bents: number; gone: number }>()
  let along = 0, aside = 0, gone = 0, widestM = 0, first = 0
  const mostOf = (everyM: number): number => streets?.mostM ?? everyM * MOST_BAYS, chains: { readonly i: number; readonly at: number; readonly everyM: number; readonly options: Option[] }[][] = []
  while (first < bents.length) {
    // 首尾相接、同一种桥的几排是一串
    const chain = [{ i: first, at: 0 }]
    for (let i = first + 1; i < bents.length; i++) {
      const a = bents[i - 1], b = bents[i], gapM = a && b ? Math.hypot(a.x - b.x, a.z - b.z) : Infinity
      if (!a || !b || a.kind !== b.kind && (a.kind.truss || b.kind.truss) || gapM > Math.max(a.kind.everyM, b.kind.everyM) * 2.2 && !a.kind.truss || Math.cos(a.turnRad - b.turnRad) < 0.7) break
      chain.push({ i, at: (chain.at(-1)?.at ?? 0) + gapM })
    }
    chains.push(chain.map(({ i, at }) => ({ i, at, everyM: bayOf(bents[i], bents[i - 1]), options: optionsOf(bents[i] as Bent, floor, wayOf(i)) }))) // chain 里都是现成的序号
    first += chain.length
  }
  // 桁架两孔之间不能没有墩，放不下也照原样立
  const spotAt = (bent: Bent, own: Option | null): PierSpot | null | undefined => (own ? (own.costM === 0 && !own.alongM && !harmOf(bent) ? undefined : own.spot) : bent.kind.truss ? undefined : null)
  const nameOf = (own: Bent['kind']): string => Object.entries(bridges.kinds).find(([, k]) => k === own)?.[0] ?? ''
  const stuck = chains.flat().filter(({ options }) => options.length === 0).flatMap(({ i }) => bents[i] ?? [])
  let picked: (Option | null)[][] = [], spans: DeckSpan[] = []
  // 并排的几条轨有的跳过中间一排，光看相邻两排量不出那一跨。排完沿桥面量，过长的把两头往里收，再排
  const limits = new Map<number, { readonly side: number; readonly leastM: number }[]>()
  for (let round = 0; round < ROUNDS; round++) {
    picked = chains.map((chain) => settle(chain.map((row) => ({ ...row, options: row.options.filter(({ alongM }) => (limits.get(row.i) ?? []).every(({ side, leastM }) => alongM * side >= leastM)) })), mostOf))
    far.clear()
    const at = new Map<number, number>()
    chains.forEach((chain, n) => chain.forEach(({ i }, k) => { const bent = bents[i], own = picked[n]?.[k] ?? null, spot = bent && spotAt(bent, own); at.set(i, own?.alongM ?? 0); if (spot !== undefined) far.set(i, spot) }))
    // 大梁两边立着的那两片也在桥面里，薄薄的，不走车，不量
    spans = deckSpans((step.value?.decks ?? []).filter(({ halfM }) => halfM > 0.5), bents, far, lineAt, nameOf)
    const over = spans.filter(({ ends: [a, b], longM }) => { const from = bents[a ?? -1], to = bents[b ?? -1]; return from && to && [from, to].every(({ kind: own }) => own.lowM[0] === own.lowM[1]) && longM > mostOf(Math.max(from.kind.everyM, to.kind.everyM)) })
    if (!over.length) break
    for (const { ends: [a, b], longM } of over) {
      if (a === null || b === null) continue
      // 中间那排哪儿都立不下，两头再怎么收也短不下来，不逼
      const from = bents[a] as Bent, to = bents[b] as Bent, middle = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 } // 上面刚查过
      if (stuck.some((own) => Math.abs(own.y - from.y) < 3 && Math.hypot(own.x - middle.x, own.z - middle.z) < longM / 2)) continue
      const inward = (i: number, j: number): { readonly i: number; readonly side: number; readonly outM: number } => { const own = bents[i] as Bent, to = bents[j] as Bent, side = Math.sign((to.x - own.x) * Math.cos(own.turnRad) + (to.z - own.z) * Math.sin(own.turnRad)); return { i, side, outM: -(at.get(i) ?? 0) * side } } // ends 里都是现成的序号
      // 往外挪得多的那一头往里收
      const [end] = [inward(a, b), inward(b, a)].sort((p, q) => q.outM - p.outM)
      if (end) limits.set(end.i, [...(limits.get(end.i) ?? []), { side: end.side, leastM: -end.outM + Math.ceil((longM - mostOf(bents[end.i]?.kind.everyM ?? 1)) / SLIDE_M) * SLIDE_M }])
    }
  }
  for (const [n, chain] of chains.entries()) {
    const chosen = picked[n] ?? []
    chain.forEach(({ i }, k) => {
      const bent = bents[i], { road, line = '?' } = names[i] ?? {}, own = chosen[k] ?? null
      if (!bent) return
      const was = harmOf(bent), spot = spotAt(bent, own)
      if (was) before[was]++
      const name = road?.name ?? (road ? '没有名字的街' : '街以外'), key = `${line}|${name}`, listed = rowOf(name, line), way = wayOf(i), lineRow = lines.get(line) ?? { bents: 0, gone: 0 }
      const row = rows.get(key) ?? { street: name, line, at: way?.at ?? null, level: listed?.level ?? 'inferred', source: listed?.source ?? (way ? streets?.source ?? '' : ''), note: listed?.note ?? (way ? '没有查到，照论文的规则按街宽推' : '找最近的空地'), bents: 0, lane: 0, kerb: 0, else: 0, gone: 0, widthM: road ? road.halfM * 2 : 0 }
      rows.set(key, row); lines.set(line, lineRow)
      row.bents++; lineRow.bents++
      if (spot === null) { gone++; row.gone++; lineRow.gone++; if (bent.span !== undefined) gaps.set(bent.span, (gaps.get(bent.span) ?? new Map<number, null>()).set(bent.bent, null)); return }
      const now = harmOf(bent, spot), { legs, beam } = bentOf(bent.kind, bent.by, spot)
      if (now) after[now]++
      if (spot?.alongM) along++
      else if (spot) aside++
      widestM = Math.max(widestM, beam[1] - beam[0])
      if (!road) { row.else++; return }
      for (const off of legs) { const p = footOf(bent, spot?.alongM ?? 0, off), q = turned({ x: p.x, z: p.z }), m = nearestOn(road, q), c = spotOn(road, m), inM = road.halfM - Math.hypot(c.x - q.x, c.z - q.z); if (inM > 0) row.lane++; else if (inM > -1) row.kerb++; else row.else++ }
    })
  }
  dressCity(null)
  const near = Object.fromEntries([...gaps].map(([span, own]) => [gapsOf(span), packMoves(new Map([...own].sort(([a], [b]) => a - b)))]))
  // 每条线、每种桥各记最长的一跨
  const longest = new Map<string, DeckSpan>()
  for (const own of spans) { const key = `${own.line}|${own.kind}`; if (own.longM > (longest.get(key)?.longM ?? 0)) longest.set(key, own) }
  const mostM: Record<string, number> = {}
  for (const { kind: name, longM } of longest.values()) mostM[name] = Math.max(mostM[name] ?? 0, Math.round(longM * 10) / 10)
  const tally = { bents: bents.length, before, after, aside, along, gone, mostM, widestM }
  return { pack: { schema: PIER_SCHEMA, attribution: '© OpenStreetMap contributors', license: 'ODbL 1.0', far: packMoves(far), near }, tally, bents, floor, rows: [...rows.values()], lines, longest, spans, style }
}
export interface DeckSpan extends Flat { readonly y: number; readonly longM: number; readonly line: string; readonly kind: string; /** 桥到这里为止，另一头是桥台或者接着别的桥 */ readonly isEnd: boolean; /** 两头各是第几排 */ readonly ends: readonly [number | null, number | null] }
/** 沿每条桥面走，相邻两道横梁隔多远。桁架的孔写在资料里，不算 */
function deckSpans(decks: readonly Deck[], bents: readonly Bent[], far: ReadonlyMap<number, PierSpot | null>, lineAt: (at: Flat) => string, nameOf: (kind: Bent['kind']) => string): DeckSpan[] {
  const cells = new Map<string, { readonly i: number; readonly bent: Bent; readonly at: Flat; readonly beam: readonly [number, number] }[]>(), CELL_M = 30, key = (x: number, z: number) => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`, out: DeckSpan[] = []
  bents.forEach((bent, i) => { const spot = far.get(i); if (spot === null) return; const { beam } = bentOf(bent.kind, bent.by, spot), at = footOf(bent, spot?.alongM ?? 0, 0); for (const k of new Set([beam[0], 0, beam[1]].map((off) => { const p = footOf(bent, spot?.alongM ?? 0, off); return key(p.x, p.z) }))) { const list = cells.get(k), own = { i, bent, at, beam }; if (list) list.push(own); else cells.set(k, [own]) } })
  for (const { points } of decks) {
    let wentM = 0, lastM: number | null = null, lastI: number | null = null, isTruss = false, kind = ''
    const [start] = points
    const close = (p: Flat & { readonly y: number }, isEnd: boolean, i: number | null): void => { const longM = wentM - (lastM ?? 0); if (longM > 3 && !isTruss) out.push({ x: p.x, y: p.y, z: p.z, longM, line: lineAt(p), kind, isEnd: isEnd || lastM === null, ends: [lastI, i] }) }
    points.forEach((b, i) => {
      const a = points[i - 1]
      if (!a) return
      const longM = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(longM / 0.5) || 1, step = longM / n
      for (let k = 1; k <= n; k++) {
        const t = k / n, p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }
        wentM += step
        for (let u = -1; u < 2; u++) for (let v = -1; v < 2; v++) for (const { i: own, bent, at, beam } of cells.get(key(p.x + u * CELL_M, p.z + v * CELL_M)) ?? []) {
          const dx = p.x - at.x, dz = p.z - at.z, along = dx * Math.cos(bent.turnRad) + dz * Math.sin(bent.turnRad), off = dz * Math.cos(bent.turnRad) - dx * Math.sin(bent.turnRad)
          if (Math.abs(along) > 0.3 || off < beam[0] - 1 || off > beam[1] + 1 || Math.abs(bent.y - p.y) > 3) continue
          isTruss = bent.kind.truss !== undefined; kind = nameOf(bent.kind)
          if (lastM === null || wentM - lastM > 1) close(p, false, own)
          lastM = wentM; lastI = own
        }
      }
    })
    const end = points.at(-1)
    if (start && end) close(end, true, null)
  }
  return out
}
/** 一处离哪条线最近 */
function linesNear(network: MetroNetwork): (at: Flat) => string {
  const cells = new Map<string, (Flat & { readonly line: string })[]>(), routes = createShanghaiRoutes(network), CELL_M = 40
  for (const { id, line } of network.routes) { const route = routes.route(id); for (let m = 0; m < route.lengthM; m += 15) { const { x, z } = route.poseAt(m), key = `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`, list = cells.get(key); if (list) list.push({ x, z, line }); else cells.set(key, [{ x, z, line }]) } }
  return ({ x, z }) => {
    let best = '?', bestM = 40
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const own of cells.get(`${Math.floor(x / CELL_M) + i},${Math.floor(z / CELL_M) + j}`) ?? []) { const m = Math.hypot(own.x - x, own.z - z); if (m < bestM - 0.01) { best = own.line; bestM = m } }
    return best
  }
}

/** 各城的桥种类用在说明里的叫法 */
const NAMES: Readonly<Record<string, string>> = { steel: '钢板梁', cased: '钢架包混凝土', arch: '混凝土拱', frame: '混凝土框架', truss: '桁架', beam: '混凝土梁', girder: '大跨钢梁', butovo: '箱梁', '': '桥头一小段，中间没有柱子' }
const AT = { lane: '车道线上', kerb: '路缘里侧' } as const, LEVEL: Readonly<Record<string, string>> = { public: '公开', inferred: '推定' }
const docOf = ({ tally: { bents, before, after, aside, along, gone, mostM, widestM }, rows, lines, longest, style }: ReturnType<typeof planBents>): string => {
  const { streets, kinds } = style.bridges ?? { kinds: {} }, { sources } = style as unknown as { readonly sources: Readonly<Record<string, { readonly title: string }>> }, titleOf = (id: string): string => sources[id]?.title ?? id // 格式由各自的用例查
  const told = (own: Before): string => `${own.lane} | ${own.parked} | ${own.zebra} | ${own.cross} | ${own.rail} | ${own.metro} | ${own.kerb} | ${own.alley}`
  return `# 高架的柱子立在哪

© OpenStreetMap contributors，ODbL 1.0。由 \`tools/bents.ts\` 生成，街道、线网、桥的资料或规则改了就重跑它。

- **一排排的位置是推定**：每一排实际立在哪里没有逐排查。先照 \`street-style.json\` 里那种桥的排距排，再照下面的规则落脚。
- **不碍着什么**：车走的线两边各 1.3 m（公交车半宽）、停着的车、斑马线、路口中间、国铁股道中线两侧各 2.44 m，桥从另一条地铁上面过的，底下那条也照这么宽让（推定）。又大又斜的路口，离中心 9 m 以外、没有车经过的边角可以立；交通局的资料里，默特尔大道与百老汇路口的柱子就立在路口里。另外不骑在路缘上；大院、编组场和停车场里的小路没有画车流，实在没有别处才立。
${streets ? `- **压在街上面的，照那条街的真实做法**：车道线上，或者路缘里侧的人行道边上，左右各一根。${streets.note}。` : '- **这座城没有查到高架顺着街走、柱子立在车行道里的地方**：桥中线正下方没有顺着走的街，碍着的都是横穿的路。'}
- **立不下怎么办**：整排顺着桥挪，最多挪半个排距；再不行换同一条街上的另一种站法；还不行找最近的空地；最后才省掉这一排。一串几排放在一起排，跨度尽量匀。${streets ? `最长一跨不过 ${streets.mostM} m（推定）。` : `这座城没有查到最长能跨多少，按平常排距的两倍（${Object.values(kinds).filter(({ truss, isSingle }) => !truss && !isSingle).map(({ everyM }) => `${everyM * MOST_BAYS} m`).join('、')}）推${Object.values(kinds).some(({ isSingle }) => isSingle) ? '；只跨一孔的大梁照资料里写明的那一段' : ''}。`}轨道、桥面、车站都不动。

| | 车走的线 | 停着的车 | 斑马线 | 路口中间 | 国铁 | 底下的地铁 | 骑着路缘 | 小路 |
|---|---|---|---|---|---|---|---|---|
| 照排距硬排 | ${told(before)} |
| 现在 | ${told(after)} |

共 ${bents} 排：只横着挪 ${aside}，顺着桥挪 ${along}，省掉 ${gone}；最长一跨 ${Object.entries(mostM).map(([name, m]) => `${NAMES[name] ?? name} ${m.toFixed(1)} m`).join('、')}，最宽的横梁 ${widestM.toFixed(1)} m。

## 每条线

最长一跨是沿着画出来的桥面一步步量的，桁架的孔照公开资料、不算在里面。柱子由并排的几条线合用时，记在最近的那条线上。

| 线 | 几排 | 省掉 | 哪种桥 | 最长一跨 | 在哪 |
|---|---|---|---|---|---|
${[...longest.values()].filter(({ line }) => line !== '?').sort((a, b) => a.line.localeCompare(b.line) || a.kind.localeCompare(b.kind)).map(({ line, kind, longM, x, z }) => { const own = lines.get(line); return `| ${line} | ${own?.bents ?? 0} | ${own?.gone ?? 0} | ${NAMES[kind] ?? kind} | ${longM.toFixed(1)} m | （${Math.round(x)}, ${Math.round(z)}） |` }).join('\n')}
${streets ? `
## 每条街

“车道线上”“路缘里侧”两栏是现在各有几根柱子；街宽是画面用的，不是实测。

| 线 | 街 | 街宽 | 该立在 | 等级 | 来源 | 怎么来的 | 几排 | 车道线上 | 路缘里侧 | 别处 |
|---|---|---|---|---|---|---|---|---|---|---|
${rows.filter(({ at, bents: count }) => at && count >= 3).sort((a, b) => a.line.localeCompare(b.line) || b.bents - a.bents).map((own) => `| ${own.line} | ${own.street} | ${own.widthM.toFixed(1)} m | ${own.at ? AT[own.at] : ''} | ${LEVEL[own.level] ?? own.level} | ${titleOf(own.source)} | ${own.note} | ${own.bents} | ${own.lane} | ${own.kerb} | ${own.else} |`).join('\n')}
` : ''}
\`piers.json\` 的格式见 \`src/line/pier-plan.ts\`：\`far\` 的键是第几排；\`near\` 只记写明的第几段拱空了第几排。
`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const named = process.argv.slice(2).filter((own) => !own.startsWith('--')), isCheck = process.argv.includes('--check')
  for (const city of named.length ? named : CITIES) {
    const plan = planBents(city), { pack, tally } = plan, text = `${JSON.stringify(pack).replaceAll('],"', '],\n"')}\n`
    console.log(city, JSON.stringify(tally), JSON.stringify(pack.near), `${(text.length / 1024).toFixed(0)} KB`)
    for (const [name, own] of [['piers.json', text], ['piers.md', docOf(plan)]] as const) {
      const file = new URL(`../data/${city}/${name}`, import.meta.url)
      if (!isCheck) writeFileSync(file, own)
      else if (!existsSync(file) || readFileSync(file, 'utf8') !== own) throw new Error(`${city} 的 ${name} 和重算的不一样，重跑 tools/bents.ts`)
    }
  }
}
