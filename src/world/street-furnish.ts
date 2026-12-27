import { spanBridges } from '../line/span-bridges.ts'
import type { RealSpot, StreetTile } from '../line/street-tiles.ts'
import { isStood } from './bridge-style.ts'
import { chance } from './city-districts.ts'
import { HERE, IS_LEFT } from './city-style.ts'
import type { Flat } from './city-geometry.ts'
import { pointOn } from './city-street-plan.ts'
import { isStreetDeck, type DeckLine, type Decks } from './street-deck.ts'
import { VEHICLE_M, type VehicleKind } from './street-flow.ts'
import type { FixtureKind } from './street-models.ts'
import { isEntering, isLeaving, hashOf, isSketch, lampRow, milesOf, nearestOn, spotOn, walkPhases, type Net, type Node, type Road, type Way } from './street-net.ts'
import { cornersOf, KERB_M } from './street-paint.ts'
import { turned } from './street-side.ts'

// 街具摆在哪里。都靠着路缘一侧的设施带，不挡行人走的那一道；同一处总是同一批。种类和疏密按街景定，都是示意。

export interface Fixture extends Flat { readonly kind: FixtureKind | VehicleKind; readonly y: number; readonly turnRad: number; readonly tone: number; /** 三边各拉长几倍 */ readonly size?: readonly [number, number, number]; /** 左右对调着摆，见 city-streets.ts 的 turned */ readonly isTurned?: boolean }
/** 要按相位变色的灯 */
export interface Lamp extends Flat { readonly y: number; readonly turnRad: number; readonly node: Node; /** 车灯给相位；行人灯给哪几个相位能走 */ readonly phase: number; readonly walks: readonly number[] | null }
export interface Plate extends Flat { readonly y: number; readonly turnRad: number; readonly name: string }
export interface Furniture { readonly fixtures: Fixture[]; readonly lamps: Lamp[]; readonly plates: Plate[]; readonly stops: Fixture[] }

/** 各种街每隔多少米一件，0 是没有。推定，只管看着像 */
type Habit = Readonly<Partial<Record<'bin' | 'hydrant' | 'cabinet' | 'mailbox' | 'bench' | 'locker' | 'kiosk' | 'planter' | 'bikes' | 'camera', number>>> & { readonly isFenced?: boolean; readonly hoarding?: number }
const CITY: Habit = { bin: 62, hydrant: 105, cabinet: 140, mailbox: 430, bench: 96, bikes: 105, camera: 210, kiosk: 420, locker: 0, planter: 58, isFenced: true, hoarding: 0.05 }
const HABITS: Readonly<Record<string, Habit>> = {
  centre: { ...CITY, planter: 34, bikes: 80, kiosk: 300 }, lane: { ...CITY, planter: 0, bikes: 70, kiosk: 260, isFenced: false }, avenue: CITY, estate: { ...CITY, locker: 170, bikes: 84, planter: 90, isFenced: false },
  campus: { ...CITY, bikes: 46, bench: 60, kiosk: 0, hoarding: 0.02 }, tech: { ...CITY, planter: 40, kiosk: 0, mailbox: 0, hoarding: 0.1 }, works: { bin: 190, hydrant: 90, cabinet: 110, camera: 160, bikes: 260, hoarding: 0.16 }, port: { hydrant: 100, cabinet: 130, camera: 130, hoarding: 0.12 },
  river: { ...CITY, bench: 38, cabinet: 220, kiosk: 0, hoarding: 0.03 }, park: { ...CITY, bench: 34, cabinet: 260, kiosk: 0, hoarding: 0 }, town: { ...CITY, locker: 210, bikes: 120, hoarding: 0.12, isFenced: false }, village: { bin: 170, hydrant: 210, cabinet: 240, bench: 260, bikes: 320 }, field: { cabinet: 420, bin: 520 },
}
/** 占路缘多长，摆之前先看有没有空 */
const LONG_M: Readonly<Partial<Record<FixtureKind, number>>> = { cabinet: 1.6, bench: 2, locker: 3.8, kiosk: 3.4, planter: 2.2, busStop: 12, bin: 1.2 }

export function* furnish(net: Net, spots: readonly RealSpot[], isKept: (road: Road) => boolean, sketchStops: readonly Flat[] = []): Generator<void, Furniture> {
  const out: Furniture = { fixtures: [], lamps: [], plates: [], stops: [] }, { fixtures, lamps, plates, stops } = out, roads = net.roads.filter((road) => road.paint === 'street' && isKept(road))
  const busStops = spots.filter((s) => s.kind === 'busStop').flatMap((spot) => { const own = nearestRoad(roads, spot.at, 22); return own ? [{ ...own, spot }] : [] })
  for (const [k, road] of roads.entries()) {
    if (k % 25 === 24) yield
    const fromM = road.cut[0], toM = road.lengthM - road.cut[1], { halfM, kind } = road, habit: Habit = { ...(HABITS[kind.id] ?? CITY), ...HERE?.fixtures.habits }, id = road.id % 1e9
    for (const sign of [1, -1] as const) {
      const walkM = sign === 1 ? road.walkR : road.walkL
      if (walkM === 0) continue
      const taken: [number, number][] = [], isQuiet = isSketch(road) && sign === -1
      const put = (what: Fixture['kind'], m: number, outM: number, tone: number, more: { readonly turn?: number; readonly size?: readonly [number, number, number]; readonly y?: number } = {}): Fixture => {
        // 高架的柱子也立在路缘边上：碰上就顺着街让一步
        while (HERE && !isVehicle(what) && m < toM && isStood(turned(spotOn(road, m, sign * (halfM + outM))), what === 'busStop' ? 2 : 0.4)) m++
        const p = spotOn(road, m, sign * (halfM + outM)), own: Fixture = { kind: what, x: p.x, y: more.y ?? KERB_M, z: p.z, turnRad: p.turnRad + (sign === 1 ? 0 : Math.PI) + (more.turn ?? 0), tone, ...(more.size && { size: more.size }) }; fixtures.push(own); return own
      }
      const isFree = (m: number, longM: number) => m - longM / 2 > fromM + 9 && m + longM / 2 < toM - 9 && taken.every(([a, b]) => m + longM / 2 < a || m - longM / 2 > b)
      const take = (m: number, longM: number) => { taken.push([m - longM / 2 - 0.5, m + longM / 2 + 0.5]) }
      for (const { road: own, m, sideM, spot } of busStops) if (own === road && Math.sign(sideM) === sign && isFree(m, 12)) { take(m, 12); stops.push(put('busStop', m, 0.92, chance(id, Math.round(spot.at.x) & 1023, 230))) }
      for (const at of sketchStops) { const m = nearestOn(road, at), p = spotOn(road, m, sign * (halfM + 0.92)); if (isSketch(road) && Math.hypot(p.x - at.x, p.z - at.z) < 3) take(m, 12) }
      // 灯先占位置：路面上一圈圈的光按同样的里程算，见 street-paint.ts
      const { startM, everyM, count, isBoth } = lampRow(road)
      if (sign === 1 || isBoth) for (let i = 0; i < count - (sign === 1 ? 0 : 1); i++) { const m = fromM + startM + (i + (sign === 1 ? 0 : 0.5)) * everyM; put('lamp', m, 0.45, 0.5); take(m, 0.6) }
      const wires = HERE?.fixtures.wires
      // 电线杆只立一边，两根之间拉线；拐弯处一档一档接着
      if (wires && !isSketch(road) && sign === (chance(id, 7, 310) < 0.5 && road.walkL > 0 ? -1 : 1) && chance(road.salt, 7, 311) < (wires.shares[road.rank] ?? 0) && toM - fromM > 24) {
        const gaps = Math.max(1, Math.round((toM - fromM - 6) / wires.everyM)), stands = Array.from({ length: gaps + 1 }, (_, i) => fromM + 3 + (toM - fromM - 6) * i / gaps).filter((m) => { const p = spotOn(road, m); return wires.bare.every(([x, z, reachM]) => Math.hypot(p.x - x, (IS_LEFT ? -p.z : p.z) - z) > reachM) })
        stands.forEach((m, i) => {
          const own = put('wirePole', m, wires.outM, 0.5), before = stands[i - 1]
          take(m, 0.6)
          if (i % wires.boxEvery === 1) put('wireBox', m, wires.outM, 0.5)
          if (before === undefined || m - before > wires.everyM * 1.6) return
          const from = spotOn(road, before, sign * (halfM + wires.outM)), longM = Math.hypot(own.x - from.x, own.z - from.z)
          fixtures.push({ kind: 'wire', x: (own.x + from.x) / 2, y: KERB_M, z: (own.z + from.z) / 2, turnRad: Math.atan2(own.z - from.z, own.x - from.x), tone: 0.5, size: [longM, 1, 1] })
        })
      }
      const row = (what: FixtureKind, everyM: number | undefined, outM: number, use: number, turn = 0): void => {
        if (!everyM || isQuiet && !['cabinet', 'camera', 'planter'].includes(what)) return
        const longM = LONG_M[what] ?? 0.6
        for (let i = 0; i * everyM < toM - fromM; i++) { const m = fromM + (i + 0.15 + 0.7 * chance(id * 2 + (sign === 1 ? 1 : 0), i, use)) * everyM; if (isFree(m, longM)) { take(m, longM); put(what, m, outM, chance(id, i, use + 1), { turn }) } }
      }
      row('kiosk', walkM >= 3.4 ? habit.kiosk : 0, 1.15, 231); row('locker', habit.locker, 0.75, 233); row('cabinet', habit.cabinet, 0.6, 235); row('bench', habit.bench, 0.6, 237); row('bin', habit.bin, 0.55, 239)
      row('planter', habit.planter, 0.65, 241); row('hydrant', habit.hydrant, 0.45, 243); row('mailbox', habit.mailbox, 0.5, 245); row('camera', habit.camera, 0.4, 247)
      if (habit.bikes && !isQuiet) for (let i = 0; i * habit.bikes < toM - fromM; i++) {
        // 一堆共享单车，斜着排开，偶尔歪一辆
        const count = 5 + Math.floor(10 * chance(id, i, 249)), m = fromM + (i + 0.2 + 0.6 * chance(id, i * 2 + (sign === 1 ? 1 : 0), 250)) * habit.bikes, tone = chance(id, i, 251)
        if (!isFree(m, count * 0.62)) continue
        take(m, count * 0.62)
        for (let b = 0; b < count; b++) put('shareBike', m + (b - count / 2) * 0.62, 0.95, b % 7 === 5 ? (tone + 0.4) % 1 : tone, { turn: 1.05 + 0.16 * (chance(id + b, i, 252) - 0.5) })
      }
      // 机非护栏，路口和车站留口子
      if (habit.isFenced && (road.bikeM >= 2.2 || (HERE && road.parkM === 0)) && road.rank >= 3 && (sign === 1 || road.back > 0)) for (let m = fromM + 16; m + 9.6 < toM - 14; m += 9.6) if (chance(id, Math.round(m), 253) < 0.93 && taken.every(([a, b]) => b - a < 11 || m + 9.6 < a || m > b)) put('railing', m + 4.8, -road.bikeM - 0.02, chance(id, 1, 254), { y: 0, size: [9.5, 1, 1] })
      // 工地围挡：占人行道最外一条，走的那一道还空着
      if (habit.hoarding && !isQuiet && toM - fromM > 90 && chance(id, sign + 2, 255) < habit.hoarding) { const middleM = (fromM + toM) / 2, tone = chance(id, 5, 256); for (let i = -4; i <= 4; i++) put('hoarding', middleM + i * 4, walkM + 0.35, tone); for (let i = -3; i <= 3; i++) put('cone', middleM + i * 5.5, -0.25, 0.5, { y: 0 }) }
      // 停车位里停着的车，格子和标线对齐
      if (road.parkM > 0) for (let i = 0; (i + 1) * 6.2 < toM - fromM - 11; i++) if ((i + 0.5) * 6.2 > 13 && chance(id * 2 + (sign === 1 ? 1 : 0), i, 257) < (HERE?.roads.parking.full ?? 0.72)) { const pick = chance(id, i * 2 + (sign === 1 ? 1 : 0), 258), what: VehicleKind = pick < 0.6 ? 'sedan' : pick < 0.88 ? 'suv' : 'van'; put(what, fromM + (i + 0.5) * 6.2, -(HERE ? 1.05 : road.parkM / 2 + 0.02), chance(id, i, 259), { y: 0 }) }
    }
  }
  yield
  const isOpen = (at: Flat, spareM: number) => roads.every((road) => { const p = spotOn(road, nearestOn(road, at)); return Math.hypot(p.x - at.x, p.z - at.z) > road.halfM + spareM })
  for (const { kind, at } of spots) if (kind === 'subwayEntrance' && isOpen(at, 3)) { const near = nearestRoad(roads, at, 60); fixtures.push({ kind: 'metroGate', x: at.x, y: 0, z: at.z, turnRad: near ? spotOn(near.road, near.m).turnRad : 0, tone: 0.5 }) }
  yield
  for (const node of net.nodes.values()) if (node.legs.some(({ road }) => isKept(road))) equip(node, out)
  return out
}
// ---- 水面和地铁出入口 ----

/** 街区里的水面，加上登记过的湖和江。路从桥上过，桥上只留灯、护栏和信号，别的不摆 */
export function createWater(tiles: readonly StreetTile[], isInLake: (x: number, z: number) => boolean = () => false): (at: Flat) => boolean {
  const rings = tiles.flatMap(({ areas }) => areas).filter(({ kind }) => kind === 'water').map(({ ring }) => ({ ring, west: Math.min(...ring.map((p) => p.x)), east: Math.max(...ring.map((p) => p.x)), north: Math.min(...ring.map((p) => p.z)), south: Math.max(...ring.map((p) => p.z)) }))
  return ({ x, z }) => isInLake(x, z) || rings.some(({ ring, west, east, north, south }) => {
    if (x < west || x > east || z < north || z > south) return false
    let isIn = false
    ring.forEach((a, i) => { const b = ring.at(i - 1) ?? a; if (a.z > z !== b.z > z && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) isIn = !isIn })
    return isIn
  })
}
/** 资料里的房子占着的地方 */
export function footprints(tiles: readonly StreetTile[]): (at: Flat) => boolean {
  const CELL_M = 60, cells = new Map<string, { readonly ring: readonly Flat[] }[]>()
  for (const { buildings } of tiles) for (const { ring } of buildings) {
    const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z)
    for (let i = Math.floor(Math.min(...xs) / CELL_M); i <= Math.floor(Math.max(...xs) / CELL_M); i++) for (let j = Math.floor(Math.min(...zs) / CELL_M); j <= Math.floor(Math.max(...zs) / CELL_M); j++) { const key = `${i},${j}`, own = cells.get(key); if (own) own.push({ ring }); else cells.set(key, [{ ring }]) }
  }
  return ({ x, z }) => (cells.get(`${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`) ?? []).some(({ ring }) => { let isIn = false; ring.forEach((a, i) => { const b = ring.at(i - 1) ?? a; if (a.z > z !== b.z > z && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) isIn = !isIn }); return isIn })
}
const ON_BRIDGES: ReadonlySet<Fixture['kind']> = new Set(['lamp', 'railing', 'signalPole', 'walkPole', 'signPole', 'camera'])
export const standsDry = (isWet: (at: Flat) => boolean) => (own: Fixture): boolean => ON_BRIDGES.has(own.kind) || !isWet(own)
/**
 * 出入口的位置是真的，周围的地没有资料时是示意的，可能正好画成一口塘。所以从人行道铺一片地到门口；
 * 没有资料、又离路太远的，铺不到就不摆。返回要摆的出入口和铺装。
 */
export function entrancesOf(spots: readonly RealSpot[], ways: readonly Way[], isReal: (at: Flat) => boolean, isWet: (at: Flat) => boolean): { readonly gates: readonly RealSpot[]; readonly aprons: readonly Way[] } {
  const gates: RealSpot[] = [], aprons: Way[] = [], streets = ways.filter(({ paint }) => paint === 'street').map((way) => ({ way, points: way.points, at: milesOf(way.points) })), HALF_M = 5.2, DEEP_M = 3.6
  for (const spot of spots) {
    if (spot.kind !== 'subwayEntrance' || isWet(spot.at)) continue
    let edgeM = Infinity, from: Flat = spot.at, way: Way | null = null
    for (const line of streets) { const p = spotOn(line, nearestOn(line, spot.at)), awayM = Math.hypot(spot.at.x - p.x, spot.at.z - p.z) - line.way.halfM; if (awayM < edgeM) { edgeM = awayM; from = p; way = line.way } }
    if (edgeM > (isReal(spot.at) ? 60 : 24)) { if (isReal(spot.at)) gates.push(spot); continue }
    gates.push(spot)
    if (!way || edgeM < 1 || edgeM > 24) continue
    const reachM = edgeM + way.halfM, ux = (spot.at.x - from.x) / reachM, uz = (spot.at.z - from.z) / reachM, at = (m: number): Flat => ({ x: from.x + ux * m, z: from.z + uz * m })
    const pad = (paint: 'path' | 'lawn', moreM: number): Way => ({ ...way, id: (paint === 'path' ? 5e14 : 6e14) + hashOf(`${spot.at.x},${spot.at.z}`), points: [at(way.halfM + 0.4), at(reachM + DEEP_M + moreM)], rank: paint === 'path' ? 0 : -1, paint, fwd: 0, back: 0, halfM: HALF_M + moreM, bikeM: 0, parkM: 0, medianM: 0, walkL: 0, walkR: 0, gapL: 0, name: null, ends: [-1, -1] })
    aprons.push(pad('path', 0), ...(isReal(spot.at) ? [] : [pad('lawn', 9)]))
  }
  return { gates, aprons }
}
function nearestRoad(roads: readonly Road[], at: Flat, withinM: number): { readonly road: Road; readonly m: number; readonly sideM: number } | null {
  let best = withinM, found: { readonly road: Road; readonly m: number; readonly sideM: number } | null = null
  for (const road of roads) {
    if (road.points.every((p) => Math.abs(p.x - at.x) > withinM + 400 || Math.abs(p.z - at.z) > withinM + 400)) continue
    const m = nearestOn(road, at), p = spotOn(road, m), awayM = Math.hypot(p.x - at.x, p.z - at.z)
    if (awayM < best) { best = awayM; found = { road, m, sideM: (at.z - p.z) * Math.cos(p.turnRad) - (at.x - p.x) * Math.sin(p.turnRad) } }
  }
  return found
}
/** 灯杆在 (x, z)，灯箱在杆子左边多远、多高，与 street-models.ts 的 signalPole 一致 */
const CAR_LAMPS = [[-5.7, 5.4], [-3.2, 5.4], [0.3, 2.7]] as const
/** 路口的灯、路牌和护桩 */
function equip(node: Node, { fixtures, lamps, plates }: Furniture): void {
  const id = node.id % 1e9
  if (node.hasLamps) for (const arm of node.arms) {
    if (arm.phase < 0) continue
    const { enter } = arm
    if (enter && enter.road.stop[enter.end]) {
      // 灯立在路口对面，司机停在线后看得见；对面没有路就立在自己这边
      const opposite = node.kind === 'mid' ? null : node.arms.find((other) => other !== arm && other.leave && Math.cos(other.angle - arm.angle) < -0.8), far = opposite?.leave
      const { road, way, m } = far ? { road: far.road, way: isLeaving(far), m: far.end === 0 ? far.road.cut[0] + 0.8 : far.road.lengthM - far.road.cut[1] - 0.8 } : { road: enter.road, way: isEntering(enter), m: enter.end === 1 ? enter.road.lengthM - enter.road.cut[1] - 0.4 : enter.road.cut[0] + 0.4 }
      const p = spotOn(road, m, way * (road.halfM + 0.6)), turnRad = p.turnRad + (way === 1 ? 0 : Math.PI)
      fixtures.push({ kind: 'signalPole', x: p.x, y: KERB_M, z: p.z, turnRad, tone: 0.5 })
      for (const [aside, y] of HERE?.fixtures.signal.car ?? CAR_LAMPS) lamps.push({ x: p.x - Math.cos(turnRad) * 0.15 - Math.sin(turnRad) * aside, z: p.z - Math.sin(turnRad) * 0.15 + Math.cos(turnRad) * aside, y: KERB_M + y, turnRad, node, phase: arm.phase, walks: null })
    }
  }
  for (const { road, end, sign, walks, m } of zebrasOf(node)) if (node.hasLamps) {
    const p = spotOn(road, m, sign * (road.halfM + 0.5)), turnRad = p.turnRad + sign * Math.PI / 2
    fixtures.push({ kind: 'walkPole', x: p.x, y: KERB_M, z: p.z, turnRad, tone: 0.5 })
    lamps.push({ x: p.x - Math.cos(turnRad) * 0.15, z: p.z - Math.sin(turnRad) * 0.15, y: KERB_M + (HERE?.fixtures.signal.walkY ?? 2.35), turnRad, node, phase: end, walks })
  }
  // 安全岛端头立一根警示柱
  for (const { road, end } of node.legs) if (road.medianM > 0.8 && road.zebra[end]) { const p = spotOn(road, end === 0 ? road.cut[0] + 0.6 : road.lengthM - road.cut[1] - 0.6); fixtures.push({ kind: 'bollard', x: p.x, y: 0.24, z: p.z, turnRad: 0, tone: 0.5 }) }
  if (node.kind === 'mid') return
  for (const [i, { inner, outer, a, b }] of cornersOf(node.legs).entries()) {
    if (outer.length === 0) continue
    if (node.kind === 'cross' && (HERE?.fixtures.hasBollards ?? true)) for (const k of [2, 3, 4, 5]) { const p = inner[k], q = outer[k]; if (p && q) fixtures.push({ kind: 'bollard', x: p.x + (q.x - p.x) * 0.14, y: KERB_M, z: p.z + (q.z - p.z) * 0.14, turnRad: 0, tone: 0.5 }) }
    const p = inner[1], q = outer[1]
    if (!p || !q || i % 2 === 1 || (!a.road.name && !b.road.name)) continue
    const at = { x: p.x + (q.x - p.x) * 0.2, z: p.z + (q.z - p.z) * 0.2 }
    fixtures.push({ kind: 'signPole', ...at, y: KERB_M, turnRad: 0, tone: chance(id, i, 260) })
    for (const [k, leg] of [a, b].entries()) if (leg.road.name) plates.push({ ...at, y: KERB_M + 2.55 + k * 0.42, turnRad: leg.angle, name: leg.road.name })
  }
}
export interface Zebra { readonly node: Node; readonly road: Road; readonly end: 0 | 1; /** 从哪一侧出发 */ readonly sign: 1 | -1; readonly walks: readonly number[]; /** 斑马线中间的里程 */ readonly m: number }
const walkCache = new WeakMap<Node, readonly Zebra[]>()
export function zebrasOf(node: Node): readonly Zebra[] {
  const kept = walkCache.get(node)
  if (kept) return kept
  const own = node.arms.flatMap((arm): Zebra[] => {
    if (arm.phase < 0) return []
    const walks = walkPhases(node, arm)
    return walks.length === 0 ? [] : arm.legs.filter(({ road, end }) => road.zebra[end]).flatMap(({ road, end }) => ([1, -1] as const).filter((sign) => (sign === 1 ? road.walkR : road.walkL) > 0).map((sign) => ({ node, road, end, sign, walks, m: end === 0 ? road.cut[0] + 3.2 : road.lengthM - road.cut[1] - 3.2 })))
  })
  walkCache.set(node, own)
  return own
}

// ---- 高架路和匝道 ----

/** 声屏障、伸缩缝、灯、门架和分岔口的防撞桶。护栏本身在 street-deck.ts 的网格里 */
export function* deckFixtures(decks: readonly DeckLine[], shapes: Decks, near: Flat, reachM: number): Generator<void, Fixture[]> {
  const out: Fixture[] = [], SPAN_M = 10
  // 过江大桥上没有上海高架那种声屏障和门架；只有一条车道的灯会立到股道边
  const isSpan = spanBridges().length > 0
  let seen = 0
  for (const deck of decks) if (!isStreetDeck(deck)) for (let m = SPAN_M / 2; m < deck.lengthM; m += SPAN_M) {
    if (seen++ % 24 === 23) yield
    const p = pointOn(deck, m)
    if (p.y < 1.4 || Math.hypot(p.x - near.x, p.z - near.z) > reachM) continue
    const shape = shapes.shapeAt(deck, m), next = shapes.shapeAt(deck, m + SPAN_M), k = Math.floor(m / SPAN_M), { halfM, lanes } = shape
    if (shape.right - shape.left < 0.5) continue
    const put = (kind: FixtureKind, offM: number, more: Partial<Fixture> = {}): void => { out.push({ kind, x: p.x - Math.sin(p.turnRad) * offM, z: p.z + Math.cos(p.turnRad) * offM, y: p.y, turnRad: p.turnRad, tone: 0.5, ...more }) }
    // 灯立在外侧，两幅之间的一侧留给中央隔离
    const lampSide = shape.wallR && shape.freeR >= shape.freeL ? 1 : shape.wallL ? -1 : shape.wallR ? 1 : 0
    if (k % 4 === 1 && lampSide !== 0 && !(isSpan && lanes < 2)) put('deckLamp', lampSide * (halfM - 0.12), { turnRad: p.turnRad + (lampSide === 1 ? 0 : Math.PI) })
    for (const sign of [1, -1] as const) {
      const isWalled = sign === 1 ? shape.wallR && next.wallR : shape.wallL && next.wallL, isGore = sign === 1 ? shape.goreR : shape.goreL
      if (!isSpan && isWalled && (sign === 1 ? shape.freeR : shape.freeL) > 12 && chance(deck.id, Math.floor(m / 240) * 2 + (sign === 1 ? 1 : 0), 261) < 0.4) put('soundWall', sign * (halfM - 0.12), { size: [SPAN_M - 0.12, 1, 1] })
      // 导流线走到头，两边护栏接上的地方
      if (isGore && !(sign === 1 ? next.goreR : next.goreL) || !isGore && (sign === 1 ? next.goreR : next.goreL) && (sign === 1 ? shape.wallR : shape.wallL)) put('crashDrum', sign * (halfM + 0.1))
    }
    if (k % 3 === 0) put('joint', (shape.left + shape.right) / 2, { y: p.y + 0.08, size: [1, 1, Math.max(0.5, shape.right - shape.left - 1)] })
    if (!isSpan && lanes >= 2 && shape.wallL && shape.wallR && k % 70 === 33) put('gantry', 0, { size: [1, 1, halfM * 2 - 0.3], tone: chance(deck.id, k, 262) })
  }
  return out
}
export const isVehicle = (kind: Fixture['kind']): kind is VehicleKind => kind in VEHICLE_M
