import { chance } from './city-districts.ts'
import { HERE } from './city-style.ts'
import type { Flat } from './city-geometry.ts'
import { tideShare, type Tide } from './street-flow.ts'
import { zebrasOf, type Fixture, type Zebra } from './street-furnish.ts'
import type { Body } from './street-models.ts'
import { CYCLE_S, isSketch, milesOf, PHASE_S, spotOn, type Lift, type Net, type Road } from './street-net.ts'
import { cornersOf, KERB_M } from './street-paint.ts'

// 街上的人：沿人行道走的、过街的、等车的。只在人行道和绿灯时的斑马线上，不进车道、不翻护栏、不进轨道。
// 位置直接由时间算出。人行道一段接一段，每段分成 16 的倍数个格子，走到下一段还是同一个人。
// 每条人行道上两股人相对着走，有单个的、并排的、三个一起的，有的走走停停；另有站着看手机、说话的。

const CELL_M = 3, KINDS_OF_PEOPLE = 16
/** 每种街上人有多密。推定 */
const CROWD: Readonly<Record<string, number>> = { centre: 0.95, lane: 0.72, avenue: 0.56, estate: 0.62, campus: 0.66, tech: 0.36, works: 0.14, port: 0.05, river: 0.42, park: 0.46, town: 0.36, village: 0.22, field: 0.07 }
interface Walk { readonly points: readonly Flat[]; readonly at: readonly number[]; readonly lengthM: number; readonly cells: number; readonly crowd: number; readonly isLoose: readonly [boolean, boolean]; readonly middle: Flat; readonly reachM: number; /** 走的人左右各能散开多少 */ readonly roomM: number; readonly seed: number; readonly isQuiet: boolean; /** 抬起来的路 */ readonly lift?: Lift }
export interface Footways { readonly walks: readonly Walk[]; readonly zebras: readonly Zebra[]; /** 一直站着等的，见 street-gates.ts */ readonly waits?: readonly Body[] }

/** 走的人的中线离人行道外沿多远。街具靠着路缘，不去挤 */
const lineIn = (walkM: number): number => Math.max(Math.min(1.12, walkM * 0.42), walkM - (HERE?.roads.walk.lineM ?? walkM))
/** isBuilt：这里是不是房子。转角画得比真的圆，走线会贴到墙根门前的台阶上，那种转角不绕过去，人走到路口前就停 */
export function footwaysOf(net: Net, isBuilt?: (at: Flat) => boolean): Footways {
  const arcs = new Map<string, readonly Flat[]>(), walks: Walk[] = [], linked = new Set<string>()
  for (const node of net.nodes.values()) if (node.kind !== 'mid') for (const { a, b, inner, outer } of cornersOf(node.legs)) if (outer.length > 0 && !a.road.isShut && !b.road.isShut) {
    const walkM = a.end === 0 ? a.road.walkR : a.road.walkL, hasLine = HERE?.roads.walk.lineM, inM = lineIn(walkM)
    const arcAt = (m: number): Flat[] => inner.map((p, i) => { const q = outer[i] ?? p, t = m / Math.max(walkM, hasLine ? Math.hypot(q.x - p.x, q.z - p.z) : 0); return { x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t } }).reverse()
    if (hasLine && isBuilt && arcAt(walkM - inM * 0.4).some((p) => isBuilt(p))) continue
    arcs.set(`${a.road.id}:${a.end}`, arcAt(walkM - inM))
    // 转角的人行道斜着量更宽。门前有台阶的城，离路缘还是走直段那么远，不往房子那边绕
    // b 的那一侧走到这里接得上
    linked.add(`${b.road.id}:${b.end}`)
  }
  for (const road of net.roads) if (road.paint === 'street' && !road.isShut) for (const end of [0, 1] as const) {
    // 往前走时房子在右手边：右侧从头走到尾，左侧从尾走到头
    const side = end === 0 ? 1 : -1, walkM = side === 1 ? road.walkR : road.walkL
    if (walkM < 1.5) continue
    const own = arcs.get(`${road.id}:${end}`), crowd = (CROWD[road.kind.id] ?? 0.4) * (isSketch(road) && side === -1 ? 0.35 : 1) * (road.rank <= 2 ? 0.7 : 1)
    const points = [...(own ?? []), ...sideLine(road, side, walkM - lineIn(walkM))], at = milesOf(points), lengthM = at.at(-1) ?? 0, middle = points[points.length >> 1]
    if (lengthM < 30 || !middle) continue
    walks.push({ points, at, lengthM, cells: KINDS_OF_PEOPLE * Math.max(1, Math.round(lengthM / KINDS_OF_PEOPLE / CELL_M)), crowd, isLoose: [!own && !isMidEnd(net, road, end), !linked.has(`${road.id}:${1 - end}`) && !isMidEnd(net, road, end === 0 ? 1 : 0)], middle, reachM: Math.max(...points.map((p) => Math.hypot(p.x - middle.x, p.z - middle.z))), roomM: Math.min(0.72, lineIn(walkM) - 0.3), seed: road.id % 1e9 * 2 + end, isQuiet: isSketch(road) && side === -1, ...(road.lift && { lift: road.lift }) })
  }
  return { walks, zebras: [...net.nodes.values()].flatMap(zebrasOf) }
}
const isMidEnd = (net: Net, road: Road, end: 0 | 1): boolean => net.nodes.get(road.ends[end])?.kind === 'mid'
function sideLine(road: Road, side: 1 | -1, outM: number): Flat[] {
  const fromM = road.cut[0], toM = road.lengthM - road.cut[1], miles = [fromM, ...road.at.filter((m) => m > fromM + 0.5 && m < toM - 0.5), toM], line = miles.map((m) => { const p = spotOn(road, m, side * (road.halfM + outM)); return { x: p.x, z: p.z } })
  return side === 1 ? line : line.reverse()
}
const fade = (m: number, overM: number): number => Math.max(0, Math.min(1, m / overM))

/** 一起走的人。whos 是这一组的第几个人、比领头的落后几格、往旁边让多少 */
interface Walker { readonly who: number; readonly group: number; readonly lagCells: number; readonly aside: number }
const SPEED_MS = [1.3, 1.16] as const
/** 两股人里各有哪些组合。一组占两格，隔多远、几个人都不一样 */
const STREAMS = SPEED_MS.map((_, stream): readonly Walker[] => Array.from({ length: KINDS_OF_PEOPLE / 2 }, (_, group) => {
  const pick = chance(group, stream, 280), startCells = 1.1 * (chance(group, stream, 281) - 0.5), lane = chance(group, stream, 282), many = pick < 0.6 ? 1 : pick < 0.9 ? 2 : 3
  return Array.from({ length: many }, (_, i): Walker => ({ who: group * 2, group, lagCells: startCells + (i === 2 ? 0.34 : 0.05 * i), aside: many === 1 ? 0.12 + 0.8 * lane : i === 2 ? 0.55 : i * 0.86 + 0.1 }))
}).flat())
/** 走走停停：停下来几秒，再走快一点赶回来，整段路还是按时走完。返回落后多少秒、停住几成 */
function pauseOf(group: number, stream: number, timeS: number): { readonly lateS: number; readonly still: number } {
  if (chance(group, stream, 283) > 0.55) return { lateS: 0, still: 0 }
  const everyS = 80 + 70 * chance(group, stream, 284), stopS = 5 + 8 * chance(group, stream, 285), CATCH = 3.2, own = timeS + everyS * chance(group, stream, 286), t = own - everyS * Math.floor(own / everyS)
  return t < stopS ? { lateS: t, still: fade(t, 0.6) * fade(stopS - t, 0.6) } : { lateS: Math.max(0, stopS - (t - stopS) / CATCH), still: 0 }
}

export function* peopleNear({ walks, zebras, waits = [] }: Footways, stops: readonly Fixture[], { x, z }: Flat, reachM: number, timeS: number, tide: Tide): Generator<Body> {
  const share = tideShare(tide), pauses = STREAMS.map((_, stream) => Array.from({ length: KINDS_OF_PEOPLE / 2 }, (_, group) => pauseOf(group, stream, timeS)))
  for (const walk of walks) {
    if (Math.hypot(walk.middle.x - x, walk.middle.z - z) > reachM + walk.reachM) continue
    const { cells, lengthM, crowd, roomM } = walk, cellM = lengthM / cells
    for (const [stream, walkers] of STREAMS.entries()) for (const { who, group, lagCells, aside } of walkers) {
      if (chance(group, stream, 287) > crowd * share * 0.68) continue
      const { lateS = 0, still = 0 } = pauses[stream]?.[group] ?? {}, speed = SPEED_MS[stream] ?? 1.2, wentM = (timeS - lateS) * speed, beat = wentM / CELL_M - lagCells
      for (let w = who + KINDS_OF_PEOPLE * Math.ceil((beat - cells - who) / KINDS_OF_PEOPLE); w <= beat; w += KINDS_OF_PEOPLE) {
        const isOn = stream === 0, m = (isOn ? beat - w : cells - beat + w) * cellM
        // 各靠自己的右边。停下来的再往边上让一点
        const offM = (isOn ? 1 : -1) * (aside * roomM + 0.16 * still), p = spotOn(walk, Math.max(0, Math.min(lengthM, m)), offM)
        if (Math.hypot(p.x - x, p.z - z) > reachM) continue
        const shown = Math.min(walk.isLoose[0] ? fade(m, 5) : 1, walk.isLoose[1] ? fade(lengthM - m, 5) : 1), tone = chance(who + Math.round(aside * 40), stream, 271)
        if (shown > 0.03) yield { x: p.x, y: KERB_M + (walk.lift?.(p) ?? 0), z: p.z, turnRad: p.turnRad + (isOn ? 0 : Math.PI) + still * (tone < 0.5 ? 0.9 : -0.7), tone, stepRad: wentM / 0.72 * Math.PI + tone * 27, stride: 1 - still, shown }
      }
    }
    yield* lingering(walk, { x, z }, reachM, share)
  }
  for (const zebra of zebras) {
    const middle = spotOn(zebra.road, zebra.m)
    if (Math.hypot(middle.x - x, middle.z - z) <= reachM) yield* crossing(zebra, timeS, share)
  }
  for (const own of waits) if (own.tone < share * 1.4 && Math.hypot(own.x - x, own.z - z) <= reachM) yield own
  for (const stop of stops) if (Math.hypot(stop.x - x, stop.z - z) <= reachM) for (let i = 0; i < 7; i++) {
    // 等车的人站在棚下，身子轻轻晃
    const seed = Math.round(stop.x * 4) ^ Math.round(stop.z * 4)
    if (chance(seed, i, 272) > 0.75 * share) continue
    const along = -3.6 + i * 1.02 + 0.4 * chance(seed, i, 273), across = -0.42 + 0.26 * chance(seed, i, 274), c = Math.cos(stop.turnRad), s = Math.sin(stop.turnRad)
    yield { x: stop.x + along * c - across * s, y: KERB_M, z: stop.z + along * s + across * c, turnRad: stop.turnRad - Math.PI / 2 + 0.9 * (chance(seed, i, 275) - 0.5) + 0.12 * Math.sin(timeS * 0.5 + i), tone: chance(seed, i, 276), stepRad: 0, stride: 0, shown: 1 }
  }
}

/** 站着的：靠墙看手机的，两个人面对面说话的。隔一段才有一处 */
function* lingering({ lengthM, crowd, seed, isQuiet, roomM, ...line }: Walk, { x, z }: Flat, reachM: number, share: number): Generator<Body> {
  const EVERY_M = 34
  if (!isQuiet) for (let i = 0; (i + 1) * EVERY_M < lengthM - 6; i++) {
    if (chance(seed, i, 288) > crowd * share * 0.42) continue
    const m = (i + 0.35 + 0.5 * chance(seed, i, 289)) * EVERY_M, isPair = chance(seed, i, 290) < 0.5, p = spotOn(line, m, roomM + 0.24)
    if (Math.hypot(p.x - x, p.z - z) > reachM) continue
    const c = Math.cos(p.turnRad), s = Math.sin(p.turnRad), tone = chance(seed, i, 291), y = KERB_M + (line.lift?.(p) ?? 0)
    // 单个的背靠墙朝着街，两个的面对面
    if (!isPair) yield { x: p.x, y, z: p.z, turnRad: p.turnRad - Math.PI / 2 + (tone - 0.5), tone, stepRad: 0, stride: 0, shown: 1 }
    else for (const sign of [1, -1]) yield { x: p.x + c * 0.42 * sign, y, z: p.z + s * 0.42 * sign, turnRad: p.turnRad + (sign === 1 ? Math.PI : 0), tone: (tone + sign * 0.31 + 1) % 1, stepRad: 0, stride: 0, shown: 1 }
  }
}

const WALK_MS = 1.35
/** 从街边走来、在路缘等、绿灯过街、走开。整趟都算在一个周期里 */
function* crossing({ node, road, end, sign, walks, m: middleM }: Zebra, timeS: number, share: number): Generator<Body> {
  const crowd = (CROWD[road.kind.id] ?? 0.4) * share, count = Math.round(1 + 6 * crowd), inward = end === 0 ? 1 : -1, wideM = road.halfM * 2 + 1.3, crossS = wideM / Math.max(WALK_MS, wideM / 15.5), COME_M = 9
  // 一个周期只取第一个能走的相位，太宽、一次走不完的不走
  const phase = walks[0]
  if (phase === undefined || wideM > 30) return
  const startS = node.startS + phase * PHASE_S + 1.2
  for (let batch = Math.floor((timeS - startS) / CYCLE_S); batch <= Math.floor((timeS - startS) / CYCLE_S) + 1; batch++) for (let i = 0; i < count; i++) {
    const seed = road.id % 1e9 * 4 + end * 2 + (sign === 1 ? 1 : 0), key = batch * 16 + i
    if (chance(seed, key, 277) > 0.35 + crowd * 0.6) continue
    const early = 3 + 34 * chance(seed, key, 278), sinceS = timeS - startS - batch * CYCLE_S - (i % 3) * 0.45, comeS = COME_M / WALK_MS, laneM = -1.35 + (i % 4) * 0.8 + (sign === 1 ? 0 : 0.36), waitOutM = 0.62 + 0.62 * Math.floor(i / 4), goS = crossS * (wideM + waitOutM) / wideM
    if (sinceS < -early - comeS || sinceS > goS + comeS) continue
    // along 是沿路离路口方向，out 是离路中线多远（出发一侧为正）
    let along = laneM, out = road.halfM + waitOutM, turn = 0, stride = 1, shown = 1
    if (sinceS < -early) { along = laneM + (-early - sinceS) * WALK_MS; turn = 1; shown = fade(COME_M - along + laneM, 1.5) }
    else if (sinceS < 0) stride = 0
    else if (sinceS < goS) out -= sinceS * (wideM + waitOutM) / goS
    else { along = laneM + (sinceS - goS) * WALK_MS; out = -(road.halfM + 0.65); turn = -1; shown = fade(COME_M - along + laneM, 1.5) }
    const p = spotOn(road, middleM + inward * along, sign * out), ahead = p.turnRad - sign * Math.PI / 2, outward = p.turnRad + (inward === 1 ? 0 : Math.PI)
    yield { x: p.x, y: Math.abs(out) > road.halfM ? KERB_M : 0.01, z: p.z, turnRad: turn === 0 ? ahead : turn === 1 ? outward + Math.PI : outward, tone: chance(seed, key, 279), stepRad: sinceS * WALK_MS / 0.72 * Math.PI, stride, shown }
  }
}
