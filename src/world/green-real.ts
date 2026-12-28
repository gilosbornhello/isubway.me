import type { AreaKind, BuildingUse, RealArea, RealRoad, StreetTile } from '../line/street-tiles.ts'
import { chance } from './city-districts.ts'
import { isShanghai } from '../line/city-facts.ts'
import type { Flat } from './city-geometry.ts'
import { realBody, type FrontWall } from './building-body.ts'
import { frontsOf } from './building-fronts.ts'
import { frameOf, GRASS_M, type Frame, type Paving, type Plot } from './green-ground.ts'
import { crownOf, type Placement, type Tree } from './green-layer.ts'
import { fillTile, type Parked } from './green-fill.ts'
import { insideOf, isInRing, type Room } from './green-room.ts'
import { THINGS } from './green-shapes.ts'
import { LAID } from './ground-style.ts'
import { drawn, DYE, HERE, SHANGHAI } from './green-species.ts'
import { fenceReachM } from './rail-fence.ts'
import { KEEP_M } from './street-clear.ts'

// 有真实街道数据的一格里长什么、摆什么。地块、水面、路和楼的位置来自 OpenStreetMap；
// 除了标明的单棵树和大门，树、围墙和小件都是按地块用途示意的，只放在空处。

export interface Grown { readonly plots: readonly Plot[]; readonly paving: Paving; readonly trees: readonly Tree[]; readonly things: readonly Placement[]; /** 停车场和装卸区里停着的 */ readonly cars: readonly Parked[] }

/** 这么大的广场是空的铺装，只立灯，不撒树，也不排花坛和停车。一座广场在地图上常切成几块，隔着不到 gapM 的合起来算；小于 partM2 的多半是人行道，只有叠在大广场上才算。三个数都是推定的画面口径 */
const VAST = { leastM2: 10_000, partM2: 2000, gapM: 20 } as const
/** a 有没有一个角离 b 的边不到 VAST.gapM */
const isBy = (a: readonly Flat[], b: readonly Flat[]): boolean => a.some((p) => b.some((to, i) => {
  const from = b.at(i - 1) ?? to, dx = to.x - from.x, dz = to.z - from.z, t = Math.max(0, Math.min(1, ((p.x - from.x) * dx + (p.z - from.z) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(p.x - from.x - dx * t, p.z - from.z - dz * t) < VAST.gapM
}))
/** 每块后面的外框是和它连着的最大一块的 */
function* vastOf(areas: readonly RealArea[]): Generator<void, ReadonlyMap<RealArea, Frame>> {
  const plazas = areas.filter(({ kind }) => kind === 'plaza').map((area) => ({ area, ring: area.ring, m2: areaOf(area.ring), frame: frameOf(area.ring) })), parts = plazas.filter(({ m2 }) => m2 >= VAST.partM2), vast = new Map<RealArea, Frame>()
  const meets = (a: (typeof plazas)[number], b: (typeof plazas)[number], gapM: number): boolean => Math.hypot(a.frame.x - b.frame.x, a.frame.z - b.frame.z) < Math.hypot(a.frame.halfX, a.frame.halfZ) + Math.hypot(b.frame.halfX, b.frame.halfZ) + gapM && (isOver(a.ring, b.ring) || gapM > 0 && (isBy(a.ring, b.ring) || isBy(b.ring, a.ring)))
  for (const own of parts) {
    let sum = own.m2, main = own
    for (const other of parts) if (other !== own && (sum < VAST.leastM2 || other.m2 > main.m2) && meets(own, other, VAST.gapM)) { sum += other.m2; if (other.m2 > main.m2) main = other }
    if (sum >= VAST.leastM2) vast.set(own.area, main.frame)
    yield
  }
  const whole = parts.filter(({ area }) => vast.has(area))
  for (const own of plazas) { const main = own.m2 < VAST.partM2 && whole.find((other) => meets(own, other, 0)); if (main) vast.set(own.area, main.frame) }
  yield
  return vast
}
const GREENS: readonly AreaKind[] = ['park', 'garden', 'grass', 'wood']
/** 大广场的外圈在资料里常把里面登记的绿地也盖住：这些绿地挪到它上面，照常铺草。比广场还大的不算在里面 */
function greensOver(areas: readonly RealArea[], vast: ReadonlyMap<RealArea, Frame>): readonly RealArea[] {
  const squares = areas.flatMap((area, i) => (vast.has(area) ? [{ i, ring: area.ring, m2: areaOf(area.ring) }] : []))
  if (squares.length === 0) return areas
  const level = (area: RealArea, i: number): number => { if (!GREENS.includes(area.kind)) return i; const { x, z } = frameOf(area.ring), m2 = areaOf(area.ring); return Math.max(i, ...squares.filter((own) => own.m2 > m2 && isInRing(own.ring, x, z)).map((own) => own.i + 0.5)) }
  return areas.map((area, i) => ({ area, at: level(area, i) })).sort((a, b) => a.at - b.at).map(({ area }) => area)
}
/** 每种地块里平均多少平方米一棵树 */
const TREE_M2: Readonly<Partial<Record<AreaKind, number>>> = { wood: 62, garden: 120, park: 135, grass: 230, residential: 300, school: 520, commercial: 750, plaza: 520, industrial: 950, parking: 420 }
const STREET_CLASSES: readonly string[] = ['primary', 'secondary', 'tertiary', 'residential'] satisfies RealRoad['class'][]
/** 衡山路、常熟路一带的梧桐区：街上种悬铃木，两边树冠连成荫。范围是推定的一个圆，衡山路站是原点 */
const SHADY = { x: 300, z: -600, reachM: 2300 } as const
const areaOf = (ring: readonly Flat[]): number => Math.abs(ring.reduce((sum, b, i) => { const a = ring[(i + ring.length - 1) % ring.length] ?? b; return sum + a.x * b.z - b.x * a.z }, 0)) / 2

/** 沿一条边等距地走：每步的位置、朝向，和往右手边的方向 */
function* along(a: Flat, b: Flat, everyM: number): Generator<{ readonly x: number; readonly z: number; readonly turnRad: number; readonly side: Flat }> {
  const long = Math.hypot(b.x - a.x, b.z - a.z), many = Math.floor(long / everyM), ux = (b.x - a.x) / (long || 1), uz = (b.z - a.z) / (long || 1)
  for (let k = 0; k < many; k++) { const m = (k + 0.5) / many * long; yield { x: a.x + ux * m, z: a.z + uz * m, turnRad: Math.atan2(uz, ux), side: { x: -uz, z: ux } } }
}
const edgesOf = (ring: readonly Flat[]): (readonly [Flat, Flat])[] => ring.map((a, i) => [a, ring[(i + 1) % ring.length] ?? a])
/** 外框里的一点：u 顺长边，v 顺短边 */
const inFrame = ({ x, z, turnRad }: Frame, u: number, v: number): Flat => ({ x: x + u * Math.cos(turnRad) - v * Math.sin(turnRad), z: z + u * Math.sin(turnRad) + v * Math.cos(turnRad) })

/** 由股道外扩出来的边是一级级的台阶：连着的短边只留中点，就成了斜线。长边和切口不动 */
const STEP_M = 20
export function unstepped(ring: readonly Flat[]): readonly Flat[] {
  const out = ring.flatMap((b, i) => {
    const a = ring[(i + ring.length - 1) % ring.length] ?? b, c = ring[(i + 1) % ring.length] ?? b, isShort = (p: Flat, q: Flat) => Math.hypot(q.x - p.x, q.z - p.z) < STEP_M
    return [...(isShort(a, b) ? [] : [b]), ...(isShort(b, c) ? [{ x: (b.x + c.x) / 2, z: (b.z + c.z) / 2 }] : isShort(a, b) ? [b] : [])]
  })
  return out.length < 3 ? ring : out
}
/** 数据在格子边上切开、带洞的切成几块：切口不是真的边，不镶边、不立围墙 */
function realEdges(area: RealArea, same: readonly RealArea[], [west, north, east, south]: StreetTile['box']): boolean[] {
  const isOn = (v: number, w: number, line: number) => Math.abs(v - line) < 0.6 && Math.abs(w - line) < 0.6
  return edgesOf(area.ring).map(([a, b]) => {
    if (isOn(a.x, b.x, west) || isOn(a.x, b.x, east) || isOn(a.z, b.z, north) || isOn(a.z, b.z, south)) return false
    const long = Math.hypot(b.x - a.x, b.z - a.z) || 1, x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, dx = -(b.z - a.z) / long * 0.8, dz = (b.x - a.x) / long * 0.8, out = isInRing(area.ring, x + dx, z + dz) ? -1 : 1
    return !same.some((other) => other !== area && isInRing(other.ring, x + dx * out, z + dz * out))
  })
}

interface Site { readonly area: RealArea; /** 盖在它上面的地块 */ readonly above: readonly RealArea[]; /** 这一格里的铁路用地 */ readonly yards: readonly (readonly Flat[])[]; readonly frame: Frame; readonly m2: number; /** 大广场，见 VAST */ readonly isVast: boolean; readonly edges: readonly boolean[]; readonly room: Room; readonly trees: Tree[]; readonly things: Placement[] }
const put = ({ things }: Pick<Site, 'things'>, kind: Placement['kind'], at: Flat, turnRad: number, more: Partial<Placement> = {}): void => { things.push({ kind, x: at.x, z: at.z, turnRad, tone: chance(Math.floor(at.x * 4), Math.floor(at.z * 4), 80), ...more }) }
const treeAt = (x: number, z: number, sizeM: number, species: string, tone: number): Tree => ({ x, z, eastWestM: sizeM, northSouthM: sizeM, heightM: sizeM * 1.25, baseM: 0, turnRad: tone * 6, kind: 'mass', tone, species })

/** 上面叠着湿地：底下公园、草地的树和花丛不长进水洼里 */
const isMarshy = ({ above }: Site, { x, z }: Flat): boolean => above.some(({ kind, ring }) => kind === 'wetland' && isInRing(ring, x, z))
/** 在地块里试几处空地，找到就返回 */
function openSpot(site: Site, seed: number, reachM: number): Flat | null {
  const { area, frame, room, things } = site
  for (let i = 0; i < 14; i++) {
    const p = inFrame(frame, (chance(area.id, seed * 32 + i, 81) - 0.5) * frame.halfX * 1.7, (chance(area.id, seed * 32 + i, 82) - 0.5) * frame.halfZ * 1.7)
    if (isInRing(area.ring, p.x, p.z) && room.isFree(p.x, p.z, reachM) && !things.slice(-24).some((own) => Math.hypot(own.x - p.x, own.z - p.z) < reachM * 2) && !isMarshy(site, p)) return p
  }
  return null
}
/** 沿真的边立一圈。让开路口和压在线上的楼 */
function enclose({ area, edges, room, things }: Site, kind: 'wall' | 'fence' | 'hedge', stepM: number): void {
  edgesOf(area.ring).forEach(([a, b], i) => { if (edges[i]) for (const { x, z, turnRad } of along(a, b, stepM)) if (room.isFree(x, z, 0.6)) put({ things }, kind, { x, z }, turnRad, kind === 'hedge' ? {} : { scale: [Math.min(1.25, Math.hypot(b.x - a.x, b.z - a.z) / Math.floor(Math.hypot(b.x - a.x, b.z - a.z) / stepM) / stepM), 1, 1] }) })
}
const YARD_GAP_M = 14
/** 铁路用地顺着股道的两边隔一段立墙、隔一段立防护栏，两头是股道出去的地方，不拦 */
function encloseYard(site: Site): void {
  const { ring } = site.area, turn = site.frame.turnRad, own: Placement[] = []
  for (const kind of ['wall', 'fence'] as const) enclose({ ...site, things: own, edges: edgesOf(ring).map(([a, b], i) => {
    const isSide = Math.abs(Math.cos(Math.atan2(b.z - a.z, b.x - a.x) - turn)) > 0.5
    return site.edges[i] === true && isSide && chance(Math.floor(a.x / 90), Math.floor(a.z / 90), 108) < 0.6 === (kind === 'wall')
  }) }, kind, 6)
  // 推出来的用地会伸到别的地块底下，那一段看不见，不拦；两块铁路用地挨着的，中间也不拦
  const isBetween = ({ x, z, turnRad }: Placement) => [-YARD_GAP_M, -YARD_GAP_M / 2, YARD_GAP_M / 2, YARD_GAP_M].some((m) => site.yards.some((yard) => yard !== ring && isInRing(yard, x - Math.sin(turnRad) * m, z + Math.cos(turnRad) * m)))
  site.things.push(...own.filter((p) => !site.above.some((area) => isInRing(area.ring, p.x, p.z)) && !isBetween(p)))
}
function scatter(site: Site, perM2: number): void {
  const { area, frame, room, trees } = site, stepM = Math.sqrt(perM2), isPark = area.kind === 'park' || area.kind === 'wood' || area.kind === 'garden'
  for (let u = -frame.halfX, i = 0; u < frame.halfX; u += stepM, i++) for (let v = -frame.halfZ, j = 0; v < frame.halfZ; v += stepM, j++) {
    const key = area.id * 7 + i, pick = (use: number) => chance(key, j, use), p = inFrame(frame, u + pick(83) * stepM, v + pick(84) * stepM), sizeM = 5.4 + 3.4 * pick(85)
    if (!isInRing(area.ring, p.x, p.z) || !room.isFree(p.x, p.z, sizeM * 0.42 + 0.4) || isMarshy(site, p)) continue
    const isByWater = isPark && [0, 1, 2, 3].some((k) => room.isInWater(p.x + 9 * Math.cos(k * 1.57), p.z + 9 * Math.sin(k * 1.57)))
    const { mixes } = HERE, sort = isByWater ? drawn(mixes.water, pick(86)) : isPark ? drawn(area.kind === 'wood' ? mixes.wood : mixes.park, pick(87) < 0.7 ? chance(Math.floor(p.x / 48), Math.floor(p.z / 48), 88) : pick(89)) : drawn(mixes.yard, pick(87) < 0.6 ? chance(area.id, 1, 88) : pick(89))
    trees.push(treeAt(p.x, p.z, sizeM, sort, pick(90)))
  }
}
const place = (site: Site, kinds: readonly (readonly [kind: Placement['kind'], reachM: number])[], from = 0): void => kinds.forEach(([kind, reachM], i) => { const p = openSpot(site, from + i, reachM); if (p) put(site, kind, p, site.frame.turnRad + (chance(site.area.id, from + i, 91) < 0.5 ? 0 : Math.PI / 2), kind === 'bed' || kind === 'ball' ? { dye: ([DYE.pink, DYE.yellow, DYE.violet, DYE.photinia] as const)[Math.floor(chance(site.area.id, from + i, 92) * 4)] ?? DYE.pink } : {}) })
const many = (site: Site, kind: Placement['kind'], reachM: number, count: number, from: number): void => place(site, Array.from({ length: Math.min(40, Math.floor(count)) }, () => [kind, reachM] as const), from)

const DRESS: Readonly<Partial<Record<AreaKind, (site: Site) => void>>> = {
  residential(site) {
    enclose(site, chance(site.area.id, 0, 93) < 0.45 ? 'wall' : 'fence', 6)
    if (site.m2 > 5000) place(site, [['bikes', 5], ['bins', 4], ['gym', 4.2], ['bench', 1.2], ['bench', 1.2]])
    if (site.m2 > 14_000) place(site, [['slide', 4], ['pavilion', 3.4], ['pergola', 4.4], ['bed', 2.6], ['bed', 2.6], ['bikes', 5], ['rock', 1.6], ['bikes', 5]], 8)
    many(site, 'ball', 1, site.m2 / 900, 40)
    many(site, 'lamp', 0.5, site.m2 / 1600, 90)
  },
  park(site) {
    place(site, [['pavilion', 3.6], ['pergola', 4.6], ['bed', 2.6], ['bed', 2.6], ['rock', 1.8]])
    for (const [k, [kind, reachM, per]] of ([['bench', 1.2, 1300], ['lamp', 0.5, 1200], ['ball', 1, 420], ['bed', 2.6, 6000], ['rock', 1.8, 9000], ['pavilion', 3.6, 42_000]] as const).entries()) many(site, kind, reachM, site.m2 / per, 10 + k * 45)
  },
  garden(site) { enclose(site, 'hedge', 3); many(site, 'ball', 0.9, site.m2 / 160, 10); many(site, 'bed', 2.6, site.m2 / 900, 60); place(site, [['bench', 1.2]]) },
  grass(site) { many(site, 'ball', 0.9, site.m2 / 420, 10) },
  plaza(site) { if (!site.isVast) { many(site, 'bed', 2.6, site.m2 / 900, 5); many(site, 'bench', 1.2, site.m2 / 500, 50) } many(site, 'lamp', 0.5, site.m2 / 500, 95) },
  parking(site) { enclose(site, 'hedge', 3) },
  school(site) { enclose(site, 'fence', 6); place(site, [['bikes', 5], ['bed', 2.6], ['bed', 2.6], ['pergola', 4.4]]); many(site, 'ball', 1, site.m2 / 1500, 20) },
  industrial(site) { enclose(site, 'wall', 6); many(site, 'stack', 3.4, site.m2 / 6000, 5) },
  construction(site) { enclose(site, 'wall', 6); place(site, [['digger', 5], ['cabin', 5.4], ['stack', 3.4]]); many(site, 'stack', 3.4, site.m2 / 2500, 10); many(site, 'cabin', 5.4, site.m2 / 14_000, 60); many(site, 'digger', 5, site.m2 / 16_000, 110) },
  railway: encloseYard,
  farmland(site) { many(site, 'vines', 2.6, site.m2 / 1500, 5) },
  pitch(site) {
    const { frame: f, room } = site, isStadium = f.halfX > 66 && f.halfZ > 32, turn = f.turnRad
    if (isStadium) {
      const goalX = Math.min(f.halfX - f.halfZ + f.halfZ * 0.28, 52.5)
      for (const side of [-1, 1]) { const p = inFrame(f, goalX * side, 0); if (!room.isInHouse(p.x, p.z, 1)) put(site, 'goal', p, turn - side * Math.PI / 2) }
      return
    }
    // 和 green-ground.ts 里 court 的排法一样
    const nx = Math.max(1, Math.floor(f.halfX * 2 / 32)), nz = Math.max(1, Math.floor(f.halfZ * 2 / 19)), wide = f.halfX * 2 / nx, deep = f.halfZ * 2 / nz, reachM = Math.min(14, wide / 2 - 1)
    if (nx * nz <= 24) for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) for (const side of [-1, 1]) { const p = inFrame(f, (i + 0.5) * wide - f.halfX + side * (reachM - 1.2), (j + 0.5) * deep - f.halfZ); if (isInRing(site.area.ring, p.x, p.z) && !room.isInHouse(p.x, p.z, 1)) put(site, 'hoop', p, turn + side * Math.PI / 2) }
    if (chance(site.area.id, 1, 94) < 0.8) edgesOf(site.area.ring).forEach(([a, b]) => { for (const { x, z, turnRad } of along(a, b, 6)) if (!room.isInHouse(x, z, 0.4) && !room.isOnRoad(x, z, -0.4)) put(site, 'fence', { x, z }, turnRad, { scale: [1, 1.7, 1] }) })
  },
  wetland(site) { many(site, 'reed', 1.2, site.m2 / 300, 5) },
  water: dressWater,
}
/** 栏杆、岸边的芦苇和荷叶；窄的河浜隔一段架一座小桥 */
function dressWater(site: Site): void {
  const { area, edges, room, m2 } = site, isRiver = m2 > 60_000
  let nextBridgeM = 60
  edgesOf(area.ring).forEach(([a, b], i) => {
    if (!edges[i]) return
    for (const { x, z, turnRad, side } of along(a, b, 4)) {
      if (room.isInLake(x, z)) continue
      const inward = isInRing(area.ring, x + side.x * 0.5, z + side.z * 0.5) ? 1 : -1, at = (byM: number): Flat => ({ x: x + side.x * inward * byM, z: z + side.z * inward * byM }), key = [Math.floor(x * 2), Math.floor(z * 2)] as const, bank = at(-0.75)
      if (!room.isOnRoad(bank.x, bank.z, 0) && !room.isInHouse(bank.x, bank.z, 0.3) && !room.isInWater(bank.x, bank.z)) put(site, 'rail', bank, turnRad)
      if (!isRiver && chance(...key, 95) < 0.42) { const isLotus = chance(...key, 96) >= 0.62, own = at(isLotus ? 1.9 : 1.1), far = at(isLotus ? 4.2 : 2); if (room.isInWater(own.x, own.z) && room.isInWater(far.x, far.z)) put(site, isLotus ? 'lotus' : 'reed', own, turnRad, { scale: [1.1, 0.8 + 0.4 * chance(...key, 97), 1] }) }
      nextBridgeM -= 4
      if (nextBridgeM > 0) continue
      let wideM = 3
      while (wideM < 24 && room.isInWater(at(wideM).x, at(wideM).z)) wideM++
      const far = at(wideM + 1.2), near = at(-1.2)
      if (wideM > 4 && wideM < 24 && room.isFree(far.x, far.z, 0.2) && room.isFree(near.x, near.z, 0.2)) { put(site, 'bridge', at(wideM / 2), turnRad + Math.PI / 2, { scale: [wideM + 3, 2, 2.4], baseM: 0 }); nextBridgeM = 170 } else nextBridgeM = 24
    }
  })
}

const HEDGED: readonly BuildingUse[] = ['slab', 'tower', 'office', 'school', 'hospital', 'public', 'house']
const CANOPIED: readonly BuildingUse[] = ['office', 'mall', 'hospital', 'public', 'school']
/** 楼脚下：绿篱、球形灌木，住宅南边的晾衣架，端头的车棚 */
function dressHouse({ id, ring, use }: StreetTile['buildings'][number], room: Room, things: Placement[]): void {
  const site = { things }, frame = frameOf(ring), isFlat = frame.halfX > 9
  if (HEDGED.includes(use)) edgesOf(ring).forEach(([a, b], i) => {
    if (Math.hypot(b.x - a.x, b.z - a.z) < 8 || chance(id, i, 98) < 0.2) return
    let k = 0
    for (const { x, z, turnRad, side } of along(a, b, 3)) {
      const out = isInRing(ring, x + side.x * 0.5, z + side.z * 0.5) ? -1 : 1, p = { x: x + side.x * out * 1.75, z: z + side.z * out * 1.75 }
      // 隔几段留一个单元门的口子
      if (k++ % 6 === 3 || !room.isFree(p.x, p.z, 0.55)) continue
      if (chance(id, i * 64 + k, 99) < 0.13) put(site, 'ball', p, turnRad, { dye: chance(id, k, 100) < 0.5 ? DYE.photinia : DYE.hedge })
      else put(site, 'hedge', p, turnRad, chance(id, i, 101) < 0.18 ? { dye: DYE.photinia } : {})
    }
  })
  // 大楼的门开在最长的一面，门上一片雨棚。哪一面有门没有资料
  if (CANOPIED.includes(use) && frame.halfX > 11) for (const s of chance(id, 5, 102) < 0.5 ? [1, -1] : [-1, 1]) {
    const p = inFrame(frame, 0, s * (frame.halfZ + 1.7)), front = inFrame(frame, 0, s * (frame.halfZ + 4.5))
    if (!room.isInHouse(p.x, p.z, 0.8) && room.isFree(front.x, front.z, 1)) { put(site, 'canopy', p, frame.turnRad + (s > 0 ? 0 : Math.PI)); break }
  }
  if ((use === 'slab' || use === 'lane' || use === 'house') && isFlat) for (const u of [-0.55, 0.1, 0.6]) {
    const south = Math.cos(frame.turnRad) >= 0 ? 1 : -1, p = inFrame(frame, u * frame.halfX, south * (frame.halfZ + 4))
    if (chance(id, Math.round(u * 10), 102) < 0.5 && room.isFree(p.x, p.z, 1.6)) put(site, 'washing', p, frame.turnRad)
  }
  if (use === 'slab') { const p = inFrame(frame, frame.halfX + 3.4, 0); if (chance(id, 3, 102) < 0.35 && room.isFree(p.x, p.z, 2.6)) put(site, 'bikes', p, frame.turnRad + Math.PI / 2) }
}

/** 用地大过这么多、楼占地不到这么多成，就不是整片铺装。推定 */
const OPEN = { leastM2: 12_000, built: 0.16 } as const
const PAVED: readonly AreaKind[] = ['commercial', 'residential']
/** 楼脚下铺多宽。车站门前是站前空地，宽得多。都是推定 */
const APRON_M = 5, STATION_APRON_M = 42
/** 没有登记用地的空地上，高楼脚下整片铺装往外伸 wideM，外面再围 greenM 一条绿化。写了铺面的城才这样。tallM 照建筑设计防火规范里高层公共建筑的 24 m，两个宽度是推定 */
export const FOOT = { tallM: 24, wideM: 14, sightM: 30, greenM: 3.2 } as const
/** 楼外面一圈铺装：把外框顺着自己的朝向放宽 */
function apronOf(ring: readonly Flat[], wideM: number = APRON_M): Flat[] {
  const { x, z, turnRad, halfX, halfZ } = frameOf(ring), c = Math.cos(turnRad), s = Math.sin(turnRad)
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => { const u = i * (halfX + wideM), v = j * (halfZ + wideM); return { x: x + u * c - v * s, z: z + u * s + v * c } })
}
/** 店门前到街边这么宽不立围墙、不种绿篱、不停自行车。和 building-fronts.ts 找沿街墙的范围一样宽 */
const SHOP_CLEAR_M = 15, SHOP_ASIDE_M = 1.2
/** 点在不在某家店的门前 */
export const isAtShop = (shops: readonly FrontWall[], x: number, z: number): boolean => shops.some(({ a, b, outX, outZ }) => {
  const long = Math.hypot(b.x - a.x, b.z - a.z) || 1, along = ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / long, out = (x - a.x) * outX + (z - a.z) * outZ
  return along > -SHOP_ASIDE_M && along < long + SHOP_ASIDE_M && out > -1 && out < SHOP_CLEAR_M
})
/** 开着店的墙。和画楼用同一套规则，门面在哪里，空就让在哪里 */
export function* shopsOf(tile: StreetTile): Generator<void, FrontWall[]> {
  const facesStreet = frontsOf(tile.roads), shops: FrontWall[] = []
  for (const [i, house] of tile.buildings.entries()) { shops.push(...realBody(house, facesStreet)?.walls.filter(({ hasShops }) => hasShops) ?? []); if (i % 12 === 0) yield }
  return shops
}
const NOT_AT_SHOP: readonly Placement['kind'][] = ['wall', 'fence', 'hedge', 'ball', 'bed', 'bikes', 'bins', 'washing', 'gym', 'slide', 'pergola', 'pavilion', 'rock', 'stack', 'cabin', 'digger', 'crates', 'forklift', 'ramp', 'flag']

/** 两块地叠不叠：有一个角落在另一块里就算 */
const isOver = (a: readonly Flat[], b: readonly Flat[]): boolean => a.some(({ x, z }) => isInRing(b, x, z)) || b.some(({ x, z }) => isInRing(a, x, z))
/**
 * 没有地块的地方算不算城里，看前后左右各 125 米：楼、路、国铁和广场明显多过田、树林、草地和水，就算，画成草地和土路，楼脚下铺砖；郊外照旧。
 * 前后左右各 300 米里楼占地不到一成的是郊外，不算。水边和高速路外侧由 grassy 留出草地。
 * 城里的硬地贴着楼铺：前后左右 60 米里楼占地两成多的铺满该有的比例，几乎没有楼的空当留草。
 * 地图没画不等于没有，铺成什么样是示意，比例是推定的
 */
const TOWN = { sampleM: 31.25, reach: 4, country: 0.8, from: 0.1, rampTo: 0.2, builtReach: 10, builtFrom: 0.1, builtTo: 0.13, denseReach: 2, denseFrom: 0.06, denseTo: 0.22 } as const
function* pavingOf({ box: [west, north, east] }: StreetTile, room: Room): Generator<void, Paving> {
  const { sampleM, reach, builtReach: pad } = TOWN, across = Math.round((east - west) / sampleM), wide = across + 1 + pad * 2, many = across / 2 + 1, seen: number[] = [], built: number[] = []
  for (let k = 0; k < wide * wide; k++) { const x = west + (k % wide - pad) * sampleM, z = north + (Math.floor(k / wide) - pad) * sampleM, town = room.townAt(x, z); seen.push(town < 0 ? -TOWN.country : town); built.push(town > 0 && room.isInHouse(x, z, 0) ? 1 : 0); if (k % 80 === 0) yield }
  /** 第 k 个点前后左右各 far 格的平均 */
  const mean = (list: readonly number[], k: number, far: number): number => { let sum = 0; for (let j = -far; j <= far; j++) for (let i = -far; i <= far; i++) sum += list[(Math.floor(k / many) * 2 + pad + j) * wide + (k % many) * 2 + pad + i] ?? 0; return sum / (far * 2 + 1) ** 2 }
  const ramp = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)))
  const shares: number[] = [], dense: number[] = [], grassy: number[] = []
  for (let k = 0; k < many * many; k++) {
    shares.push(ramp(mean(seen, k, reach), TOWN.from, TOWN.rampTo) * ramp(mean(built, k, pad), TOWN.builtFrom, TOWN.builtTo))
    dense.push(ramp(mean(built, k, TOWN.denseReach), TOWN.denseFrom, TOWN.denseTo))
    grassy.push(room.grassyM(west + (k % many) * sampleM * 2, north + Math.floor(k / many) * sampleM * 2))
    if (k % 40 === 0) yield
  }
  return { west, north, stepM: sampleM * 2, many, shares, dense, grassy }
}
/** 留着草的水边和高速路外侧，零星长几丛灌木。位置是示意 */
const BUSH = { everyM: 15, share: 0.3, nearM: 5 } as const
function* bushesOf({ west, north, stepM, many, grassy }: Paving, { areas }: StreetTile, room: Room, things: Placement[]): Generator<void> {
  const count = Math.floor((many - 1) * stepM / BUSH.everyM)
  for (let k = 0; k < count * count; k++) {
    if (k % 400 === 0) yield
    const i = k % count, j = Math.floor(k / count), x = west + (i + chance(i, j, 111)) * BUSH.everyM, z = north + (j + chance(i, j, 112)) * BUSH.everyM
    if (chance(Math.floor(x), Math.floor(z), 113) > BUSH.share || (grassy[Math.round((z - north) / stepM) * many + Math.round((x - west) / stepM)] ?? 100) > GRASS_M * 2) continue
    const awayM = room.grassyM(x, z)
    if (awayM > BUSH.nearM && awayM < GRASS_M && room.isFree(x, z, 1.5) && !areas.some(({ ring }) => isInRing(ring, x, z))) put({ things }, 'ball', { x, z }, chance(i, j, 114) * 6)
  }
}
/** 小件有没有伸进轨道两边的围栏。栏杆 4 米一节、小桥十几米长，只看中心不够，顺着长边隔 2 米以内看一点 */
const FENCED_M = fenceReachM(0, true) - KEEP_M
export function isAcrossRail({ kind, x, z, turnRad, scale: [longBy, , deepBy] = [1, 1, 1] }: Placement, room: Pick<Room, 'isOnRail'>): boolean {
  const { size: [longM, , deepM] } = THINGS[kind], halfM = longM * longBy / 2, n = Math.ceil(halfM), marginM = FENCED_M + deepM * deepBy / 2
  // 离得远的一眼就过，大多数都是
  if (!room.isOnRail(x, z, marginM + halfM)) return false
  return Array.from({ length: n * 2 + 1 }, (_, i) => (i / n - 1) * halfM).some((m) => room.isOnRail(x + Math.cos(turnRad) * m, z + Math.sin(turnRad) * m, marginM))
}
const ON_YARD: readonly Placement['kind'][] = ['wall', 'fence', 'rail', 'gate']

/** 一格分很多小步做完 */
export function* growTile(raw: StreetTile, room: Room): Generator<void, Grown> {
  const own = raw.areas.map((area) => (area.outlineReason === 'tracks' ? { ...area, ring: unstepped(area.ring) } : area)), vast = yield* vastOf(own), tile = { ...raw, areas: greensOver(own, vast) }
  yield
  const trees: Tree[] = [], things: Placement[] = [], plots: Plot[] = []
  const yards = tile.areas.filter(({ kind }) => kind === 'railway').map(({ ring }) => ring)
  for (const [i, area] of tile.areas.entries()) {
    const isVast = vast.has(area), edges = realEdges(area, tile.areas.filter(({ kind }) => kind === area.kind), tile.box), site: Site = { area, above: tile.areas.slice(i + 1), yards, frame: frameOf(area.ring), m2: areaOf(area.ring), isVast, edges, room, trees, things }, perM2 = isVast ? undefined : TREE_M2[area.kind]
    const homes = PAVED.includes(area.kind) && site.m2 > OPEN.leastM2 ? tile.buildings.filter(({ ring: [first] }) => first && isInRing(area.ring, first.x, first.z)) : null
    const isOpen = homes !== null && homes.reduce((sum, { ring }) => sum + areaOf(ring), 0) < site.m2 * OPEN.built
    // 人民广场在资料里是公园里的几块小铺装，每块不到一公顷，上海的这种也调淡
    // 只有上海这样画，别的城市的大广场照第一批
    const calm = isShanghai() ? vast.get(area) ?? (area.kind === 'plaza' && site.m2 >= VAST.partM2 ? site.frame : undefined) : undefined
    const isLate = yards.some((yard) => isOver(area.ring, yard))
    plots.push({ kind: area.kind, isOpen, isBare: isVast, isLate, ring: area.ring, rims: edges, ...(calm && { frame: calm }) })
    // 地块边上的楼，铺装会伸出去一点，盖不住路和水：它们画在后面
    if (isOpen) for (const { ring } of homes) plots.push({ kind: area.kind, isLate, ring: apronOf(ring), rims: [false, false, false, false] })
    DRESS[area.kind]?.(site)
    yield
    if (perM2) scatter(site, perM2)
    if (i % 3 === 0) yield
  }
  // 行道树离轨道和高架多远：量得出桥边的城照桥边，树冠够不着就种，不然桥两边的树一段有一段没有
  const isClearOf = (x: number, z: number, reachM: number): boolean => (room.spareM ? room.spareM(x, z, TRIM.leastM + 0.01) > TRIM.leastM : room.isClear(x, z, reachM))
  for (const [i, house] of tile.buildings.entries()) { dressHouse(house, room, things); if (i % 6 === 0) yield }
  for (const road of tile.roads) {
    if (!STREET_CLASSES.includes(road.class) || road.bridge || road.tunnel) continue
    const isShady = HERE === SHANGHAI && Math.hypot((road.points[0]?.x ?? 0) - SHADY.x, (road.points[0]?.z ?? 0) - SHADY.z) < SHADY.reachM, species = isShady && road.class !== 'primary' ? 'plane' : drawn(HERE.mixes.street, chance([...(road.name ?? '')].reduce((sum, c) => sum * 31 + (c.codePointAt(0) ?? 0) | 0, 7), road.name ? 0 : road.id, 103)), offM = road.widthM / 2 + 1.1, everyM = isShady ? 6.5 : road.class === 'residential' ? 8.5 : 7.5
    road.points.forEach((b, i) => {
      const a = road.points[i - 1]
      if (a) for (const { x, z, side } of along(a, b, everyM)) for (const s of [-1, 1]) {
        const p = { x: x + side.x * offM * s, z: z + side.z * offM * s }, key = [Math.floor(p.x * 4), Math.floor(p.z * 4)] as const
        // 自己这条路的人行道上可以种，别的路、楼、水和轨道都要让开
        if (chance(...key, 104) < 0.08 || room.isOnLane(p.x, p.z, 0.6) || room.isInHouse(p.x, p.z, 2.2) || room.isInWater(p.x, p.z) || !isClearOf(p.x, p.z, 4.5)) continue
        trees.push(treeAt(p.x, p.z, (isShady ? 8.4 : road.class === 'residential' ? 5.6 : 6.6) + 1.6 * chance(...key, 105), species, chance(...key, 106)))
      }
    })
    yield
  }
  for (const { kind, at, headingRad } of tile.spots) {
    if (kind === 'tree' && !room.isInHouse(at.x, at.z, 1.5) && !room.isOnLane(at.x, at.z, 0.4) && !room.isInWater(at.x, at.z) && isClearOf(at.x, at.z, 3)) trees.push(treeAt(at.x, at.z, 7, drawn(HERE.mixes.park, 0), chance(Math.floor(at.x), Math.floor(at.z), 107)))
    if (kind === 'gate' && !room.isInHouse(at.x, at.z, 0)) put({ things }, 'gate', at, headingRad)
  }
  const paving = yield* pavingOf(tile, room)
  // 没有地块的楼只有脚下一圈铺砖，车站门前宽一些
  const isTown = ({ x, z }: Flat): boolean => (paving.shares[Math.round((z - paving.north) / paving.stepM) * paving.many + Math.round((x - paving.west) / paving.stepM)] ?? 0) > 0.5
  const aprons: Plot[] = [], greens: Plot[] = [], within = tile.areas.map((area) => ({ area, has: insideOf(area.ring) })), areasAt = ({ x, z }: Flat): readonly RealArea[] => within.flatMap(({ area, has }) => (has(x, z) ? [area] : []))
  for (const [i, { ring, use, heightM }] of tile.buildings.entries()) {
    const [at] = ring
    if (at && isTown(at) && areaOf(ring) > 40 && !within.some(({ has }) => has(at.x, at.z))) {
      const isTall = LAID !== null && use !== 'station' && heightM >= FOOT.tallM
      if (isTall) greens.push({ kind: 'grass', skin: 'lawn', ring: apronOf(ring, FOOT.wideM + FOOT.greenM) })
      aprons.push(use === 'station' ? { kind: 'plaza', skin: 'apron', ring: apronOf(ring, STATION_APRON_M) } : { kind: 'grass', skin: 'apron', ring: apronOf(ring, isTall ? FOOT.wideM : APRON_M) })
    }
    if (i % 60 === 59) yield
  }
  const filled = yield* fillTile(tile, plots, aprons, paving, room)
  const shops = yield* shopsOf(tile)
  // 学校、小区的树按整块地撒，里面的球场、工地和停车场是空的，围墙也不从中间穿过去
  const bare = tile.areas.filter(({ kind }) => kind === 'pitch' || kind === 'construction' || kind === 'parking').map(({ ring }) => insideOf(ring))
  // 铁路用地里不长草木，也没有花坛和长椅；它自己的围墙正好压在边上，留着
  const isInBare = ({ x, z }: Flat) => bare.some((has) => has(x, z)), isInYard = (at: Flat) => yards.length > 0 && areasAt(at).at(-1)?.kind === 'railway'
  // 路边成排的树也不进大广场
  /** 大广场的铺面上没有树。广场里零散登记的草地也只铺草，在登记的公园、花园、树林里的才种 */
  const isInVast = (at: Flat): boolean => {
    if (vast.size === 0) return false
    const under = areasAt(at), top = under.at(-1)
    return top !== undefined && (vast.has(top) || top.kind === 'grass' && under.some((area) => vast.has(area)) && under.every(({ kind }) => kind === 'grass' || !GREENS.includes(kind)))
  }
  yield* bushesOf(paving, tile, room, things)
  yield
  // 新排的场地上，原来零散撒的都让开；围墙只在内部路穿过的地方留口
  const isDry = ({ x, z }: Flat): boolean => !room.isInLake(x, z) && !room.isInBore?.(x, z)
  const stays = (thing: Placement): boolean => (ON_YARD.includes(thing.kind) ? !filled.isDrive(thing) : !filled.isLaid(thing) && !isInYard(thing))
  const isRight = (thing: Placement): boolean => !(NOT_AT_SHOP.includes(thing.kind) && isAtShop(shops, thing.x, thing.z)) && !((thing.kind === 'wall' || thing.kind === 'fence' || thing.kind === 'hedge') && isInBare(thing)) && !isAcrossRail(thing, room)
  return {
    plots: [...greens, ...aprons, ...plots, ...filled.plots], paving, cars: filled.cars.filter((car) => !isInYard(car) && isDry(car)),
    trees: yield* trimmed([...yield* sifted(trees, (tree) => !filled.isLaid(tree) && !isInBare(tree) && !isInYard(tree) && !isInVast(tree) && isDry(tree)), ...yield* sifted(filled.trees, (tree) => room.isClear(tree.x, tree.z, 0) && !isInBare(tree) && !isInYard(tree) && !isInVast(tree) && isDry(tree))], room),
    things: [...yield* sifted(things, (thing) => stays(thing) && isRight(thing) && isDry(thing)), ...yield* sifted(filled.things, (thing) => isRight(thing) && isDry(thing))],
  }
}
/** 树冠伸不进楼、桥、站房和轨道：旁边窄就换小一号的，再小也放不下的不种。leastM 是最窄一种缩到头连枝叶的半径，mostM 比最大的一棵还宽。wider 是枝叶伸出标称冠幅多少。都照 green-shapes.ts 画的树量 */
const TRIM = { leastM: 1.6, mostM: 7.5, wider: 1.2 } as const
function* trimmed(trees: readonly Tree[], { spareM }: Room): Generator<void, readonly Tree[]> {
  if (!spareM) return trees
  const kept: Tree[] = []
  for (const [i, tree] of trees.entries()) {
    const farOf = (own: Tree): number => crownOf(own).crownM / 2 * TRIM.wider, farM = farOf(tree), freeM = spareM(tree.x, tree.z, farM), size = tree.eastWestM * (freeM / farM)
    // 每种树缩到头是多大不一样，缩完再量一次。原来就放得下的不动
    const own = freeM >= farM ? tree : { ...tree, eastWestM: size, northSouthM: size, heightM: size * 1.25 }
    if (own === tree || freeM >= farOf(own) - 0.01) kept.push(own)
    if (i % 40 === 39) yield
  }
  return kept
}
/** 上万样东西分批挑，一批不到一毫秒 */
function* sifted<T>(list: readonly T[], isKept: (item: T) => boolean): Generator<void, T[]> {
  const kept: T[] = []
  for (const [i, item] of list.entries()) { if (isKept(item)) kept.push(item); if (i % 400 === 399) yield }
  return kept
}
