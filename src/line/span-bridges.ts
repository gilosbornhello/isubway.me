import { cityRaw } from './city-facts.ts'
import { unpackDecks, type RoadDeckPoint } from './road-decks.ts'

// 过江大桥：轨面高低、公路桥面和桥的样子都从 data/<城市>/source/supplements/river-bridges.json 一份出，见 tools/span-bridges.ts。

interface Flat { readonly x: number; readonly z: number }
/** x 东、z 南，m */
type Spot = readonly [x: number, z: number]
/** 样子。off 是离桥中线横着多远，向右为正；轨面以下是负的。单位 m */
export interface SpanShape {
  readonly topM: number; /** 每根塔柱脚下、塔顶的 off */ readonly legs: readonly (readonly [low: number, high: number])[]; /** 塔柱顺着桥多厚：脚下、塔顶 */ readonly alongM: readonly [number, number]; readonly acrossM: number
  /** 塔柱是一前一后两根细柱拉着斜撑 */ readonly isOpen: boolean; readonly levels: number; /** 水里的石墩：顺桥、横桥、高 */ readonly pier: readonly [number, number, number]; readonly piers: number; /** 塔顶圆球的半径 */ readonly balls?: number
  readonly trusses: readonly number[]; /** 桁架的底和顶离轨面多高 */ readonly trussM: readonly [number, number]; readonly panelM: number; readonly posts: boolean
  readonly cables: readonly number[]; readonly cableM: number; /** 主缆在江心离轨面多高 */ readonly lowM: number; readonly sideHung: boolean; /** 边跨中间的桥架 */ readonly midTowers: readonly number[]
  /** 石头砌的塔，开两个尖拱门洞：起拱、拱尖的高度，半宽，洞中线的 off。legs 写整座塔两边的 off */ readonly arches?: readonly [springM: number, apexM: number, halfM: number, off: number]
  /** 从塔顶斜拉到桥面的索：一边几根，最远拉到多远 */ readonly stays?: readonly [count: number, reachM: number]; /** 桁架中间架起来的步道：半宽、离路面多高 */ readonly walk?: readonly [halfM: number, upM: number]
  /** 石砌的引桥，从哪到哪、半宽。横街处空开 */ readonly walls?: readonly (readonly [number, number, number])[]
  readonly floorHalfM: number; readonly ink: string; /** 锚碇从哪到哪、半宽 */ readonly anchors: readonly (readonly [number, number, number])[]
}
type Range2 = readonly [number, number]
/** 两层的拱桥：下层是站，上层走车。springs 是拱脚顺着桥的位置，其余高低 deckM、beamM 从轨面算起，footM、crownM 从地面算起 */
export interface SpanArch { readonly held: Range2; readonly springs: readonly number[]; readonly footM: number; readonly crownM: number; readonly ribAtM: number; readonly postAtM: number; /** 柱子从哪到哪、隔多远 */ readonly posts: readonly [number, number, number]; readonly deckHalfM: number; readonly deckM: Range2; readonly beamM: Range2; /** 岸上托着下层的几排墩 */ readonly feet: readonly number[]; readonly ink: string }
/** 示意的山坡：前沿从 from 起，face 是洞口，往后到 to 落回地面。halfM 以内是平的一条，路在上面，两边 sideM 里落下去；overM 是山顶比轨面高多少 */
export interface SpanHill { readonly from: number; readonly face: number; readonly to: number; readonly halfM: number; readonly sideM: number; readonly overM: number; /** 河岸斜着过来，前沿往右每米退多少 */ readonly skew: number }
export interface SpanRail { readonly from: Spot; readonly to: Spot; readonly gradePermille: number; readonly crestHalfM: number; /** 写了就照这一串 [顺着桥多少米, 高] 走，点与点之间是直的，两头之外取端点的高 */ readonly line?: readonly Spot[]; /** 坡挪到洞里去的桥：桥头那一段写着地下的股道也照这里的高低 */ readonly isIntoTunnel?: boolean }
export interface SpanBridge { readonly id: string; readonly name: string; readonly at: Spot; readonly axisDeg: number; readonly centreM: number; /** 不载股道的公路桥，rail 是路面 */ readonly noTrack?: boolean; readonly rail: SpanRail; readonly towers?: { readonly at: readonly [number, number] }; readonly shape?: SpanShape; readonly arch?: SpanArch; readonly hill?: SpanHill; /** 洞里的股道：[顺桥, 横桥] 一串 */ readonly holes?: { readonly at: readonly (readonly Spot[])[] }; /** 引桥底下有横街的几截，不落柱子：顺着桥从哪到哪 */ readonly gaps?: readonly (readonly [number, number])[] }
export interface SpanPack { readonly schema: string; readonly bridges: readonly SpanBridge[]; /** 画在桥上、地面上不再画的路 */ readonly drop: readonly number[]; readonly lines: readonly (readonly number[])[] }

/** 离桥中线这么远以内的股道算在桥上 */
export const SPAN_HALF_M = 24
/** 轨面多高：两头照坡度往中间爬，碰头的地方抹圆 */
export function railOn({ from: [a, low], to: [b, high], gradePermille, crestHalfM, line }: SpanRail, s: number): number {
  if (line) { const k = line.findIndex(([at]) => at >= s), [q, y] = line.at(k) ?? [0, 0], [p, x] = line[k - 1] ?? [q, y]; return k > 0 ? x + (y - x) * (s - p) / (q - p) : y }
  const grade = gradePermille / 1000, top = (a + b) / 2 + (high - low) / grade / 2, away = Math.abs(s - top), peakM = low + (top - a) * grade
  return peakM - grade * (away < crestHalfM ? (away ** 2 / crestHalfM + crestHalfM) / 2 : away)
}
/** 一点在桥上的哪里：顺着桥、横着桥，m */
export function onSpan({ at: [cx, cz], axisDeg, centreM }: Pick<SpanBridge, 'at' | 'axisDeg' | 'centreM'>, { x, z }: Flat): { readonly s: number; readonly off: number } {
  const turn = axisDeg * Math.PI / 180, c = Math.cos(turn), n = Math.sin(turn), dx = x - cx, dz = z - cz
  return { s: dx * c + dz * n, off: dz * c - dx * n - centreM }
}

let read: { readonly raw: unknown; readonly pack: SpanPack; readonly drop: ReadonlySet<number>; readonly decks: readonly (readonly RoadDeckPoint[])[] } | null = null
function own(): NonNullable<typeof read> {
  const raw = cityRaw('span-bridges')
  if (read?.raw !== raw || !read) { const pack = raw as SpanPack | undefined ?? { schema: '', bridges: [], drop: [], lines: [] }; read = { raw, pack, drop: new Set(pack.drop), decks: unpackDecks(pack) } } // 格式由 span-bridges.test.ts 查
  return read
}
export const spanBridges = (): readonly SpanBridge[] => own().pack.bridges
export const spanDecks = (): RoadDeckPoint[][] => own().decks.map((line) => [...line])
export const isOnSpanRoad = (id: number): boolean => own().drop.has(id)
const isAlong = (p: Flat, rangesOf: (bridge: SpanBridge) => readonly (readonly [number, number])[]): boolean => spanBridges().some((bridge) => { const { s, off } = onSpan(bridge, p); return Math.abs(off) < SPAN_HALF_M && rangesOf(bridge).some(([from, to]) => s > from && s < to) })
/** 两座锚碇之间：桥自己托着，不立普通的柱子 */
export const isHeld = (p: Flat): boolean => isAlong(p, (bridge) => [heldOf(bridge)])
/** 桥自己托着的一段，顺着桥从哪到哪 */
export function heldOf({ shape, arch }: SpanBridge): Range2 { const ends = shape?.anchors.flatMap(([from, to]) => [from, to]) ?? arch?.held ?? [0, 0]; return [Math.min(...ends), Math.max(...ends)] }
const smooth = (t: number): number => { const u = Math.max(0, Math.min(1, t)); return u * u * (3 - 2 * u) }
/** 山坡在这里多高。isFace 是洞口墙外那一侧，桥底下的一条空着 */
export function hillOn({ rail, hill }: SpanBridge, s: number, off: number): number {
  if (!hill || s < hill.from || s > hill.to) return 0
  const { from, face, to, halfM, sideM, overM, skew } = hill, away = Math.abs(off) - halfM
  if (away < 0 && s < face) return 0
  const topM = Math.max(0, Math.min(railOn(rail, Math.max(face, s)) + overM, (to - s) * 0.06 - 0.6)), wide = Math.min(sideM, 40 + 24 * smooth((s - face) / 60), 12 + (to - s) * 0.3), t = Math.max(0, away / wide)
  // 山沟深浅不一，才不像一条堤
  return topM * smooth((s - skew * Math.max(0, off - halfM) - from) / (face - from)) * (1 - smooth(t)) * (1 - 0.35 * Math.min(1, 3 * t) * (0.5 + 0.3 * Math.sin(s / 13 + off / 9) + 0.2 * Math.sin(s / 6 - off / 15)))
}
/** 树长在山坡上的，从多高长起 */
export const hillAt = (p: Flat): number => spanBridges().reduce((y, bridge) => { if (!bridge.hill) return y; const { s, off } = onSpan(bridge, p); return Math.max(y, hillOn(bridge, s, off)) }, 0)
/** 公路引桥跨着横街的一截，柱子会落在路口里；石砌的一截用不着柱子 */
export const isGap = (p: Flat): boolean => isAlong(p, ({ gaps = [], shape }) => [...gaps, ...shape?.walls?.map(([from, to]) => [from, to] as const) ?? []])
