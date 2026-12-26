// 两个线路关系接成一条直通的走法。只接公开资料写明一趟车到底的，接不上就报错，不自动补线。
import type { CityJoin } from '../src/line/city-pack.ts'

export interface JoinMember { readonly type: string; readonly ref: number; readonly role: string }
export interface JoinRelation { readonly id: number; readonly tags: Readonly<Record<string, string>>; readonly members: readonly JoinMember[] }
export interface JoinWorld { readonly nameOf: (node: number) => string | undefined; readonly nodesOf: (way: number) => readonly number[]; readonly placeOf: (node: number) => { readonly lat: number; readonly lon: number } }

/** 接点两段轨道的头尾最多差这么远，和朝向最多差这么多 */
export const JOIN_GAP_M = 1, JOIN_TURN_DEG = 2
const METRES_PER_DEG = 111_320

/** 前一个关系取到 at 为止，后一个从 at 之后接上。keep 是留下编号和标签的那一个 */
export function joinRelations(first: JoinRelation, then: JoinRelation, { at }: CityJoin, keep: number, world: JoinWorld): JoinRelation {
  const label = `关系 ${first.id} 和 ${then.id} 在 ${at}`, fail = (why: string): never => { throw new Error(`${label} 接不上：${why}`) }
  const stopsOf = ({ members }: JoinRelation) => members.filter(({ type }) => type === 'node'), waysOf = ({ members }: JoinRelation) => members.filter(({ type }) => type === 'way')
  const placeIn = (own: JoinRelation) => { const i = stopsOf(own).findIndex(({ ref }) => world.nameOf(ref) === at); return i < 0 ? fail(`关系 ${own.id} 不停这一站`) : i }
  const headTo = placeIn(first), tailFrom = placeIn(then), stops = [...stopsOf(first).slice(0, headTo + 1), ...stopsOf(then).slice(tailFrom + 1)]
  const names = stops.map(({ ref }) => world.nameOf(ref) ?? String(ref)), twice = names.find((name, i) => names.indexOf(name) !== i)
  if (twice !== undefined) fail(`${twice} 停了两次`)
  const headWays = waysOf(first), tailWays = waysOf(then), holds = (own: JoinRelation, i: number) => { const node = stopsOf(own)[i]?.ref; return ({ ref }: JoinMember) => node !== undefined && world.nodesOf(ref).includes(node) }
  const last = headWays.findIndex(holds(first, headTo)), next = tailWays.map(holds(then, tailFrom)).lastIndexOf(true)
  if (last < 0 || next < 0) fail('停靠点不在轨道上')
  const [a, b] = [headWays[last]?.ref ?? 0, tailWays[next]?.ref ?? 0]
  if (a !== b) checkSeam(world.nodesOf(a).map(world.placeOf), world.nodesOf(b).map(world.placeOf), fail)
  const ways = [...headWays.slice(0, last + 1), ...tailWays.slice(a === b ? next + 1 : next)]
  if (new Set(ways.map(({ ref }) => ref)).size !== ways.length) fail('有一条轨道走了两次')
  const [own, other] = keep === first.id ? [first, then] : keep === then.id ? [then, first] : fail(`留下的编号 ${keep} 不是这两个`), otherRef = other.tags['ref'], otherColour = other.tags['colour']
  // 另一个关系的线号和颜色记在标签里：直通后每座站仍按自己那条线显示
  return { id: own.id, tags: { ...own.tags, ...(otherRef && otherRef !== own.tags['ref'] && otherColour ? { [`colour:${otherRef}`]: otherColour } : {}) }, members: [...stops, ...ways] }
}

type Place = { readonly lat: number; readonly lon: number }
/** 两段轨道最近的那对头尾，要挨着，走向也要顺 */
function checkSeam(a: readonly Place[], b: readonly Place[], fail: (why: string) => never): void {
  const metres = (from: Place, to: Place): [number, number] => [(to.lon - from.lon) * METRES_PER_DEG * Math.cos(from.lat * Math.PI / 180), (to.lat - from.lat) * METRES_PER_DEG]
  const pairs = [a, [...a].reverse()].flatMap((head) => [b, [...b].reverse()].map((tail) => ({ head, tail, gapM: Math.hypot(...metres(head.at(-1) ?? fail('轨道没有点'), tail[0] ?? fail('轨道没有点'))) }))).sort((x, y) => x.gapM - y.gapM)
  const { head, tail, gapM } = pairs[0] ?? fail('轨道没有点')
  if (gapM > JOIN_GAP_M) fail(`头尾相距 ${gapM.toFixed(1)} m，超过 ${JOIN_GAP_M} m`)
  const [p, q, r, s] = [head.at(-2), head.at(-1), tail[0], tail[1]]
  if (!p || !q || !r || !s) return fail('轨道不到两个点')
  const [ax, ay] = metres(p, q), [bx, by] = metres(r, s), turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) * 180 / Math.PI
  if (turn > JOIN_TURN_DEG) fail(`朝向差 ${turn.toFixed(1)}°，超过 ${JOIN_TURN_DEG}°`)
}
