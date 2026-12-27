// 用法：node --import tsx tools/city-door-tracks.ts <城市>
// 开门侧和对向轨道对不对得上。每座城开放之前跑一遍，可疑的先另找来源。只打印，不写盘、不联网；还有没查过的，退出码是 1。
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { CityPack } from '../src/line/city-pack.ts'
import type { DoorSide } from '../src/line/metro-doors.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { cityUrl } from './city-network.ts'

/** 停车点往后这么长算站台，隔多远量一次 */
const BACK_M = 100, STEP_M = 10
/** 对向轨道在开门那一侧，中间至少要容下：两边各半列车，加 3 m 站台 */
const ROOM_M = 1.6 * 2 + 3.1
/** 两股隔这么远，中间像是有一座岛；再远是分开走的两条隧道，说明不了什么 */
const ISLAND_M = [9.5, 20] as const
/** 离得比这远就不比 */
const FAR_M = 60
/** 上下叠着的分不出左右 */
const STACKED_M = 0.5

export type Verdict = 'fits' | 'no-room' | 'back-to-island' | 'odd-hand'
export interface Gap { /** 对向中线离本线平均多远，左边为负 */ readonly offM: number; readonly leastM: number }
/** no-room 是开门侧中间放不下站台；back-to-island 是两股中间有岛的宽度，门却开在外侧；odd-hand 是对向在不该在的一边 */
export function verdictOf(side: DoorSide | null, { offM, leastM }: Gap, isLeftHand: boolean): Verdict {
  const awayM = Math.abs(offM), towards = offM < 0 ? 'left' : 'right'
  if (awayM > FAR_M) return 'fits'
  if (side === towards && leastM < ROOM_M) return 'no-room'
  if ((side === 'left' || side === 'right') && side !== towards && awayM > ISLAND_M[0] && awayM < ISLAND_M[1]) return 'back-to-island'
  return awayM > STACKED_M && towards === (isLeftHand ? 'left' : 'right') ? 'odd-hand' : 'fits'
}
/** 站台范围里对向中线离本线多远。没有对向、或在线路外面时是 null */
export function gapAt(route: RouteGeometry, there: RouteGeometry, stopM: number): Gap | null {
  const offs: number[] = []
  for (let m = Math.max(0, stopM - BACK_M); m <= Math.min(route.lengthM, stopM); m += STEP_M) {
    const own = route.poseAt(m), foot = there.project(own.x, own.z), at = there.poseAt(Math.min(foot.m, there.lengthM))
    offs.push((at.x - own.x) * Math.cos(own.headingRad) + (at.z - own.z) * Math.sin(own.headingRad))
  }
  if (offs.some(Number.isNaN)) throw new Error('量出来不是数')
  return offs.length === 0 ? null : { offM: offs.reduce((sum, v) => sum + v, 0) / offs.length, leastM: Math.min(...offs.map(Math.abs)) }
}

interface Rule { readonly side: DoorSide | null; readonly level: string; readonly routes: readonly string[]; readonly stations: readonly string[]; readonly also?: readonly unknown[]; readonly claims?: readonly unknown[]; readonly single?: true; readonly how?: string }
/** 另找过来源的：有第二份、几种说法并列，或者写明只有一份 */
const isLooked = ({ also, claims, single }: Rule): boolean => also !== undefined || claims !== undefined || single === true
const SAYS: Readonly<Record<Exclude<Verdict, 'fits'>, string>> = {
  'no-room': '开门侧就是对向轨道，中间放不下站台。画面上这一段不画对向轨道，不改数据', 'back-to-island': '两股中间有岛的宽度，资料却写开外侧。先另找来源', 'odd-hand': '对向轨道在不该在的一边。先看是不是靠另一边走',
}
const SIDES = { left: '左门', right: '右门', both: '两侧', null: '未知' } as const

function survey(city: string): number {
  const read = (name: string): unknown => JSON.parse(readFileSync(cityUrl(city, `${name}.json`), 'utf8'))
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), names = new Map(network.stations.map(({ id, name }) => [id, name.zh])) // 格式由 data:check 核对
  const rules = Object.values((read('metro-doors') as { lines: Record<string, Rule[]> }).lines).flat(), found = new Map<Verdict, Map<string, string>>()
  // 首尔有的线靠左、有的靠右，同一趟车半路还会换，所以逐线看资料包，不按城
  const { lines } = read('pack') as CityPack, isLeft = (station: string): boolean => lines[station.split('/')[0] ?? '']?.runningSide.value === 'left'
  let seen = 0, waiting = 0
  for (const { id } of network.routes) {
    const route = routes.route(id)
    if (!route.info.opposite) continue
    const there = routes.route(route.info.opposite)
    for (const { station, m } of route.info.stops) {
      const gap = gapAt(route, there, m), own = rules.filter((rule) => rule.routes.includes(id) && rule.stations.includes(station))
      if (!gap) continue
      seen++
      for (const rule of own) {
        const verdict = verdictOf(rule.side, gap, isLeft(station)), all = found.get(verdict) ?? new Map<string, string>(), key = `${station} ${rule.side} ${Math.round(gap.offM)}`
        if (verdict === 'fits' || all.has(key)) continue
        const isOpen = verdict !== 'no-room' && !isLooked(rule)
        if (isOpen) waiting++
        all.set(key, `${isOpen ? '没查' : verdict === 'no-room' ? '不画' : '查过'}  ${names.get(station) ?? station}（${id}，${route.poseAt(m).structure}）开${SIDES[`${rule.side}`]}；对向在${gap.offM < 0 ? '左' : '右'}边，平均 ${Math.abs(gap.offM).toFixed(1)} m，最近 ${gap.leastM.toFixed(1)} m`)
        found.set(verdict, all)
      }
    }
  }
  console.log(`${city}：量了 ${seen} 处停车点，${waiting} 处可疑的还没另找来源`)
  for (const kind of ['back-to-island', 'odd-hand', 'no-room'] as const) { const list = [...found.get(kind)?.values() ?? []]; console.log(`\n${SAYS[kind]}：${list.length} 处`); for (const line of list) console.log(`  ${line}`) }
  return waiting
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = survey(process.argv[2] ?? 'shenzhen') > 0 ? 1 : 0
