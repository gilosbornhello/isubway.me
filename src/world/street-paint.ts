import { BufferAttribute, BufferGeometry, type ShaderMaterial, type Vector4 } from 'three'
import type { Flat } from './city-geometry.ts'
import { GROUND } from './city-ground.ts'
import { isShanghai } from '../line/city-facts.ts'
import { FLAT, make, OPEN_COVER, type CityUniforms } from './city-material.ts'
import { HERE, inkIn } from './city-style.ts'
import { curve } from './street-flow.ts'
import { chance } from './city-districts.ts'
import { cornerOf, isEntering, isInside, laneKey, laneOffM, lanesOf, nearestOn, milesOf, spotOn, STOP_M, turnTo, ZEBRA_M, type Leg, type Net, type Node, type Road, LAMP_IN_M, lampRow } from './street-net.ts'
import { patchy, snowOn } from './snow.ts'

// 路面：沥青、标线、路缘、人行道、路口。标线全在着色器里按米数算，边缘不糊、远看不闪，也不占三角形。
// 贴地的都不写深度，按先后叠；近处的人行道抬高 KERB_M，走远了慢慢落平。

export const KERB_M = 0.14
const PAINT = { street: 0, alley: 1, path: 2, junction: 3, wait: 4, lot: 5, kerb: 6, green: 7 } as const
/** 高架桥面，见 street-deck.ts。plan 是离中线、里程、最右车道的右边；lanes 是几条车道、右边有没有导流线、车道宽、左边有没有导流线 */
export const DECK_PAINT = 8
/** 每点的数：position；plan：离中线、离起点路口、离终点路口、半宽；lanes：顺、逆、车道宽、非机动车道宽；more：两头标志、隔离带、停车带、路灯间距；tone：深浅、哪一种 */
export const LAYOUT = [['position', 3], ['plan', 4], ['lanes', 4], ['more', 4], ['tone', 2]] as const

export interface Chunk extends Flat { readonly from: number; readonly count: number; readonly reachM: number }
export interface Paving { readonly geometry: BufferGeometry; readonly chunks: readonly Chunk[] }
class Sheet {
  readonly lists: number[][] = LAYOUT.map(() => [])
  readonly index: number[] = []
  /** 每条路、每个路口占索引里的哪一段，在哪一块地方 */
  readonly chunks: Chunk[] = []
  private closed = 0
  count = 0
  /** 上次收口以来加的算一段 */
  close(): void {
    const from = this.closed, count = this.index.length - from, at = this.lists[0] ?? []
    if (count === 0) return
    let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
    for (let i = from; i < this.index.length; i++) { const v = (this.index[i] ?? 0) * 3, x = at[v] ?? 0, z = at[v + 2] ?? 0; west = Math.min(west, x); east = Math.max(east, x); north = Math.min(north, z); south = Math.max(south, z) }
    this.chunks.push({ from, count, x: (west + east) / 2, z: (north + south) / 2, reachM: Math.hypot(east - west, south - north) / 2 })
    this.closed = this.index.length
  }
  add(x: number, y: number, z: number, ...rest: readonly (readonly number[])[]): number {
    this.lists[0]?.push(x, y, z)
    rest.forEach((list, i) => { this.lists[i + 1]?.push(...list) })
    return this.count++
  }
  build(): BufferGeometry {
    const geometry = new BufferGeometry()
    LAYOUT.forEach(([name, size], i) => { geometry.setAttribute(name, new BufferAttribute(new Float32Array(this.lists[i] ?? []), size)) })
    return geometry.setIndex(new BufferAttribute(new Uint32Array(this.index), 1))
  }
}

/** 一条路的几条带子。from、to 是横向从哪到哪（右为正），high 是两边各多高；span 是只铺两头各让出多少之间的一段 */
interface Band { readonly span?: readonly [number, number]; readonly from: number; readonly to: number; readonly high: readonly [number, number]; readonly paint: number }
const codeOf = (road: Road): number => (road.isOpening ? 0 : (road.zebra[0] ? 1 : 0) + (road.zebra[1] ? 2 : 0) + (road.stop[0] ? 4 : 0) + (road.stop[1] ? 8 : 0) + road.turns[0] * 16 + road.turns[1] * 64)

/** 路口之间的一段中线，折点处横向取角平分 */
function spine(road: Road, [startM, endM]: readonly [number, number] = [0, road.lengthM - road.cut[0] - road.cut[1]]): { readonly m: number; readonly x: number; readonly z: number; readonly sx: number; readonly sz: number }[] {
  const fromM = road.cut[0] + startM, toM = Math.max(fromM + 0.5, road.cut[0] + endM), miles = [fromM, ...road.at.filter((m) => m > fromM + 0.6 && m < toM - 0.6), toM]
  return miles.map((m, i) => {
    const p = spotOn(road, m), a = i === 0 ? p.turnRad : spotOn(road, m - 0.3).turnRad, b = i === miles.length - 1 ? spotOn(road, m - 0.01).turnRad : spotOn(road, m + 0.3).turnRad, before = i === 0 ? b : a, middle = Math.atan2(Math.sin(before) + Math.sin(b), Math.cos(before) + Math.cos(b)), long = 1 / Math.max(0.6, Math.abs(Math.cos((b - before) / 2))) // 朝正西的路两边角度差一整圈，取绝对值才不会无故宽出一截
    return { m, x: p.x, z: p.z, sx: -Math.sin(middle) * long, sz: Math.cos(middle) * long }
  })
}
/** 给着色器的灯距：负的是只有右边一排，0 是没有灯 */
const lampCode = (road: Road): number => { if (road.paint !== 'street' || road.walkR === 0) return 0; const { everyM, isBoth } = lampRow(road); return isBoth ? everyM : -everyM }
function pave(sheet: Sheet, road: Road, bands: readonly Band[]): void {
  const whole = spine(road), fromM = road.cut[0], toM = road.lengthM - road.cut[1], lanes = [road.fwd, road.back, road.laneM, road.bikeM], more = [codeOf(road), road.medianM, road.parkM, lampCode(road)], seed = chance(road.salt, 3, 220)
  for (const { from, to, high, paint, span } of bands) {
    const line = span ? spine(road, span) : whole
    let last = -1
    for (const p of line) {
      const own = ([[from, high[0]], [to, high[1]]] as const).map(([off, y]) => sheet.add(p.x + p.sx * off, y, p.z + p.sz * off, [off, p.m - fromM, toM - p.m, road.halfM], lanes, more, [seed, paint])), [a = 0, b = 0] = own
      if (last >= 0) sheet.index.push(last, a, last + 1, last + 1, a, b)
      last = a
    }
  }
}
const FACE_M = 0.03, TOP_M = 0.16
/** 过街安全岛的端头：斑马线外侧留一小段路缘，人站在中间等 */
export const REFUGE_M = [0.15, 1.05] as const
/** 中央绿化带在斑马线处断开，路口一侧留一个安全岛端头 */
function medianSpans(road: Road): { readonly span: readonly [number, number]; readonly top: number }[] {
  const longM = road.lengthM - road.cut[0] - road.cut[1], openM = ZEBRA_M[1] + 0.3, isOpen = road.zebra.map((has) => has && longM > openM * 2 + 6), fromM = isOpen[0] ? openM : 0, toM = longM - (isOpen[1] ? openM : 0)
  return [{ span: [fromM, toM], top: PAINT.green }, ...(isOpen[0] ? [{ span: REFUGE_M, top: PAINT.kerb }] : []), ...(isOpen[1] ? [{ span: [longM - REFUGE_M[1], longM - REFUGE_M[0]] as const, top: PAINT.kerb }] : [])]
}
/** 近处：路面、路缘立面、路缘石和人行道。远处：一条带子把几样都画上 */
function bandsOf(road: Road, isNear: boolean): { readonly under: Band[]; readonly over: Band[] } {
  const { halfM, walkL, walkR, gapL } = road, paint = road.paint === 'street' ? PAINT.street : road.paint === 'alley' ? PAINT.alley : road.paint === 'lawn' ? PAINT.green : road.paint === 'lot' ? PAINT.lot : PAINT.path
  if (road.paint !== 'street' || !isNear) return { under: [{ from: -halfM - (paint === PAINT.street ? Math.max(walkL, gapL) : 0), to: halfM + (paint === PAINT.street ? walkR : 0), high: [0, 0], paint }], over: [] }
  const side = (sign: 1 | -1, walkM: number, top: number): Band[] => {
    const at = (m: number) => sign * (halfM + m), band = (a: number, b: number, ya: number, yb: number, own: number): Band => (sign === 1 ? { from: at(a), to: at(b), high: [ya, yb], paint: own } : { from: at(b), to: at(a), high: [yb, ya], paint: own })
    return [band(walkM, walkM + 0.02, KERB_M, 0, PAINT.kerb), band(-FACE_M, 0, 0, KERB_M, PAINT.kerb), band(0, walkM, KERB_M, KERB_M, top)]
  }
  return {
    under: [{ from: -halfM, to: halfM, high: [0, 0], paint }],
    over: [...(walkR > 0 ? side(1, walkR, paint) : []), ...(walkL > 0 ? side(-1, walkL, paint) : gapL > 0.3 ? side(-1, gapL, PAINT.green) : []), ...(road.medianM > 0.8 ? medianSpans(road).flatMap(({ span, top }): Band[] => [{ span, from: -road.medianM / 2, to: -road.medianM / 2 + TOP_M, high: [0, 0.24], paint: PAINT.kerb }, { span, from: road.medianM / 2 - TOP_M, to: road.medianM / 2, high: [0.24, 0], paint: PAINT.kerb }, { span, from: -road.medianM / 2 + TOP_M, to: road.medianM / 2 - TOP_M, high: [0.24, 0.24], paint: top }]) : [])],
  }
}

/** 路在路口的一头，从路口往外看：sign 1 是右手一侧 */
const mouth = ({ road, end }: Leg, offM: number, sign: 1 | -1): Flat => { const p = spotOn(road, end === 0 ? road.cut[0] : road.lengthM - road.cut[1] - 0.001, (end === 0 ? 1 : -1) * sign * offM); return { x: p.x, z: p.z } }
export interface Corner { readonly inner: readonly Flat[]; readonly outer: readonly Flat[]; readonly a: Leg; readonly b: Leg }
const ARC = 7
/** 待转区多长 */
const WAIT_M = 9
/** 相邻两条路之间的转角：路缘弧和人行道外沿 */
export function cornersOf(legs: readonly Leg[]): Corner[] {
  return legs.flatMap((a, i): Corner[] => {
    const b = legs[(i + 1) % legs.length]
    if (!b || a === b) return []
    const walkA = a.end === 0 ? a.road.walkR : a.road.walkL, walkB = b.end === 0 ? b.road.walkL : b.road.walkR, isStraight = turnTo(a, b) > Math.PI - 0.25
    const arc = (moreA: number, moreB: number): Flat[] => {
      const p = mouth(a, a.road.halfM + moreA, 1), q = mouth(b, b.road.halfM + moreB, -1), corner = isStraight ? null : cornerOf(a, b, Math.min(moreA, moreB)), c = corner && corner.aM > -4 && corner.bM > -4 && corner.aM < 60 && corner.bM < 60 ? corner.at : { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }
      return Array.from({ length: ARC + 1 }, (_, k) => { const t = k / ARC, u = 1 - t; return { x: u * u * p.x + 2 * u * t * c.x + t * t * q.x, z: u * u * p.z + 2 * u * t * c.z + t * t * q.z } })
    }
    return [{ a, b, inner: arc(0, 0), outer: walkA > 0 && walkB > 0 ? arc(walkA, walkB) : [] }]
  })
}
/** 路口多大才画左转导向线，一虚一实多长；相对的两条至少隔多远，差不多同向的两臂算一臂，出铺面多少算绕出去。样子照国标里路口导向线，哪个路口真有没有逐处资料。都是推定 */
const GUIDE = { leastM: 25, halfM: 0.09, beatM: 4, apartM: 2, sameRad: 0.9, strayM: 1 } as const
/** 待转区的中线：从停止线外的路口边往前，略往左弯 */
function waitLine(road: Road, way: 1 | -1, longM: number, count = 4): { readonly turnRad: number; readonly points: readonly Flat[] } {
  const p = spotOn(road, (way === 1 ? road.lengthM - road.cut[1] : road.cut[0]) - way * 0.01, laneOffM(road, way, 0)), turnRad = way === 1 ? p.turnRad : p.turnRad + Math.PI
  return { turnRad, points: curve(p, turnRad, { x: p.x + Math.cos(turnRad - 0.25) * longM, z: p.z + Math.sin(turnRad - 0.25) * longM }, turnRad - 0.5, count) }
}
/** 待转区碰不碰得到这个路口哪一臂的斑马线。只管上海，别的城照原来的画 */
export function isWaitOnZebra(legs: readonly Leg[], road: Road, way: 1 | -1, longM: number): boolean {
  if (!isShanghai()) return false
  const { turnRad, points } = waitLine(road, way, longM, 12), spots = points.flatMap((q, i) => { const a = turnRad - 0.5 * i / 12; return [-0.5, -0.25, 0, 0.25, 0.5].map((k) => ({ x: q.x - Math.sin(a) * k * road.laneM, z: q.z + Math.cos(a) * k * road.laneM })) })
  return legs.some(({ road: own, end }) => own.zebra[end] && spots.some((p) => {
    const m = nearestOn(own, p), nearM = end === 0 ? m - own.cut[0] : own.lengthM - own.cut[1] - m, q = spotOn(own, m)
    return nearM >= ZEBRA_M[0] && nearM <= ZEBRA_M[1] && Math.hypot(q.x - p.x, q.z - p.z) <= own.halfM - 0.4
  }))
}
/** 大路口的左转导向线：每臂一条，从待转区左前角接着画到对面路的最里一条车道。相对的两条会碰上、两臂分不清、线绕出路口铺面压到别人斑马线的，整个路口不画；待转区压着斑马线没画的那一臂，线没处接，也不画。只在上海画，别的城照原来的 */
export function guidesOf({ kind, arms, legs, moves }: Pick<Node, 'kind' | 'arms' | 'legs' | 'moves'>): Flat[][] {
  if (!isShanghai() || kind !== 'cross') return []
  const all = arms.flatMap(({ enter }) => {
    const way = enter && isEntering(enter), to = enter && way && moves.get(laneKey({ road: enter.road, way, lane: 0 }))
    if (!enter || !way || !to || lanesOf(enter.road, way) < 2 || (enter.road.turns[enter.end] & 2) === 0) return []
    const { road } = enter, on = (own: Road, m: number, ahead: 1 | -1, offM: number) => { const p = spotOn(own, m, offM); return { x: p.x, z: p.z, turnRad: ahead === 1 ? p.turnRad : p.turnRad + Math.PI } }
    const p = on(road, way === 1 ? road.lengthM - road.cut[1] : road.cut[0], way, laneOffM(road, way, 0)), q = on(to.road, to.way === 1 ? to.road.cut[0] : to.road.lengthM - to.road.cut[1], to.way, laneOffM(to.road, to.way, 0) - to.way * to.road.laneM / 2)
    const turn = Math.sin(q.turnRad - p.turnRad)
    if (turn > -0.7 || Math.hypot(q.x - p.x, q.z - p.z) < GUIDE.leastM) return []
    // 待转区的左前角，和 paveNode 里画的框一致
    const aRad = p.turnRad - 0.5, left = road.laneM / 2, from = { x: p.x + Math.cos(p.turnRad - 0.25) * WAIT_M + Math.sin(aRad) * left, z: p.z + Math.sin(p.turnRad - 0.25) * WAIT_M - Math.cos(aRad) * left }
    return [{ headRad: p.turnRad, points: curve(from, aRad, q, q.turnRad, 12), isLoose: isWaitOnZebra(legs, road, way, WAIT_M) }]
  })
  if (all.length === 0) return []
  // 单幅路的线尾正贴着铺面边，差一点不算出界
  const ring = cornersOf(legs).flatMap(({ inner }) => inner), edge = { points: [...ring, ...ring.slice(0, 1)], at: milesOf([...ring, ...ring.slice(0, 1)]) }
  const isAstray = all.some(({ points }) => points.some((p) => { if (isInside(ring, p)) return false; const q = spotOn(edge, nearestOn(edge, p)); return Math.hypot(q.x - p.x, q.z - p.z) > GUIDE.strayM }))
  const isTangled = isAstray || all.some((a, i) => all.slice(i + 1).some((b) => {
    const along = Math.cos(a.headRad - b.headRad)
    if (along > Math.cos(GUIDE.sameRad)) return true
    if (along > -0.5) return false
    const line = { points: b.points, at: milesOf(b.points) }, dense = { points: a.points, at: milesOf(a.points) }, longM = dense.at.at(-1) ?? 0
    return Array.from({ length: Math.ceil(longM) + 1 }, (_, m) => spotOn(dense, Math.min(m, longM))).some((p) => { const q = spotOn(line, nearestOn(line, p)); return Math.hypot(q.x - p.x, q.z - p.z) < GUIDE.apartM })
  }))
  return isTangled ? [] : all.flatMap(({ points, isLoose }) => (isLoose ? [] : [points]))
}
function paveNode(sheet: Sheet, over: Sheet, net: Net, id: number): void {
  const node = net.nodes.get(id)
  if (!node || node.kind === 'mid' || node.legs.length < 2) return
  const { legs, arms } = node, corners = cornersOf(legs), main = legs.reduce((a, b) => (b.road.rank > a.road.rank ? b : a)), c = Math.cos(main.angle), s = Math.sin(main.angle), ring = corners.flatMap(({ inner }) => inner)
  if (ring.length < 3) return
  const at = { x: ring.reduce((sum, p) => sum + p.x, 0) / ring.length, z: ring.reduce((sum, p) => sum + p.z, 0) / ring.length }, boxM = node.kind === 'cross' && chance(id % 1e9, 9, 221) < 0.55 ? Math.min(...legs.map((leg) => Math.hypot(mouth(leg, 0, 1).x - at.x, mouth(leg, 0, 1).z - at.z))) * 0.62 : 0
  const put = (p: Flat) => sheet.add(p.x, 0, p.z, [(p.x - at.x) * c + (p.z - at.z) * s, (p.z - at.z) * c - (p.x - at.x) * s, 0, boxM], [0, 0, 0, 0], [0, 0, 0, 0], [chance(id % 1e9, 2, 222), PAINT.junction])
  const middle = put(at), first = ring.map(put)
  first.forEach((a, i) => { sheet.index.push(middle, a, first[(i + 1) % first.length] ?? a) })
  // 待转区：左转车道在路口里再往前一截
  for (const { enter, phase } of arms) if (enter && phase >= 0 && (enter.road.turns[enter.end] & 2) !== 0 && node.kind === 'cross' && (HERE?.roads.hasWaits ?? true)) {
    const way = isEntering(enter), { road } = enter, longM = boxM > 0 ? 6 : WAIT_M
    if (lanesOf(road, way) < 2 || isWaitOnZebra(legs, road, way, longM)) continue
    const { turnRad, points } = waitLine(road, way, longM)
    let last = -1
    points.forEach((q, i) => {
      const a = turnRad - 0.5 * i / 4, own = [-1, 1].map((k) => over.add(q.x - Math.sin(a) * k * road.laneM / 2, 0, q.z + Math.cos(a) * k * road.laneM / 2, [k * road.laneM / 2, longM * i / 4, longM * (1 - i / 4), road.laneM / 2], [0, 0, 0, 0], [0, 0, 0, 0], [0.5, PAINT.wait])), [k = 0] = own
      if (last >= 0) over.index.push(last, k, last + 1, last + 1, k, k + 1)
      last = k
    })
  }
  // 画了黄网格的不再画，叠在一起看不清
  if (boxM === 0) for (const line of guidesOf(node)) {
    let last = -1
    milesOf(line).forEach((m, i) => {
      const p = line[i], a = line[i - 1] ?? p, b = line[i + 1] ?? p
      if (!p || !a || !b) return
      const turnRad = Math.atan2(b.z - a.z, b.x - a.x), [k = 0] = [-1, 1].map((side) => over.add(p.x - Math.sin(turnRad) * side * GUIDE.halfM, 0, p.z + Math.cos(turnRad) * side * GUIDE.halfM, [side * GUIDE.halfM, m / GUIDE.beatM, 99, GUIDE.halfM], [0, 0, 0, 0], [0, 0, 0, 0], [0.5, PAINT.wait]))
      if (last >= 0) over.index.push(last, k, last + 1, last + 1, k, k + 1)
      last = k
    })
  }
  // 转角的人行道
  for (const { a, inner, outer } of corners) if (outer.length > 0) for (const [from, to, y0, y1, paint] of [[outer, outer, KERB_M, 0, PAINT.kerb], [inner, inner, 0, KERB_M, PAINT.kerb], [inner, outer, KERB_M, KERB_M, PAINT.street]] as const) {
    let last = -1, m = 0
    inner.forEach((_, i) => {
      const p = from[i], q = to[i], before = inner[i - 1], own = inner[i]
      if (!p || !q || !own) return
      if (before) m += Math.hypot(own.x - before.x, own.z - before.z)
      const { halfM } = a.road, widthM = Math.hypot(q.x - p.x, q.z - p.z), k = over.add(p.x, y0, p.z, [halfM, m + 60, 60, halfM], [1, 0, 3, 0], [0, 0, 0, 0], [0.5, paint])
      over.add(q.x, y1, q.z, [halfM + widthM, m + 60, 60, halfM], [1, 0, 3, 0], [0, 0, 0, 0], [0.5, paint])
      if (last >= 0) over.index.push(last, k, last + 1, last + 1, k, k + 1)
      last = k
    })
  }
}
/** 镜头附近的整片路面，一次画完；chunks 按先后排好，看不见的几段可以不交出去。小路先画，大路压在上面；近的分出路缘 */
export function* roadGeometry(net: Net, isKept: (road: Road) => boolean, isNear: (road: Road) => boolean): Generator<void, Paving> {
  const under = new Sheet(), over = new Sheet(), kept = net.roads.filter(isKept).sort((a, b) => a.rank - b.rank), ids = new Set<number>()
  for (const [i, road] of kept.entries()) {
    const near = isNear(road), bands = bandsOf(road, near)
    pave(under, road, bands.under)
    pave(over, road, bands.over)
    under.close()
    over.close()
    if (road.paint === 'street') for (const id of road.ends) if (id >= 0) ids.add(id)
    if (i % 20 === 19) yield
  }
  let n = 0
  for (const id of ids) { paveNode(under, over, net, id); under.close(); over.close(); if (n++ % 6 === 5) yield }
  const first = under.count, firstIndex = under.index.length
  under.lists.forEach((list, k) => { for (const v of over.lists[k] ?? []) list.push(v) })
  for (const i of over.index) under.index.push(i + first)
  yield
  return { geometry: under.build(), chunks: [...under.chunks, ...over.chunks.map((own) => ({ ...own, from: own.from + firstIndex }))] }
}

/** 路面的颜色，沥青、标线、人行道都在这里。远近两套几何共用 */
const paving = (own = HERE?.roads) => `
  float line(float awayM, float halfM, float foot) { return smoothstep(halfM + foot * 0.6, halfM - foot * 0.25, awayM); }
  float beat(float m, float on, float all) { return step(fract(m / all), on / all); }
  float bit(float code, float at) { return step(0.5, fract(floor(code / at) * 0.5)); }
  vec3 asphalt(float seed, float foot) {
    float old = noise(vAt.xz / 23.0) * 0.5 + noise(vAt.xz / 5.0) * 0.3 + seed * 0.35;
    vec3 c = mix(vec3(0.43, 0.44, 0.45), vec3(0.6, 0.6, 0.59), old);
    c *= 1.0 + (hash(floor(vAt.xz * 26.0)) - 0.5) * 0.2 * clear(0.05, foot) + (foot < 0.175 ? (noise(vAt.xz / 0.35) - 0.5) * 0.08 * clear(0.35, foot) : 0.0);
    // 细裂缝，补过的地方有胶
    if (foot > 0.06) return c;
    float crack = abs(noise(vAt.xz / 3.7 + 31.0) - 0.5); c *= 1.0 - 0.3 * smoothstep(0.012, 0.004, crack) * step(0.6, noise(vAt.xz / 17.0 + 9.0)) * clear(0.12, foot);
    return c;
  }
  // 人行道：靠路缘一条设施带、里面走人，两道铺法不同；砖的样子一条路一种，每隔几十米换一段新旧。inM 是从路缘往里多少米
  vec3 walkway(float inM, float along, float widthM, float seed, float foot) {
    float kindOf = ${own ? '3.5' : 'floor(seed * 4.99)'}, run = floor(along / 37.0 + seed * 9.0), newer = hash(vec2(run, seed * 91.0)), isEdge = ${own ? '0.0' : 'step(inM, 1.02) * step(widthM, 6.0)'};
    vec2 sizeM = kindOf < 1.0 ? vec2(0.4, 0.2) : kindOf < 2.0 ? vec2(0.6, 0.3) : kindOf < 3.0 ? vec2(0.3, 0.3) : kindOf < 4.0 ? ${own ? `vec2(${own.walk.tileM.map((m) => m.toFixed(2)).join()})` : 'vec2(0.2, 0.1)'} : vec2(0.8, 0.4); sizeM = mix(sizeM, vec2(0.2, 0.2), isEdge);
    vec2 brick = vec2(along, inM) / sizeM; brick.x += 0.5 * mod(floor(brick.y), 2.0) * step(kindOf, 1.5);
    float gap = max(step(1.0 - 0.02 / sizeM.x, fract(brick.x)), step(1.0 - 0.02 / sizeM.y, fract(brick.y))), shadeOf = hash(floor(brick));
    vec3 a = kindOf < 1.0 ? vec3(0.7, 0.62, 0.56) : kindOf < 2.0 ? vec3(0.7, 0.695, 0.675) : kindOf < 3.0 ? vec3(0.665, 0.655, 0.62) : kindOf < 4.0 ? ${inkIn(own?.walk.color, 'vec3(0.68, 0.585, 0.525)')} : vec3(0.735, 0.72, 0.685);
    // 隔几格一道深色的横条，有的路是斜方格
    float band = kindOf < 1.0 ? step(fract(along / 6.0), 0.07) : kindOf < 3.0 && kindOf >= 2.0 ? step(0.5, fract((floor(brick.x) + floor(brick.y)) * 0.5)) * 0.5 : kindOf >= 4.0 ? step(fract(along / 9.0), 0.045) : 0.0;
    a = mix(a, a * vec3(0.8, 0.81, 0.83), band * clear(0.5, foot)); a = mix(a, vec3(0.61, 0.605, 0.59), isEdge * 0.85) * mix(0.93, 1.05, newer);
    vec3 c = a * (0.92 + 0.09 * noise(vAt.xz / 2.2) + 0.05 * noise(vAt.xz / 9.0)) * mix(1.0, 0.92 + 0.14 * shadeOf - 0.16 * gap, clear(sizeM.y, foot));
    float dots = length(fract(vec2(along, inM) / 0.075) - 0.5), guideM = abs(inM - min(1.35, widthM * 0.55)); // 盲道
    c = mix(c, ${inkIn(own?.walk.guide ?? undefined, 'vec3(0.8, 0.66, 0.34)')} * (1.0 - 0.18 * smoothstep(0.4, 0.3, dots) * clear(0.075, foot)), line(guideM, 0.16, foot) * clear(1.0, foot) * ${own && !own.walk.guide ? '0.0' : 'step(widthM, 6.0)'}); // 步道没有盲道
    c = mix(c, ${inkIn(own?.curb, 'vec3(0.78, 0.77, 0.74)')} * (1.0 - 0.25 * step(0.985, fract(along)) * clear(0.1, foot)), line(inM, 0.15, foot));
    return c;
  }
  // 大门和车库的开口：隔几十米一处，人行道压低成水泥坡，两边一道缘石。路口两头二十米内没有
  vec3 driveway(vec3 c, float inM, float along, float leftM, float seed, float sign_, float foot) {
    float cell = floor(along / 58.0), pick = hash(vec2(cell + 3.0, seed * 77.0 + sign_)), at = abs((fract(along / 58.0) - 0.5) * 58.0 - (pick - 0.5) * 30.0);
    float has = step(0.62, hash(vec2(cell, seed * 131.0 + sign_ * 7.0))) * step(20.0, along) * step(20.0, leftM), wide = 2.6 + 1.4 * pick;
    vec3 slab = vec3(0.63, 0.625, 0.605) * (0.95 + 0.08 * noise(vAt.xz / 1.1)) * (1.0 - 0.16 * step(0.86, fract(inM / 0.28)) * clear(0.28, foot) * step(inM, 1.1));
    c = mix(c, slab, has * line(at, wide, foot)); return mix(c, ${inkIn(own?.curb, 'vec3(0.78, 0.77, 0.74)')}, has * line(abs(at - wide - 0.08), 0.08, foot));
  }
  // 斑马线两头的坡道：缘石放平，一块黄色的提示盲道
  vec3 ramped(vec3 c, float inM, float mouthM, float foot) {
    float across = mouthM - 3.2, on = line(abs(across), 1.7, foot) * step(inM, 1.5); c = mix(c, vec3(0.7, 0.695, 0.67), on * 0.8);
    float dots = length(fract(vec2(across, inM) / 0.075) - 0.5); return mix(c, ${inkIn(own?.ramp, 'vec3(0.82, 0.67, 0.32)')} * (1.0 - 0.2 * smoothstep(0.4, 0.3, dots) * clear(0.075, foot)), line(abs(across), 1.5, foot) * line(abs(inM - 0.62), 0.3, foot) * clear(0.8, foot));
  }
  // 天在湿路上的倒影，水洼更亮
  vec3 soak(vec3 c, float foot) {
    if (wet < 0.01) return c;
    vec3 ray = normalize(vAt - eyeAt); float puddle = smoothstep(0.56, 0.7, noise(vAt.xz / 4.3) * 0.65 + noise(vAt.xz / 1.4) * 0.35), rim = pow(1.0 - clamp(-ray.y, 0.0, 1.0), 4.0);
    return mix(c * mix(1.0, 0.6, wet), horizon, wet * mix(0.12, 0.5, puddle) * (0.25 + 0.75 * rim));
  }
  vec3 marked(vec3 c, vec4 plan, vec4 lanes, vec4 more, float foot, out float kept) {
    float off = plan.x, code = more.x, laneM = lanes.z, bikeM = lanes.w; bool isTwo = lanes.y > 0.5, isBack = isTwo && off < 0.0;
    float n = isBack ? lanes.y : lanes.x, ahead = isBack ? plan.y : plan.z, behind = isBack ? plan.z : plan.y;
    float o = isTwo ? abs(off) - more.y * 0.5 : off - (plan.w - bikeM - more.z - n * laneM), wide = n * laneM, lane = floor(o / laneM);
    float hasStop = isBack ? bit(code, 4.0) : bit(code, 8.0), turns = isBack ? mod(floor(code / 16.0), 4.0) : mod(floor(code / 64.0), 4.0), isSolid = hasStop * step(ahead, 34.0) * step(${STOP_M.toFixed(1)}, ahead);
    float isIn = step(${(STOP_M + 0.1).toFixed(1)}, ahead + (1.0 - hasStop) * 99.0) * step(1.0, behind);
    float white = 0.0, yellow = 0.0;
    // 车道线：平时虚线，停止线前实线
    float edge = abs(o - laneM * floor(o / laneM + 0.5)), isInner = step(laneM * 0.5, o) * step(o, wide - laneM * 0.5);
    white = max(white, line(edge, 0.075, foot) * isInner * max(isSolid, beat(behind, 2.0, 6.0)) * isIn);
    // 机动车道和非机动车道之间
    white = max(white, line(abs(o - wide - more.z * 0.0), 0.075, foot) * step(0.5, bikeM) * isIn);
    // 单行路的左边线；双向的中线：一条车道的虚黄线，两条以上双黄线
    if (!isTwo) white = max(white, line(abs(o), 0.075, foot) * step(1.5, n + step(0.5, bikeM)) * isIn);
    else if (more.y < 0.5) { float many = ${own?.isDouble ? '1.0' : 'step(1.5, max(lanes.x, lanes.y))'}, busy = max(step(0.5, bikeM), many); yellow = busy * isIn * mix(line(abs(off), 0.075, foot) * max(beat(behind, 4.0, 10.0), isSolid), line(abs(abs(off) - 0.16), 0.075, foot), many); }
    // 停止线和斑马线
    white = max(white, line(abs(ahead - ${(STOP_M - 0.15).toFixed(2)}), 0.2, foot) * hasStop * step(0.0, o) * step(o, wide + bikeM));
    float near = min(plan.y + (1.0 - bit(code, 1.0)) * 999.0, plan.z + (1.0 - bit(code, 2.0)) * 999.0);
    white = max(white, mix(0.5, line(abs(fract(off / 0.9) - 0.5) * 0.9, 0.225, foot), clear(0.9, foot)) * step(${ZEBRA_M[0].toFixed(1)}, near) * step(near, ${ZEBRA_M[1].toFixed(1)}) * step(abs(off), plan.w - 0.4));
    ${own?.hasRails ? `white = max(white, line(abs(abs(near - ${((ZEBRA_M[0] + ZEBRA_M[1]) / 2).toFixed(2)}) - ${((ZEBRA_M[1] - ZEBRA_M[0]) / 2).toFixed(2)}), 0.15, foot) * step(abs(off), plan.w - 0.4));` : ''}// 导向箭头：直行、右转、左转
    if (hasStop > 0.5 && o > 0.0 && o < wide && ${own?.hasArrows ? 'n > 1.5' : 'bikeM > 0.5'}) {
      float u = o - (lane + 0.5) * laneM, w = (ahead < 30.0 ? 17.0 : 42.0) - ahead; bool isRight = lane > n - 1.5 && mod(turns, 2.0) > 0.5, isLeft = lane < 0.5 && turns > 1.5;
      float arrow;
      if (isRight || isLeft) { float v = isRight ? u : -u; arrow = max(line(abs(v + 0.25), 0.09, foot) * step(-2.6, w) * step(w, 0.75), max(step(-0.33, v) * step(v, 0.3) * line(abs(w - 0.65), 0.1, foot), step(0.3, v) * line(abs(w - 0.65), max(0.0, (0.95 - v) * 0.75), foot) * step(v, 0.95))); }
      else arrow = max(line(abs(u), 0.09, foot) * step(-2.6, w) * step(w, 0.8), step(0.8, w) * step(w, 2.4) * line(abs(u), (2.4 - w) * 0.26, foot));
      white = max(white, arrow);
    }
    // 非机动车道里的车形：两个圈一根梁
    if (bikeM > 0.5 && o > wide && o < wide + bikeM) {
      vec2 q = vec2(o - wide - bikeM * 0.5, fract((behind - 8.0) / 60.0) * 60.0 - 6.0); float ring = min(abs(length(q - vec2(0.0, -0.62)) - 0.36), abs(length(q - vec2(0.0, 0.62)) - 0.36));
      white = max(white, max(line(ring, 0.05, foot), line(abs(q.x), 0.05, foot) * step(abs(q.y), 0.6)) * step(12.0, behind) * step(12.0, ahead));
    }
    // 路边停车位
    float park = isTwo ? plan.w - abs(off) : plan.w - off;
    if (more.z > 0.5 && park < more.z) white = max(white, max(line(abs(park - more.z + 0.06), 0.05, foot)${own && !own.hasStalls ? ' * step(1.5, n), 0.0' : ', line(abs(fract(plan.y / 6.2) - 0.5) * 6.2 - 3.05, 0.05, foot)'}) * step(10.0, ahead) * step(10.0, behind));
    float wear = 0.72 + 0.28 * noise(vAt.xz / 1.7); kept = max(white, yellow) * clear(0.75, foot);
    // 轮子压得多的两道、补过的方块、井盖和雨水口
    float rut = abs(abs(fract(o / laneM) - 0.5) * laneM - 0.8); c *= 1.0 - 0.07 * smoothstep(0.45, 0.1, rut) * step(0.0, o) * step(o, wide);
    vec2 cell = floor(vec2(plan.y / 19.0, o / laneM)), in_ = vec2(fract(plan.y / 19.0) * 19.0 - 9.5, (fract(o / laneM) - 0.5) * laneM); float pick = hash(cell + floor(plan.w * 7.0));
    float patchy = step(pick, 0.16) * step(abs(in_.x), 1.2 + 4.0 * pick * 6.0) * step(abs(in_.y), laneM * 0.36); c = mix(c, c * 0.8, patchy * clear(1.0, foot));
    float seam = step(pick, 0.16) * line(max(abs(in_.x) - 1.2 - 24.0 * pick, abs(in_.y) - laneM * 0.36) * step(abs(in_.y), laneM * 0.4) + step(laneM * 0.4, abs(in_.y)), 0.04, foot) * (1.0 - patchy); c *= 1.0 - 0.3 * seam * clear(0.2, foot);
    float lid = length(in_ - vec2(3.0, 0.3)); float hasLid = step(0.8, pick) * step(0.0, o) * step(o, wide);
    c = mix(c, vec3(0.33, 0.335, 0.34) * (0.85 + 0.3 * step(0.5, fract((in_.x + in_.y) / 0.09)) * clear(0.09, foot)), hasLid * line(lid, 0.36, foot) * clear(0.7, foot)); c *= 1.0 - 0.3 * hasLid * line(abs(lid - 0.4), 0.03, foot) * clear(0.2, foot);
    float drain = line(abs(fract(plan.y / 24.0) - 0.5) * 24.0, 0.3, foot) * line(abs(plan.w - 0.25 - abs(off)), 0.17, foot); c = mix(c, vec3(0.2) + 0.14 * step(0.5, fract(plan.y / 0.08)) * clear(0.08, foot), drain * clear(0.5, foot));
    c *= 1.0 - 0.1 * smoothstep(0.7, 0.0, plan.w - abs(off)); // 路边积灰、积水的一道
    vec3 white3 = vec3(0.92, 0.92, 0.89), yellow3 = ${inkIn(own?.centre, 'vec3(0.88, 0.69, 0.25)')};
    return mix(mix(c, white3, white * wear * clear(0.75, foot)), yellow3, yellow * wear * clear(0.75, foot));
  }
  // 路灯照亮的一圈圈，之间暗下去。位置和 street-net.ts 的 lampRow 一致
  float spot(float along, float across) { return exp(-(along * along + across * across) / 38.0); }
  float pools(vec4 plan, float code) {
    float everyM = abs(code), longM = plan.y + plan.z;
    if (night < 0.01 || everyM < 5.0) return 0.0;
    float startM = longM < ${(LAMP_IN_M * 2 + 16).toFixed(1)} ? longM * 0.5 : ${LAMP_IN_M.toFixed(1)}, gaps = floor((longM - 2.0 * startM) / everyM + 0.5), m = plan.y - startM;
    float light = spot(m - clamp(floor(m / everyM + 0.5), 0.0, gaps) * everyM, plan.x - plan.w + 1.2);
    return code > 0.0 && gaps > 0.5 ? light + spot(m - (clamp(floor(m / everyM), 0.0, gaps - 1.0) + 0.5) * everyM, plan.x + plan.w - 1.2) : light;
  }`
/** hole：中心、半径、近处这一张有几成。近处的往外渐隐，远处的接上 */
export interface Hole { readonly value: Vector4 }
export const roadPaint = (uniforms: CityUniforms, hole: Hole): ShaderMaterial => make(uniforms, `
  attribute vec4 plan; attribute vec4 lanes; attribute vec4 more; attribute vec2 tone;
  varying vec4 vPlan; varying vec4 vLanes; varying vec4 vMore; varying vec2 vTone;
  void main() {
    vPlan = plan; vLanes = lanes; vMore = more; vTone = tone;
    put(vec3(position.x, tone.y > 7.5 || position.y > 0.3 ? position.y : position.y * (1.0 - smoothstep(210.0, 320.0, distance(eyeAt.xz, position.xz))), position.z));
  }`, `
  varying vec4 vPlan; varying vec4 vLanes; varying vec4 vMore; varying vec2 vTone; uniform vec4 hole;
  ${GROUND}
  ${paving()}
  ${SNOWED()}
  ${OPEN_COVER}
  void main() {
    if (vTone.y > 7.5 || vAt.y > 0.3) openCover(); else openSlot();
    float foot = footM(), kind = floor(vTone.y + 0.5), seed = vTone.x, kept = 0.0, alpha = 1.0, light = pools(vPlan, vMore.w); vec3 c;
    if (kind < 0.5) {
      float inM = abs(vPlan.x) - vPlan.w;
      if (inM > 0.0) {
        c = walkway(inM, vPlan.y, 3.0, seed, foot);
        if (vLanes.w > 0.1) c = driveway(c, inM, vPlan.y, vPlan.z, seed, sign(vPlan.x), foot);
        c = ramped(c, inM, min(vPlan.y + (1.0 - bit(vMore.x, 1.0)) * 999.0, vPlan.z + (1.0 - bit(vMore.x, 2.0)) * 999.0), foot);
      }
      else c = marked(asphalt(seed, foot), vPlan, vLanes, vMore, foot, kept);
    } else if (kind < 1.5) {
      c = asphalt(0.9, foot) * 1.05; float rim = vPlan.w - abs(vPlan.x);
      c = mix(c, vec3(0.7, 0.69, 0.66), line(rim, 0.14, foot) * clear(0.3, foot));
    } else if (kind < 2.5) c = walkway(vPlan.w - abs(vPlan.x), vPlan.y, 9.0, seed, foot) * 1.02;
    else if (kind < 3.5) {
      c = asphalt(seed * 0.6, foot);
      vec2 q = abs(vPlan.xy); float rim = vPlan.w - max(q.x, q.y), net_ = min(abs(fract((vPlan.x + vPlan.y) / 2.83) - 0.5), abs(fract((vPlan.x - vPlan.y) / 2.83) - 0.5)) * 2.0;
      float grid = ${HERE && !HERE.roads.hasGrid ? '0.0' : 'step(0.0, rim)'} * max(line(rim, 0.16, foot), line(net_, 0.1, foot)); // 黄色网格线，路口里不停车
      c = mix(c, vec3(0.86, 0.68, 0.26), grid * (0.6 + 0.25 * noise(vAt.xz / 1.3)) * clear(0.9, foot) * step(0.5, vPlan.w)); light = 0.34 * exp(-dot(vPlan.xy, vPlan.xy) / 130.0);
    } else if (kind < 4.5) {
      float side = vPlan.w - abs(vPlan.x), mark = max(line(side, 0.13, foot) * beat(vPlan.y, 0.5, 1.0), line(vPlan.z, 0.22, foot)); c = vec3(0.92); alpha = mark * 0.85 * clear(0.8, foot); if (alpha < 0.02) discard;
    } else if (kind < 5.5) {
      // 车位：每 2.5 米一道线，车头一侧封口；停久了的地方有油渍
      c = asphalt(0.75, foot) * 1.04; float stall = abs(fract(vPlan.y / 2.5 + 0.5) - 0.5) * 2.5, rim = vPlan.w - abs(vPlan.x);
      c *= 1.0 - 0.16 * smoothstep(0.55, 0.7, noise(vAt.xz / 0.8)) * smoothstep(1.0, 0.3, abs(vPlan.x)) * clear(0.8, foot);
      c = mix(c, vec3(0.9, 0.9, 0.87), max(line(stall, 0.05, foot), line(abs(vPlan.x - vPlan.w + 0.06), 0.05, foot)) * 0.8 * clear(0.5, foot) * step(0.0, rim)); light = 0.1;
    } else if (kind < 6.5) c = vec3(0.66, 0.655, 0.635) * (0.9 + 0.1 * noise(vAt.xz / 0.8)) * (1.0 - 0.25 * step(0.985, fract(vPlan.y)) * clear(0.1, foot));
    else if (kind > 7.5) {
      // 快速路：车道虚线长、间隔大，两边实线，路肩略浅
      float o = vPlan.z - vPlan.x, wide = vLanes.x * vLanes.z, edge = abs(o - vLanes.z * floor(o / vLanes.z + 0.5)), isInner = step(vLanes.z * 0.5, o) * step(o, wide - vLanes.z * 0.5);
      float white = max(line(edge, 0.08, foot) * isInner * beat(vPlan.y, 6.0, 15.0), max(line(abs(o), 0.09, foot), line(abs(o - wide), 0.09, foot))), rut = abs(abs(fract(o / vLanes.z) - 0.5) * vLanes.z - 0.8);
      c = asphalt(seed * 0.5, foot) * (1.0 - 0.07 * smoothstep(0.45, 0.1, rut) * step(0.0, o) * step(o, wide)) * mix(1.06, 1.0, step(0.0, o) * step(o, wide));
      // 分岔、汇入处两边车道线之间的导流线：斜条朝着来车
      float outM = o < 0.0 ? -o : o - wide, hatch = (o < 0.0 ? vLanes.y : vLanes.w) * step(0.3, outM);
      white = max(white, hatch * mix(0.35, smoothstep(0.5 - foot / 2.6, 0.5 + foot / 2.6, abs(fract((vPlan.y + outM * 1.1) / 2.6) - 0.5) * 2.0 + 0.12), clear(1.6, foot)));
      c = mix(c, vec3(0.92, 0.92, 0.89), white * (0.75 + 0.25 * noise(vAt.xz / 1.7)) * clear(0.75, foot));
      float away = (fract((vPlan.y - 15.0) / 40.0 + 0.5) - 0.5) * 40.0; light = 0.6 * exp(-away * away / 60.0); // 桥上的灯见 deckFixtures
    }
    else c = mix(vec3(0.33, 0.44, 0.27), vec3(0.5, 0.59, 0.35), noise(vAt.xz / 0.55) * 0.6 * clear(0.55, foot) + noise(vAt.xz / 3.0) * 0.4);
    ${'' /* 车行道扫过，雪堆在路缘两边，人行道上踩得斑驳 */}
    ${snowOn(`snowShare(kind, abs(vPlan.x) - vPlan.w, ${patchy('vAt.xz')})`)}
    if (kind < 6.5 || kind > 7.5) c = soak(c, foot);
    float fade = 1.0 - smoothstep(hazeM.x, hazeM.y, length(vSeen));
    gl_FragColor = vec4(haze(c) + (c * 0.9 + 0.1 * wet) * vec3(1.0, 0.86, 0.62) * light * night * 0.95 * fade, alpha * hole.w * smoothstep(hole.z, hole.z * 0.86, distance(vAt.xz, hole.xy)));
  }`, FLAT, { hole })

/** 各种路面盖几成雪：over 是出了路缘多远，worn 是斑驳 */
const SNOWED = (): string => (snowOn('0.0') && `float snowShare(float kind, float over, float worn) { return kind > 6.5 && kind < 7.5 ? 0.95 : kind < 0.5 ? (over > 0.0 ? max(smoothstep(1.5, 0.6, over), 0.7 * worn) : max(0.8 * smoothstep(-1.4, -0.2, over), 0.16 * worn)) : kind < 2.5 ? 0.15 + 0.6 * worn : kind > 5.5 && kind < 6.5 ? 0.5 : 0.12 * worn; }`)

/** 全网示意街道远看的样子：画法同上，镜头附近让给上面那一张 */
export const farPaint = (uniforms: CityUniforms, laneM: number, bikeM: number, halfRoadM: number, hole: Hole): ShaderMaterial => make(uniforms, `
  attribute vec2 across; attribute float halfM; attribute float alongM; attribute vec3 color; varying vec4 vPlan; varying float vWidePx; varying float vSeed; varying float vFar;
  uniform vec4 hole;
  void main() {
    float side = float(gl_VertexID & 1) * 2.0 - 1.0;
    vPlan = vec4(side * halfM, alongM, 60.0, ${halfRoadM.toFixed(2)}); vSeed = color.r; vWidePx = halfM * 2.0 * pxPerRad / length((modelViewMatrix * vec4(position, 1.0)).xyz); vFar = 0.0;
    put(position + vec3(across.x, 0.0, across.y) * halfM);
  }`, `
  varying vec4 vPlan; varying float vWidePx; varying float vSeed; uniform vec4 hole;
  ${GROUND}
  ${paving()}
  ${SNOWED()}
  void main() {
    float open = 1.0 - hole.w * smoothstep(hole.z, hole.z * 0.86, distance(vAt.xz, hole.xy)); if (open < 0.01) discard;
    openSlot();
    float foot = footM(), kept = 0.0, inM = abs(vPlan.x) - vPlan.w;
    vec3 c = inM > 0.0 ? walkway(inM, vPlan.y, 3.0, vSeed, foot) : marked(asphalt(vSeed, foot), vPlan, vec4(2.0, 0.0, ${laneM.toFixed(2)}, ${bikeM.toFixed(2)}), vec4(0.0), foot, kept);
    ${snowOn(`snowShare(0.0, inM, ${patchy('vAt.xz')})`)}
    c = soak(c, foot);
    float light = spot((fract(vPlan.y / 32.0) - 0.5) * 32.0, vPlan.x - vPlan.w + 1.2) + spot((fract(vPlan.y / 32.0 + 0.5) - 0.5) * 32.0, vPlan.x + vPlan.w - 1.2);
    gl_FragColor = vec4(haze(c) + c * vec3(1.0, 0.86, 0.62) * night * light * 0.95 * (1.0 - smoothstep(hazeM.x, hazeM.y, length(vSeen))), smoothstep(1.5, 5.0, vWidePx) * open);
  }`, FLAT, { hole })
