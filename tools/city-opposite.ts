// 用法：node --import tsx tools/city-opposite.ts <城市> [地图包.osm.pbf]
// 走错股道的普查：每条交路的中线和反方向那条比，找重合的、左右对调的，和逆着地图单行方向开的。只打印，不写盘、不联网。
import { readFileSync } from 'node:fs'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import { cityUrl } from './city-network.ts'
import { readPbf } from './street-pbf.ts'

/** 取样间距；断开不到 BRIDGE_M 的连成一段；短于 LEAST_M 的不报 */
const STEP_M = 10, BRIDGE_M = 60, LEAST_M = 60
/** 差不到 SAME_M 是同一股；隔 BESIDE_M 这么远才分得清左右，再远是分开走的两条隧道 */
const SAME_M = 0.5, BESIDE_M = [2, 40] as const
/** 旁边这个距离里还有没有别的轨道，看出是真单线还是本来有两股 */
const SPARE_M = [2.5, 8] as const, CELL_M = 50

export type Pose = { readonly x: number; readonly z: number }
export type Beside = 'same' | 'left' | 'right' | null
/** 对向那股在行车方向的哪一边。上下叠着、离得太远、不是反着走的都不判 */
export function besideOf(here: Pose, ahead: Pose, there: Pose, thereAhead: Pose, offsetM: number): Beside {
  const dx = ahead.x - here.x, dz = ahead.z - here.z, back = dx * (thereAhead.x - there.x) + dz * (thereAhead.z - there.z)
  if (back >= 0) return null
  if (offsetM < SAME_M) return 'same'
  if (offsetM < BESIDE_M[0] || offsetM > BESIDE_M[1]) return null
  return dx * (there.z - here.z) - dz * (there.x - here.x) > 0 ? 'right' : 'left'
}
export interface Stretch { readonly kind: 'same' | 'left' | 'right'; readonly fromM: number; readonly toM: number }
/** 一格一格连成段；分不清的不打断，短的不要 */
export function stretchesOf(cells: readonly Beside[], wanted: Beside): Stretch[] {
  const found: { kind: 'same' | 'left' | 'right'; fromM: number; toM: number }[] = []
  cells.forEach((kind, i) => {
    if (kind === null || kind !== wanted) return
    const last = found.at(-1), fromM = i * STEP_M
    if (last && fromM - last.toM <= BRIDGE_M) last.toM = fromM + STEP_M
    else found.push({ kind, fromM, toM: fromM + STEP_M })
  })
  return found.filter(({ fromM, toM }) => toM - fromM >= LEAST_M)
}

interface Way { readonly id: number; readonly tags: Readonly<Record<string, string>> }
interface Network { readonly origin: { readonly lat: number; readonly lon: number; readonly metresPerDegree?: { readonly lat: number; readonly lon: number } }; readonly stations: readonly { readonly id: string; readonly name: { readonly zh: string } }[]; readonly routes: readonly { readonly id: string; readonly line: string; readonly opposite: string; readonly loop: string | null; readonly lengthM: number; readonly tracks: readonly number[]; readonly stops: readonly { readonly station: string; readonly m: number }[] }[]; readonly tracks: readonly { readonly way: number; readonly layerTag?: string | null; readonly points: readonly number[] }[] }
const LEFT_HAND = new Set(['tokyo', 'singapore', 'bangkok', 'london', 'osaka', 'kualalumpur', 'hongkong', 'madrid', 'delhi'])

interface Used { readonly way: number; readonly layer: string; readonly fromM: number; readonly toM: number; readonly gapM: number }
/** 这条交路依次走哪几条地图轨道，各在哪一段里程，和上一条之间断开多少米 */
export function usedOf(network: Pick<Network, 'tracks'>, route: { readonly tracks: readonly number[]; readonly lengthM: number }): Used[] {
  const used: { way: number; layer: string; fromM: number; toM: number; gapM: number }[] = []
  let m = 0, tail: Pose | undefined
  for (const index of route.tracks) {
    const track = network.tracks[index]
    if (!track) throw new Error(`没有第 ${index} 条轨道`)
    const { points } = track
    let x = (points[0] ?? 0) / 100, z = (points[1] ?? 0) / 100
    const gapM = tail ? Math.hypot(x - tail.x, z - tail.z) : 0, fromM = m += gapM
    for (let i = 2; i + 1 < points.length; i += 2) { const dx = (points[i] ?? 0) / 100, dz = (points[i + 1] ?? 0) / 100; m += Math.hypot(dx, dz); x += dx; z += dz }
    tail = { x, z }
    used.push({ way: track.way, layer: track.layerTag ?? '0', fromM, toM: m, gapM })
  }
  const scale = m > 0 ? route.lengthM / m : 1
  return used.map((one) => ({ ...one, fromM: one.fromM * scale, toM: one.toM * scale }))
}

function survey(city: string, file?: string): void {
  const read = (name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8'))
  const network = read('network') as Network, routes = createShanghaiRoutes(network as never), nameOf = new Map(network.stations.map(({ id, name }) => [id, name.zh])), wrong = LEFT_HAND.has(city) ? 'left' : 'right'
  const { origin } = network, metres = origin.metresPerDegree ?? { lat: 110_900, lon: 111_320 * Math.cos(origin.lat * Math.PI / 180) }
  const ways = new Map<number, Way>(), drawn = new Map<number, readonly Pose[]>(), grid = new Map<string, { readonly a: Pose; readonly b: Pose; readonly id: number }[]>()
  if (file) {
    const near = 1.2, pack = readPbf(file, { node: () => false, way: (tags) => ['subway', 'light_rail', 'monorail', 'rail'].includes(tags['railway'] ?? ''), relation: () => false }, { south: origin.lat - near, north: origin.lat + near, west: origin.lon - near, east: origin.lon + near })
    for (const { id, tags, refs } of pack.ways) {
      ways.set(id, { id, tags })
      const points = refs.flatMap((ref) => { const at = pack.at(ref); return at ? [{ x: (at.lon - origin.lon) * metres.lon, z: -(at.lat - origin.lat) * metres.lat }] : [] })
      drawn.set(id, points)
      points.forEach((b, i) => {
        const a = points[i - 1]
        if (!a) return
        const longM = Math.hypot(b.x - a.x, b.z - a.z), cells = new Set<string>()
        for (let s = 0; s <= longM + 20; s += 20) { const t = longM > 0 ? Math.min(1, s / longM) : 0; cells.add(`${Math.floor((a.x + (b.x - a.x) * t) / CELL_M)},${Math.floor((a.z + (b.z - a.z) * t) / CELL_M)}`) }
        for (const cell of cells) { const list = grid.get(cell); if (list) list.push({ a, b, id }); else grid.set(cell, [{ a, b, id }]) }
      })
    }
  }
  /** 这一段里旁边还有平行轨道的占几成，和那些轨道的编号 */
  const spare = (own: RouteGeometry, { fromM, toM }: Stretch): string => {
    if (!file) return ''
    let seen = 0, all = 0
    const ids = new Map<number, number>()
    for (let m = fromM; m < toM && m + 2 < own.lengthM; m += 20) {
      const here = own.poseAt(m), ahead = own.poseAt(m + 2), dx = ahead.x - here.x, dz = ahead.z - here.z, longM = Math.hypot(dx, dz) || 1, cx = Math.floor(here.x / CELL_M), cz = Math.floor(here.z / CELL_M)
      const found = new Set<number>()
      for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const { a, b, id } of grid.get(`${cx + i},${cz + k}`) ?? []) {
        const ex = b.x - a.x, ez = b.z - a.z, e = Math.hypot(ex, ez) || 1, t = Math.max(0, Math.min(1, ((here.x - a.x) * ex + (here.z - a.z) * ez) / e / e)), off = Math.hypot(a.x + ex * t - here.x, a.z + ez * t - here.z)
        if (Math.abs(ex * dx + ez * dz) / e / longM > 0.98 && off >= SPARE_M[0] && off <= SPARE_M[1]) found.add(id)
      }
      all++
      if (found.size > 0) seen++
      for (const id of found) ids.set(id, (ids.get(id) ?? 0) + 1)
    }
    const top = [...ids].sort(([, a], [, b]) => b - a).slice(0, 4).map(([id]) => { const tags = ways.get(id)?.tags ?? {}; return `${id}${tags['service'] ? `(${tags['service']})` : ''}${tags['name'] ? ` ${tags['name']}` : ''}` })
    return `；旁边另有平行轨道 ${Math.round(100 * seen / Math.max(1, all))}%${top.length > 0 ? `：${top.join('、')}` : ''}`
  }
  const done = new Set<string>()
  let shared = 0, swapped = 0, against = 0
  for (const route of network.routes) {
    const own = routes.route(route.id), other = routes.route(route.opposite), cells: Beside[] = []
    const near = (m: number): string => { const stop = route.stops.reduce((best, now) => (Math.abs(now.m - m) < Math.abs(best.m - m) ? now : best)); return `${nameOf.get(stop.station) ?? stop.station}${stop.m > m ? '前' : '后'}${Math.round(Math.abs(stop.m - m))}` }
    for (let m = 0; m < route.lengthM - 2; m += STEP_M) {
      const here = own.poseAt(m), beside = other.project(here.x, here.z), at = Math.min(beside.m, other.lengthM - 2)
      cells.push(besideOf(here, own.poseAt(m + 2), other.poseAt(at), other.poseAt(at + 2), beside.offsetM))
    }
    const count = (kind: Beside): number => cells.filter((cell) => cell === kind).length * STEP_M / 1000
    const mine = usedOf(network, route), back = network.routes.find(({ id }) => id === route.opposite), theirs = back ? usedOf(network, back) : []
    const list = (used: readonly Used[]): string => used.map(({ way, layer }) => `${way}(${layer}层)`).join('、')
    /** 两个方向各走哪些轨道。同一个编号两边都有，才真是一股 */
    const twoWays = ({ fromM, toM }: Stretch): string => {
      const a = own.poseAt(fromM), b = own.poseAt(Math.min(toM, own.lengthM)), ends = [other.project(a.x, a.z).m, other.project(b.x, b.z).m], low = Math.min(...ends), high = Math.max(...ends)
      const ours = mine.filter((one) => one.toM > fromM + 5 && one.fromM < toM - 5), others = theirs.filter((one) => one.toM > low + 5 && one.fromM < high - 5), both = ours.filter(({ way }) => others.some((one) => one.way === way))
      return `\n      两个方向共用 ${both.length} 条${both.length > 0 ? ` ${list(both)}` : ''}；这边 ${list(ours.filter((one) => !both.includes(one)))}；那边 ${list(others.filter(({ way }) => !both.some((one) => one.way === way)))}`
    }
    const say = (kind: Beside): string[] => stretchesOf(cells, kind).map((part) => `    ${kind === 'same' ? '同一股' : '左右对调'} ${(part.fromM / 1000).toFixed(2)}–${(part.toM / 1000).toFixed(2)} km，${part.toM - part.fromM} m，${near(part.fromM)} → ${near(part.toM)}${spare(own, part)}${twoWays(part)}`)
    const same = done.has(route.opposite) ? [] : say('same'), flip = say(wrong)
    /** 原始轨道写了单行的，拿它画的方向和我们开的方向比；接头断开的也列出来 */
    let checked = 0
    const oneWay = mine.filter(({ way, fromM, toM }) => {
      const points = drawn.get(way), first = points?.[0], last = points?.at(-1), said = ways.get(way)?.tags['oneway']
      if (!first || !last || (said !== 'yes' && said !== '-1') || toM - fromM < 5) return false
      checked++
      const from = own.project(first.x, first.z), to = own.project(last.x, last.z)
      return Math.max(from.offsetM, to.offsetM) < 10 && Math.abs(to.m - from.m) < route.lengthM / 2 && (to.m < from.m) === (said === 'yes')
    }), gaps = mine.filter(({ gapM }) => gapM > 1)
    if (!done.has(route.opposite)) shared += count('same')
    swapped += count(wrong); against += oneWay.length
    done.add(route.id)
    console.log(`${route.id}：${(route.lengthM / 1000).toFixed(1)} km，对向在左 ${count('left').toFixed(1)}、在右 ${count('right').toFixed(1)}、同一股 ${count('same').toFixed(2)}、分不清 ${count(null).toFixed(1)}；写了单行的轨道核了 ${checked}/${mine.length} 条，逆着的 ${oneWay.length} 条${oneWay.length > 0 ? ` ${list(oneWay)}` : ''}${gaps.length > 0 ? `；接头断开 ${gaps.map(({ way, gapM, fromM }) => `${gapM.toFixed(1)} m（${near(fromM)}，${way}）`).join('、')}` : ''}`)
    for (const line of [...same, ...flip]) console.log(line)
  }
  console.log(`${city}：同一股 ${shared.toFixed(2)} km（一对交路算一次），左右对调 ${swapped.toFixed(2)} km，逆着单行开的轨道 ${against} 条`)
}

if (process.argv[1]?.endsWith('city-opposite.ts')) {
  const [city, file] = process.argv.slice(2)
  if (!city) throw new Error('要给城市名')
  survey(city, file)
}
