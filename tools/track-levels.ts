// 正线和正线上下错开的几处：把 data/<城市>/source/supplements/track-levels.json 里手写的纵断面，算成每段轨道多少米处多高。
// 由 tools/city-rise.ts 调用，写进 track-rise.json 的 levels。平面、停车点、限速都不动，只管画多高。
import { existsSync, readFileSync } from 'node:fs'
import type { CityNetwork } from '../src/line/city-pack.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { createShanghaiRoutes, type RouteGeometry } from '../src/line/shanghai-route.ts'
import type { TrackHeights } from '../src/world/city-heights.ts'
import { cityUrl } from './city-network.ts'

/** 变坡点：离那座站的停车点多少米（顺着车开的方向），轨面高，竖曲线半径。高写 null 就接在原来的高低上 */
type Turn = readonly [atM: number, heightM: number | null, radiusM: number]
interface Profile { readonly route: string; /** 跟着它一样高的对向交路，按最近处的里程对上 */ readonly mates: readonly string[]; readonly station: string; readonly turns: readonly Turn[] }
export interface LevelSource { readonly schema: string; readonly note: string; readonly sources: Readonly<Record<string, unknown>>; readonly places: readonly { readonly name: string; readonly level: string; readonly basis: string; readonly source: readonly string[]; readonly crossings: readonly { readonly over: number; readonly under: number }[]; readonly profiles: readonly Profile[] }[] }
export type Levels = [track: number, line: [atM: number, heightM: number][]][]

const EVERY_M = 5
/** 对向那股离得比这还远，就不再跟 */
const MATE_M = 40

export function levelSourceOf(city: string): LevelSource | null {
  const file = cityUrl(city, 'source/supplements/track-levels.json')
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as LevelSource : null // 格式由 track-levels.test.ts 查
}

/** 直坡加圆竖曲线。竖曲线挨到一起、比 mostGrade 陡的报错，不硬画 */
export function profileOf(turns: readonly (readonly [m: number, y: number, radiusM: number])[], mostGrade: number, name: string): (m: number) => number {
  const grades = turns.slice(1).map(([m, y], i) => { const [m0, y0] = turns[i] ?? [m - 1, y]; return (y - y0) / (m - m0) })
  const curves = turns.map(([m, y, radiusM], i) => { const before = grades[i - 1] ?? 0, after = grades[i] ?? 0, change = i === 0 || i === turns.length - 1 ? 0 : after - before; return { m, y, before, change, halfM: Math.abs(change) * radiusM / 2 } })
  grades.forEach((grade, i) => {
    if (Math.abs(grade) > mostGrade + 1e-4) throw new Error(`${name} 第 ${i + 1} 段坡 ${(grade * 1000).toFixed(1)}‰，太陡`)
    const a = curves[i], b = curves[i + 1]
    if (a && b && a.m + a.halfM > b.m - b.halfM + 0.01) throw new Error(`${name} 第 ${i + 1} 段放不下两条竖曲线`)
  })
  return (m) => {
    const k = Math.max(0, turns.findIndex(([at], i) => m <= (turns[i + 1]?.[0] ?? Infinity) && m >= at)), own = turns[k] ?? turns[0], y = (own?.[1] ?? 0) + (grades[k] ?? 0) * (m - (own?.[0] ?? 0))
    return curves.reduce((sum, { m: at, change, halfM }) => (Math.abs(m - at) < halfM ? sum + change / (4 * halfM) * (halfM - Math.abs(m - at)) ** 2 : sum), y)
  }
}

export function levelsOf(source: LevelSource, network: CityNetwork, before: TrackHeights, gradeOf: (line: string) => number): Levels {
  const routes = createShanghaiRoutes(network), out = new Map<number, Map<number, number>>()
  const lengths = network.tracks.map(({ points }) => { const path = pathPoints(points); return path.reduce((sum, b, i) => { const a = path[i - 1]; return a ? sum + Math.hypot(b.x - a.x, b.z - a.z) : 0 }, 0) })
  const lay = (route: RouteGeometry, name: string, heightAt: (m: number) => number | null): void => {
    let fromM = 0
    for (const track of route.info.tracks) {
      const longM = lengths[track] ?? 0, count = Math.max(1, Math.round(longM / EVERY_M)), line = out.get(track) ?? new Map<number, number>()
      for (let i = 0; i <= count; i++) {
        const atM = Math.round(longM * i / count * 10) / 10, y = heightAt(fromM + longM * i / count), known = line.get(atM)
        if (y === null) continue
        if (known !== undefined && Math.abs(known - y) > 0.1) throw new Error(`${name}：轨道 ${track} 的 ${atM} m 处有两个高度 ${known.toFixed(2)}、${y.toFixed(2)}`)
        line.set(atM, Math.round(y * 100) / 100)
      }
      if (line.size > 0) out.set(track, line)
      fromM += longM
    }
  }
  for (const { name, profiles } of source.places) for (const { route: id, mates, station, turns } of profiles) {
    const route = routes.route(id), stopM = route.stop(station).m, at = before.along(id), label = `${name} ${id}`
    const profile = profileOf(turns.map(([m, y, radiusM]) => [stopM + m, y ?? at(stopM + m), radiusM] as const), gradeOf(route.info.line), label), firstM = stopM + (turns[0]?.[0] ?? 0), lastM = stopM + (turns.at(-1)?.[0] ?? 0)
    lay(route, label, (m) => (m >= firstM && m <= lastM ? profile(m) : null))
    for (const mate of mates) {
      const other = routes.route(mate)
      lay(other, `${label} 跟着的 ${mate}`, (m) => {
        const { x, z } = other.poseAt(m), foot = route.project(x, z), p = route.poseAt(foot.m)
        return foot.m >= firstM && foot.m <= lastM && Math.hypot(p.x - x, p.z - z) < MATE_M ? profile(foot.m) : null
      })
    }
  }
  return [...out].sort(([a], [b]) => a - b).map(([track, line]) => {
    const all = [...line].sort(([a], [b]) => a - b), kept: [number, number][] = []
    // 落在前后两点连线上的不留
    all.forEach((own, i) => {
      const p = kept.at(-1), next = all[i + 1]
      if (p && next) { const from = all.findIndex(([m]) => m === p[0]), isOn = all.slice(from + 1, i + 1).every(([m, y]) => Math.abs(p[1] + (next[1] - p[1]) * (m - p[0]) / (next[0] - p[0]) - y) < 0.015); if (isOn) return }
      kept.push(own)
    })
    return [track, kept]
  })
}
