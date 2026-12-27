import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { Color, MeshBasicMaterial, type BufferGeometry, type Mesh } from 'three'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createExteriorWay } from '../../src/world/exterior-way.ts'
import { createRoutePath, isTrough, reachOf, TROUGH, withMate, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { CENTRE_HEIGHT_M, INNER_RADIUS_M } from '../../src/world/materials.ts'
import type { Section } from '../../src/world/frame.ts'
import type { RailView } from '../../src/world/rail-view.ts'
import { readRise } from '../../tools/city-rise.ts'

// 每座城每条线：自己洞的净空里不许有别的洞的墙。量的是真画出来的网格，不是算法自己的说法。

const data = new URL('../../data/', import.meta.url)
export const cities = readdirSync(data).filter((city) => existsSync(new URL(`${city}/network.json`, data)))
export interface Own { readonly id: string; readonly path: ExteriorPath; readonly lengthM: number }
/** 每条线一来一回各取一条交路 */
export function pathsOf(city: string): Own[] {
  const network = JSON.parse(readFileSync(new URL(`${city}/network.json`, data), 'utf8')) as ShanghaiNetwork, all = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), seen = new Set<string>() // 格式由 data:check 查
  return network.routes.flatMap(({ id, line }) => {
    if (seen.has(line)) return []
    seen.add(line)
    const route = all.route(id), back = all.route(route.info.opposite)
    return [[route, back], [back, route]].flatMap(([a, b]) => (a && b ? [{ id: a.id, path: withMate(createRoutePath(a, heights.along(a.id)), a, b, heights.along(b.id)), lengthM: a.lengthM }] : []))
  })
}
export const isCut = (path: ExteriorPath, m: number): boolean => path.groundY - path.frame.at(m).y > 1.2 && !isTrough(path, m)
const isInRoom = (path: ExteriorPath, m: number): boolean => { const { behindM, aheadM } = reachOf(path), { lapM } = path; return path.stopsM.some((own) => { const by = m - own, at = lapM === undefined ? by : by - Math.round(by / lapM) * lapM; return at > -behindM - 0.2 && at < aheadM + 0.2 }) }
interface Spot { readonly m: number; readonly isMouth: boolean }
/** 隔 everyM 一点，每个洞口往里再取一点。几条线共用的洞口只看一次 */
function spotsOf({ path, lengthM }: Own, everyM: number, seen: Set<string>): Spot[] {
  const out: Spot[] = []
  let was = isCut(path, 3)
  for (let m = 9, last = 0; m < lengthM; m += 6) {
    const now = isCut(path, m)
    if (now !== was) {
      const { x, z } = path.frame.at(m), key = `${Math.round(x / 15)} ${Math.round(z / 15)}`
      if (!seen.has(key)) out.push({ m: m + (now ? 40 : -40), isMouth: true })
      seen.add(key)
      last = m
    } else if (now && m - last >= everyM) { out.push({ m, isMouth: false }); last = m }
    was = now
  }
  return out
}
/** 离自己洞的中心不到这么远就算伸进来了。管片 6 至 12 m 一段拉直，弯道上差几厘米 */
export const EVERY_M = 5000
const CLEAR_M = INNER_RADIUS_M - 0.2, FLOOR_M = -0.25
/** 画出来的墙有没有伸进自己洞里的。只看管片、箱体、端墙，自己洞里装的东西另有用例 */
function wallsInside(mesh: Mesh, { frame, ...path }: ExteriorPath, origin: Section): string[] {
  const { geometry } = mesh as Mesh<BufferGeometry>, at = geometry.getAttribute('position'), colour = geometry.getAttribute('color'), chain = geometry.getAttribute('chainM'), out: string[] = [], count = geometry.drawRange.count / 6 * 4
  for (let q = 0; q < count; q += 4) {
    if (!WALLS.has(keyOf(colour.getX(q), colour.getY(q), colour.getZ(q)))) continue
    // 自己这一圈管片、自己这面箱壁：四个角都正好在该在的地方。急弯里一段拉直，中间会离中线近一点，不算别人的
    const corners = [0, 1, 2, 3].map((k) => { const i = q + k, own = frame.at(chain.getX(i)), dx = at.getX(i) + origin.x - own.x, dz = at.getZ(i) + origin.z - own.z; return [dx * Math.cos(own.heading) + dz * Math.sin(own.heading), at.getY(i) + origin.y - own.y, chain.getX(i)] as const })
    if (corners.every(([x, h]) => Math.abs(Math.hypot(x, h - CENTRE_HEIGHT_M) - INNER_RADIUS_M) < 0.02) || corners.every(([x]) => Math.abs(Math.abs(x) - TROUGH.wallM) < 0.02)) continue
    // 切平以后压成一条线的面，画不出东西
    const [a, b, c, d] = corners
    if (a && b && c && d && a[2] === c[2] && Math.abs((c[0] - a[0]) * (d[1] - b[1]) - (d[0] - b[0]) * (c[1] - a[1])) < 0.002) continue
    for (const [u, v] of [[0.02, 0.02], [0.5, 0.02], [0.98, 0.02], [0.02, 0.5], [0.5, 0.5], [0.98, 0.5], [0.02, 0.98], [0.5, 0.98], [0.98, 0.98]] as const) {
      const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v], mix = (read: (i: number) => number) => w.reduce((sum, own, k) => sum + own * read(q + k), 0)
      const m = mix((i) => chain.getX(i)), own = frame.at(m), dx = mix((i) => at.getX(i)) + origin.x - own.x, dz = mix((i) => at.getZ(i)) + origin.z - own.z, high = mix((i) => at.getY(i)) + origin.y - own.y, lateral = dx * Math.cos(own.heading) + dz * Math.sin(own.heading)
      if (high < FLOOR_M || Math.hypot(lateral, high - CENTRE_HEIGHT_M) > CLEAR_M || !isCut({ frame, ...path }, m) || isInRoom({ frame, ...path }, m)) continue
      out.push(`${m.toFixed(0)}：离中线 ${lateral.toFixed(1)}，高 ${high.toFixed(1)}，${path.mate?.boreAt(m) ?? ''}，对面 ${path.mate?.offsetAt(m)?.toFixed(1) ?? '没有'}`)
      break
    }
  }
  return out
}
const keyOf = (r: number, g: number, b: number): string => [r, g, b].map((v) => v.toFixed(3)).join()
/** 管片和箱体、端墙、黑洞口、挡墙，和 exterior-way.ts 的漆面同色 */
const WALLS = new Set([0xb9bebc, 0xb4b9b5, 0x14181a, 0xb9bfbe].map((hex) => { const { r, g, b } = new Color(hex); return keyOf(r, g, b) }))

/** 一座城里伸进来的墙。change 用来关掉规则 */
export function look(city: string, everyM: number, change: (path: ExteriorPath) => ExteriorPath = (path) => path): { readonly spots: number; readonly wrong: string[] } {
  const material = new MeshBasicMaterial(), seen = new Set<string>(), wrong: string[] = []
  let spots = 0
  for (const own of pathsOf(city)) {
    const path = change(own.path), way = createExteriorWay(path, material)
    // 车外看得见整条旁边的洞，处处都量；驾驶室里只在洞口一带看得见，别处隔一个量一个
    for (const [i, { m, isMouth }] of spotsOf(own, everyM, seen).entries()) for (const isCab of isMouth || i % 2 ? [true, false] : [false]) {
      const view: RailView = { atM: m, isCab }, lidM = isCab ? 6.2 : 1
      const origin = path.frame.at(m)
      spots++
      way.update({ fromM: m - 70, toM: m + 70 }, origin, lidM, false, view)
      const [first] = wallsInside(way.mesh, path, origin)
      if (first) wrong.push(`${own.id} ${isCab ? '驾驶室' : '车外'} ${first}`)
    }
    way.dispose()
  }
  return { spots, wrong }
}

