// 用法：node --import tsx tools/city-stop-sides.ts <城市> <提取包.osm.pbf> [站名…]
// 停靠股道和站台侧对不对得上：在每个停车点横着切几刀，看开门那一侧挨不挨着地图上的站台。只打印，不写盘、不联网。
// city-door-tracks 只看对向轨道，这里看站台本身；地图没画站台的站这里量不出来，要两份一起看。点了名的站，对得上的也打印。
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { readSides, type CityNetwork } from '../src/line/city-pack.ts'
import { cityProjection } from '../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import { cityUrl } from './city-network.ts'
import { isPlatform } from './city-platforms.ts'
import { readPbf } from './street-pbf.ts'

/** 前后各切多远、隔多远一刀；看到多远 */
const REACH_M = 60, STEP_M = 10, FAR_M = 25, CELL_M = 50
/** 站台边离轨道中线这么近才算挨着：半个车宽加缝，再加画图误差 */
const BESIDE_M = [0.5, 4.5] as const
/** 至少切到这么多刀才算数 */
const LEAST_CUTS = 6

export interface Cut { readonly id: string; readonly offM: number; readonly cuts: number }
export type Fit = 'fits' | 'wrong-side' | 'behind-track' | 'unseen'
const isBeside = ({ offM }: Cut): boolean => Math.abs(offM) >= BESIDE_M[0] && Math.abs(offM) <= BESIDE_M[1]
/** offM 右边为正。wrong-side 是只有不开门的那侧挨着站台；behind-track 是开门侧的站台隔着另一股道；unseen 是地图看不出来 */
export function fitOf(side: 'left' | 'right' | 'both' | null, platforms: readonly Cut[], tracks: readonly Cut[]): Fit {
  if (side === null) return 'unseen'
  const seen = platforms.filter(({ cuts }) => cuts >= LEAST_CUTS), on = (sign: number) => seen.filter(({ offM }) => offM * sign > 0)
  const fits = (sign: number): Fit => {
    if (on(sign).some(isBeside)) return 'fits'
    const next = on(sign).sort((a, b) => Math.abs(a.offM) - Math.abs(b.offM))[0]
    if (next && tracks.some(({ offM, cuts }) => cuts >= LEAST_CUTS && offM * sign > 1.5 && Math.abs(offM) < Math.abs(next.offM))) return 'behind-track'
    return on(-sign).some(isBeside) ? 'wrong-side' : 'unseen'
  }
  const wanted = side === 'both' ? [fits(-1), fits(1)] : [fits(side === 'left' ? -1 : 1)]
  return wanted.find((own) => own !== 'fits' && own !== 'unseen') ?? (wanted.includes('unseen') ? 'unseen' : 'fits')
}

interface Leg { readonly ax: number; readonly az: number; readonly bx: number; readonly bz: number; readonly id: string; readonly kind: 'platform' | 'track' }
const SAYS: Readonly<Record<Exclude<Fit, 'fits' | 'unseen'>, string>> = { 'wrong-side': '开门侧没有站台，站台在另一侧', 'behind-track': '开门侧的站台隔着另一股道' }

function survey(city: string, file: string, asked: readonly string[]): void {
  const read = (name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8'))
  const network = read('network') as CityNetwork, routes = createShanghaiRoutes(network as never), sideOf = readSides(read('metro-doors')), { toLocal } = cityProjection(network.origin) // 格式由 data:check 核对
  const near = 1.2, { lat, lon } = network.origin, METRO = ['subway', 'light_rail', 'monorail']
  const pack = readPbf(file, { node: () => false, way: (tags) => METRO.includes(tags['railway'] ?? '') || isPlatform(tags), relation: (tags) => isPlatform(tags) }, { south: lat - near, north: lat + near, west: lon - near, east: lon + near })
  const tagsOf = new Map<string, Readonly<Record<string, string>>>(), grid = new Map<string, Leg[]>(), outer = new Map(pack.relations.flatMap(({ id, tags, members }) => members.map(({ ref }) => [ref, { id, tags }] as const)))
  for (const { id, tags, refs } of pack.ways) {
    const owner = outer.get(id), isRail = METRO.includes(tags['railway'] ?? '') && !isPlatform(tags), name = !isRail && owner ? `r${owner.id}` : `w${id}`
    tagsOf.set(name, !isRail && owner ? { ...tags, ...owner.tags } : tags)
    const line = refs.flatMap((ref) => { const at = pack.at(ref); return at ? [toLocal(at)] : [] })
    line.slice(1).forEach((b, i) => {
      const a = line[i]
      if (!a) return
      const leg: Leg = { ax: a.x, az: -a.y, bx: b.x, bz: -b.y, id: name, kind: isRail ? 'track' : 'platform' }, steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20) + 1
      for (const cell of new Set(Array.from({ length: steps + 1 }, (_, s) => `${Math.floor((leg.ax + (leg.bx - leg.ax) * s / steps) / CELL_M)},${Math.floor((leg.az + (leg.bz - leg.az) * s / steps) / CELL_M)}`))) { const list = grid.get(cell); if (list) list.push(leg); else grid.set(cell, [leg]) }
    })
  }
  const names = new Map(network.stations.map(({ id, name }) => [id, name.zh])), count: Record<Fit, number> = { fits: 0, 'wrong-side': 0, 'behind-track': 0, unseen: 0 }, lists = new Map<Fit, Map<string, string>>()
  for (const { id, stops } of network.routes) {
    const route = routes.route(id), calls = new Map<string, number>()
    for (const { station, m } of stops) {
      const call = (calls.get(station) ?? 0) + 1; calls.set(station, call)
      const offs = new Map<string, { kind: Leg['kind']; offs: number[] }>()
      for (let d = -REACH_M; d <= REACH_M; d += STEP_M) {
        if (m + d < 0 || m + d > route.lengthM) continue
        const { x, z, headingRad } = route.poseAt(m + d), rx = Math.cos(headingRad), rz = Math.sin(headingRad), here = new Map<string, { kind: Leg['kind']; offM: number }>(), cx = Math.floor(x / CELL_M), cz = Math.floor(z / CELL_M)
        for (let i = -1; i <= 1; i++) for (let k = -1; k <= 1; k++) for (const { ax, az, bx, bz, id: own, kind } of grid.get(`${cx + i},${cz + k}`) ?? []) {
          // 顺着行车方向差多少，两头分在两边才切得到
          const a = (ax - x) * rz - (az - z) * rx, b = (bx - x) * rz - (bz - z) * rx
          if (a * b > 0 || a === b) continue
          const t = a / (a - b), offM = (ax + (bx - ax) * t - x) * rx + (az + (bz - az) * t - z) * rz
          if (Math.abs(offM) > FAR_M || (kind === 'track' && Math.abs(offM) < 0.5)) continue
          if (Math.abs(offM) < Math.abs(here.get(own)?.offM ?? Infinity)) here.set(own, { kind, offM })
        }
        for (const [own, { kind, offM }] of here) { const known = offs.get(own); if (known) known.offs.push(offM); else offs.set(own, { kind, offs: [offM] }) }
      }
      const cutsOf = (kind: Leg['kind']): Cut[] => [...offs].filter(([, own]) => own.kind === kind).map(([own, { offs: list }]) => ({ id: own, offM: list.sort((a, b) => a - b)[list.length >> 1] ?? 0, cuts: list.length })).sort((a, b) => a.offM - b.offM)
      const side = sideOf(id, station, call), platforms = cutsOf('platform'), tracks = cutsOf('track'), fit = fitOf(side, platforms, tracks)
      count[fit]++
      const isAsked = asked.includes(names.get(station) ?? '')
      if ((fit === 'fits' || fit === 'unseen') && !isAsked) continue
      const say = ({ id: own, offM, cuts }: Cut): string => { const tags = tagsOf.get(own) ?? {}; return `${own} ${offM < 0 ? '左' : '右'}${Math.abs(offM).toFixed(1)}（${cuts} 刀${['layer', 'level', 'ref', 'service', 'name'].flatMap((key) => (tags[key] ? [`，${key}=${tags[key]}`] : [])).join('')}）` }
      const list = lists.get(fit) ?? new Map<string, string>(), key = `${station} ${side ?? ''} ${[...platforms, ...tracks].map((own) => `${own.id}${Math.sign(own.offM)}`).join()}`
      if (!list.has(key)) list.set(key, `${names.get(station) ?? station}（${id}，${route.poseAt(Math.min(m, route.lengthM)).structure}）开${side === null ? '未知' : { left: '左', right: '右', both: '两侧' }[side]}；站台 ${platforms.map(say).join('、')}；股道 ${tracks.map(say).join('、')}`)
      lists.set(fit, list)
    }
  }
  console.log(`${city}：对得上 ${count.fits} 处，站台在另一侧 ${count['wrong-side']} 处，隔着股道 ${count['behind-track']} 处，看不出来 ${count.unseen} 处`)
  for (const kind of ['wrong-side', 'behind-track'] as const) { console.log(`\n${SAYS[kind]}：${lists.get(kind)?.size ?? 0} 处`); for (const line of lists.get(kind)?.values() ?? []) console.log(`  ${line}`) }
  if (asked.length > 0) { console.log('\n点了名的其余几处'); for (const kind of ['fits', 'unseen'] as const) for (const line of lists.get(kind)?.values() ?? []) console.log(`  ${kind === 'fits' ? '对得上' : '看不出来'}  ${line}`) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [city, file, ...asked] = process.argv.slice(2)
  if (!city || !file) throw new Error('请给出城市名和提取包')
  survey(city, file, asked)
}
