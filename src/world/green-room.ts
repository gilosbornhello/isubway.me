import { isNearSegment, type CityMask } from '../line/shanghai-mask.ts'
import type { AreaKind, RealRoad, StreetTile } from '../line/street-tiles.ts'
import type { Flat } from './city-geometry.ts'

// 真实街区里哪里放得下东西：不进楼、不压路、不下水，离轨道和地标远远的。

export interface Room {
  /** 以这里为中心、半径 reachM 的圆里没有楼、路、水和轨道 */
  isFree(x: number, z: number, reachM: number): boolean
  isInHouse(x: number, z: number, marginM: number): boolean
  isInWater(x: number, z: number): boolean
  /** 1：楼、路、国铁和广场；-1：田、树林、草地和水；0：没有地块，或是说明不了城乡的地块 */
  townAt(x: number, z: number): number
  /** 登记过的湖、江和海湾里：水面盖在街区上面，那里什么也不摆 */
  isInLake(x: number, z: number): boolean
  /** 离水边多少米；地面上的高速路从路边算起，另加 GRASSY.roadM。GRASSY.mostM 以外都算 GRASSY.mostM */
  grassyM(x: number, z: number): number
  isOnRoad(x: number, z: number, marginM: number): boolean
  /** 只算车走的一条，不算人行道 */
  isOnLane(x: number, z: number, marginM: number): boolean
  /** 离楼、桥边、站房和轨道最近的有多远，最多答到 mostM；在海、地标和水里是 0。只有量得出桥边的城才有 */
  spareM?(x: number, z: number, mostM: number): number
  /** 在埋得浅的大洞里面，洞顶比地面高：什么也不摆 */
  isInBore?(x: number, z: number): boolean
  /** 离轨道、高架路、地标和海都有 reachM 以上 */
  isClear(x: number, z: number, reachM: number): boolean
  /** 离贴地的轨道中线不到 KEEP_M + marginM。高架底下和有顶盖的不算 */
  isOnRail(x: number, z: number, marginM: number): boolean
  /** 和 isFree 一样，只是不躲地标那一圈：站前空地本来就在车站跟前 */
  isFreeAtStation(x: number, z: number, reachM: number): boolean
}
/** 路边人行道：大路宽，小区里的窄，步行路没有 */
export const walkOf = ({ class: kind }: Pick<RealRoad, 'class'>): number => (kind === 'motorway' || kind === 'trunk' ? 2 : kind === 'primary' || kind === 'secondary' || kind === 'tertiary' ? 4 : kind === 'residential' ? 2.5 : 0.4)

const CELL_M = 25
type Shape = { readonly ring: readonly Flat[]; readonly west: number; readonly east: number; readonly north: number; readonly south: number }
const shapeOf = (ring: readonly Flat[]): Shape => { const xs = ring.map((p) => p.x), zs = ring.map((p) => p.z); return { ring, west: Math.min(...xs), east: Math.max(...xs), north: Math.min(...zs), south: Math.max(...zs) } }
export function isInRing(ring: readonly Flat[], x: number, z: number): boolean {
  let inside = false, a = ring.at(-1)
  for (const b of ring) { if (a && a.z > z !== b.z > z && x < a.x + (z - a.z) / (b.z - a.z) * (b.x - a.x)) inside = !inside; a = b }
  return inside
}
/** 同一圈要问很多点时用：先看外框，多数点不必沿着圈走一遍 */
export function insideOf(ring: readonly Flat[]): (x: number, z: number) => boolean {
  const { west, east, north, south } = shapeOf(ring)
  return (x, z) => x >= west && x <= east && z >= north && z <= south && isInRing(ring, x, z)
}
function touches({ ring, west, east, north, south }: Shape, x: number, z: number, marginM: number): boolean {
  if (x < west - marginM || x > east + marginM || z < north - marginM || z > south + marginM) return false
  if (isInRing(ring, x, z)) return true
  if (marginM <= 0) return false
  let a = ring.at(-1)
  for (const b of ring) { if (a && isNearSegment(x, z, a.x, a.z, b.x, b.z, marginM)) return true; a = b }
  return false
}
/** 按格子存，只问附近几样 */
function createIndex<T>() {
  const cells = new Map<number, T[]>(), key = (i: number, j: number) => (i + 32768) * 65536 + j + 32768
  return {
    add(item: T, west: number, east: number, north: number, south: number): void {
      for (let i = Math.floor(west / CELL_M); i <= Math.floor(east / CELL_M); i++) for (let j = Math.floor(north / CELL_M); j <= Math.floor(south / CELL_M); j++) { const list = cells.get(key(i, j)); if (list) list.push(item); else cells.set(key(i, j), [item]) }
    },
    some(x: number, z: number, reachM: number, use: (item: T) => boolean): boolean {
      for (let i = Math.floor((x - reachM) / CELL_M); i <= Math.floor((x + reachM) / CELL_M); i++) for (let j = Math.floor((z - reachM) / CELL_M); j <= Math.floor((z + reachM) / CELL_M); j++) {
        const list = cells.get(key(i, j))
        if (list) for (const item of list) if (use(item)) return true
      }
      return false
    },
  }
}
/** 路和水最宽伸出去多远也查得到 */
const REACH_M = 6
/** 国铁股道两边让开这么宽，围墙和树都不压上去。推定 */
const TRACK_HALF_M = 2.6
/** 水边和高速路外侧留着草地：小于 leastM2 的水池不算。都是推定 */
const GRASSY = { mostM: 100, roadM: 10, leastM2: 600 } as const
const awayFrom = (x: number, z: number, a: Flat, b: Flat): number => { const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) }
const TOWN: Readonly<Partial<Record<AreaKind, number>>> = { railway: 1, plaza: 1, parking: 1, farmland: -1, wood: -1, grass: -1, water: -1, wetland: -1 }

/** isInLake：登记过的湖、江和海湾，画在街区上面。isOnRail：贴地的轨道。spareM：离桥边、站房和轨道多远。后两样见 Room */
export type RoomMask = Pick<CityMask, 'coverAt' | 'isOnLine'> & { isInLake?(x: number, z: number): boolean; spareM?(x: number, z: number, mostM: number): number; isInBore?(x: number, z: number): boolean; isOnRail?(x: number, z: number, marginM: number): boolean }
/** mask 只管海、地标、轨道和高架快速路。地标的铺地和山脚在里面记作水面 */
export function* createRoom(tiles: readonly StreetTile[], mask: RoomMask): Generator<void, Room> {
  const houses = createIndex<Shape>(), water = createIndex<Shape>(), lands = createIndex<{ readonly own: Shape; readonly town: number }>(), roads = createIndex<readonly [ax: number, az: number, bx: number, bz: number, halfM: number, laneM: number]>()
  const grassy = createIndex<readonly [a: Flat, b: Flat, lessM: number]>(), addGrassy = (points: readonly Flat[], lessM: number) => points.forEach((b, i) => { const a = points[i - 1]; if (a) grassy.add([a, b, lessM], Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.z, b.z), Math.max(a.z, b.z)) })
  const addLine = (points: readonly Flat[], halfM: number, laneM: number) => points.forEach((b, i) => { const a = points[i - 1]; if (a) roads.add([a.x, a.z, b.x, b.z, halfM, laneM], Math.min(a.x, b.x) - halfM, Math.max(a.x, b.x) + halfM, Math.min(a.z, b.z) - halfM, Math.max(a.z, b.z) + halfM) })
  for (const { buildings, areas, roads: ways, rail } of tiles) {
    for (const [i, { ring }] of buildings.entries()) { const own = shapeOf(ring); houses.add(own, own.west, own.east, own.north, own.south); if (i % 200 === 0) yield }
    for (const { kind, ring } of areas) {
      const own = shapeOf(ring), town = TOWN[kind]
      if (kind === 'water') {
        water.add(own, own.west, own.east, own.north, own.south)
        if ((own.east - own.west) * (own.south - own.north) > GRASSY.leastM2) addGrassy([...ring, ...ring.slice(0, 1)], 0)
      }
      if (town) lands.add({ own, town }, own.west, own.east, own.north, own.south)
    }
    for (const { points, tunnel } of rail?.tracks ?? []) if (!tunnel) addLine(points, TRACK_HALF_M, TRACK_HALF_M)
    yield
    for (const [k, road] of ways.entries()) {
      if (road.tunnel) continue
      addLine(road.points, road.widthM / 2 + walkOf(road), road.widthM / 2)
      if (road.class === 'motorway' && !road.bridge) addGrassy(road.points, road.widthM / 2 - GRASSY.roadM)
      if (k % 200 === 0) yield
    }
  }
  const isVacant = (x: number, z: number, reachM: number): boolean => !room.isOnRoad(x, z, reachM) && !room.isInHouse(x, z, reachM) && !water.some(x, z, Math.min(REACH_M, reachM), (own) => touches(own, x, z, reachM))
  const { spareM, isInBore } = mask
  /** 离最近的楼多远 */
  const houseM = (x: number, z: number, mostM: number): number => { let least = mostM; houses.some(x, z, mostM, (own) => { if (touches(own, x, z, least)) least = isInRing(own.ring, x, z) ? 0 : own.ring.reduce((m, b, i) => Math.min(m, awayFrom(x, z, own.ring.at(i - 1) ?? b, b)), least); return least === 0 }); return least }
  const room: Room = {
    ...(isInBore && { isInBore }),
    ...(spareM && { spareM: (x: number, z: number, mostM: number): number => houseM(x, z, spareM(x, z, mostM)) }),
    isInHouse: (x, z, marginM) => houses.some(x, z, marginM, (own) => touches(own, x, z, marginM)),
    isInLake: (x, z) => mask.isInLake?.(x, z) ?? false,
    isInWater: (x, z) => room.isInLake(x, z) || water.some(x, z, 0, (own) => touches(own, x, z, 0)),
    townAt(x, z) {
      if (room.isInHouse(x, z, 0) || room.isOnRoad(x, z, 0)) return 1
      let town = 0
      lands.some(x, z, 0, (land) => { if (touches(land.own, x, z, 0)) town = land.town; return false })
      return town
    },
    grassyM(x, z) {
      if (room.isInWater(x, z)) return 0
      let least: number = GRASSY.mostM
      grassy.some(x, z, GRASSY.mostM, ([a, b, lessM]) => { least = Math.min(least, Math.max(0, awayFrom(x, z, a, b) - lessM)); return false })
      return least
    },
    isOnRoad: (x, z, marginM) => roads.some(x, z, Math.max(0, marginM), ([ax, az, bx, bz, halfM]) => halfM + marginM > 0 && isNearSegment(x, z, ax, az, bx, bz, halfM + marginM)),
    isOnLane: (x, z, marginM) => roads.some(x, z, marginM, ([ax, az, bx, bz, , laneM]) => isNearSegment(x, z, ax, az, bx, bz, laneM + marginM)),
    isFree: (x, z, reachM) => isVacant(x, z, reachM) && room.isClear(x, z, reachM),
    isFreeAtStation: (x, z, reachM) => isVacant(x, z, reachM) && !mask.isOnLine(x, z, reachM) && mask.coverAt(x, z, reachM) !== 'sea',
    isOnRail: (x, z, marginM) => mask.isOnRail?.(x, z, marginM) ?? false,
    isClear: (x, z, reachM) => !['sea', 'landmark', 'water', 'track', 'road'].includes(mask.coverAt(x, z, reachM)),
  }
  return room
}
