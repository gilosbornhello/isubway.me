import { readFileSync } from 'node:fs'
import type { Mesh, BufferGeometry } from 'three'
import { doorOf, type DoorSide } from '../../src/line/metro-doors.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { berthOf, createRoutePath, type ExteriorPath } from '../../src/world/exterior.ts'
import { readRise } from '../../tools/city-rise.ts'

// 看三维站台画在哪里：两个站台测试共用。
export const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
export const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))
export const berthAt = (id: string) => berthOf(shapeOf(fleetOf(id)))
/** 按资料给每一站的侧 */
export const sided = (id: string): ExteriorPath => createRoutePath(routes.route(id), heights.along(id), berthAt(id), routes.route(id).info.stops.map(({ station }) => ({ side: doorOf(id, station).side })))
export const IN = { grown: 0, lidM: 6.2, isAlone: true, isCab: true } as const

export interface Point { readonly aheadM: number; readonly lateral: number; readonly height: number; readonly colour: string }
/** 一个网格里画出来的点，换到「往前、往右、离当地轨面」。只留车头前后 14 m，再远会随弯道偏开 */
export function pointsOf(mesh: Mesh, { frame }: ExteriorPath, m: number): Point[] {
  const { geometry } = mesh as Mesh<BufferGeometry>, at = geometry.getAttribute('position'), colour = geometry.getAttribute('color'), origin = frame.at(m), sin = Math.sin(origin.heading), cos = Math.cos(origin.heading)
  const count = Number.isFinite(geometry.drawRange.count) ? geometry.drawRange.count / 6 * 4 : at.count, out: Point[] = []
  for (let i = 0; i < count; i++) {
    const aheadM = at.getX(i) * sin - at.getZ(i) * cos
    if (Math.abs(aheadM) < 14) out.push({ aheadM, lateral: at.getX(i) * cos + at.getZ(i) * sin, height: at.getY(i) - (frame.at(m + aheadM).y - origin.y), colour: colour ? [colour.getX(i), colour.getY(i), colour.getZ(i)].map((c) => c.toFixed(3)).join() : '' })
  }
  return out
}
/** 黄线在露天和地下的两种高度 */
const isYellowHigh = (height: number) => (height > 1.055 && height < 1.07) || (height > 1.155 && height < 1.17)
export const yellowOf = (points: readonly Point[]) => points.filter(({ height, lateral }) => isYellowHigh(height) && Math.abs(lateral) < 2.6)
export const sidesIn = (points: readonly Point[]): string => [points.some(({ lateral }) => lateral < -1.4) ? 'left' : '', points.some(({ lateral }) => lateral > 1.4) ? 'right' : ''].filter(Boolean).join()
const DRAWN: Readonly<Record<DoorSide | 'unknown', string>> = { left: 'left', right: 'right', both: 'left,right', unknown: 'left,right' }
export const wantedAt = (id: string, station: string): string => DRAWN[doorOf(id, station).side ?? 'unknown']
