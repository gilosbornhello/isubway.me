import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { looksFor } from '../../src/app/metro-stations.ts'
import { resetCity } from '../../src/line/city-facts.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { besideTracks } from '../../src/line/station-tracks.ts'
import { createStationStyles } from '../../src/line/station-styles.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { berthOf, createExterior, createRoutePath, slotAlong, type ExteriorPath } from '../../src/world/exterior.ts'
import { isTrough, TROUGH, withMate, type SlotSpot } from '../../src/world/exterior-path.ts'
import type { TrackFrame } from '../../src/world/frame.ts'
import { createBesides } from '../../src/world/rail-beside.ts'
import { designStops } from '../../src/world/station-hall.ts'
import { readRise } from '../../tools/city-rise.ts'
import * as shanghai from './metro-platforms.shared.ts'

// 露天进洞的地方：轨面刚低过路面就要让开，钢轨、道砟、第三轨一点也不能压在铺面底下。开了的城每个洞口都看，驾驶室和车外的每一个窗口都看。
afterEach(() => resetCity())
const FILES = ['metro-doors', 'metro-fleets', 'metro-forms', 'metro-limits', 'metro-power', 'metro-cabs'] as const
const CITIES = ['shanghai', ...readdirSync(new URL('../../src/line/cities', import.meta.url)).map((name) => name.replace('.ts', ''))]
/** 离中线多远、比轨面高多少：钢轨、第三轨、道床面、道砟边。见 rail-bed.ts、power-draw.ts */
const PARTS = [[0.72, 0], [1.45, 0], [1.75, -0.2], [2.2, -0.42]] as const
const SHIFT_M = 30, WINDOWS = [{ isCab: true, behindM: 45, aheadM: 450 }, { isCab: false, behindM: 225, aheadM: 165 }] as const

const outOf = (px: number, pz: number, qx: number, qz: number, x: number, z: number): number => { const dx = qx - px, dz = qz - pz, long = Math.hypot(dx, dz); return long < 0.01 ? -1e5 : ((x - px) * dz - (z - pz) * dx) / long }
/** 与 city-material.ts 的 gapOf 相同 */
function isOpen(spots: readonly SlotSpot[], x: number, z: number): boolean {
  return spots.some((b, i) => {
    const a = spots[i - 1]
    if (!a || (a.halfM <= 0 && b.halfM <= 0) || Math.min(Math.hypot(a.x - x, a.z - z), Math.hypot(b.x - x, b.z - z)) > 80) return false
    const ax = Math.cos(a.heading) * a.halfM, az = Math.sin(a.heading) * a.halfM, bx = Math.cos(b.heading) * b.halfM, bz = Math.sin(b.heading) * b.halfM
    return Math.max(outOf(a.x - ax, a.z - az, b.x - bx, b.z - bz, x, z), outOf(b.x + bx, b.z + bz, a.x + ax, a.z + az, x, z), outOf(b.x - bx, b.z - bz, b.x + bx, b.z + bz, x, z) - 0.02, outOf(a.x + ax, a.z + az, a.x - ax, a.z - az, x, z) - 0.02) < 0
  })
}
interface Track { readonly name: string; readonly frame: TrackFrame; isHere(m: number): boolean }
/** 画得出来的几股：对向、站里其余的埋在自己的路面底下时不画，见 exterior-way.ts */
function tracksOf(path: ExteriorPath): Track[] {
  const { mate, besides, groundY } = path, seen = (frame: TrackFrame, m: number) => groundY - frame.at(m).y <= 0
  return [
    { name: '本线', frame: path.frame, isHere: () => true },
    ...(mate ? [{ name: '对向', frame: mate.frame, isHere: (m: number) => [-1, 0, 1].every((by) => mate.offsetAt(m + by) !== null) && (mate.isShared(m) || seen(mate.frame, m)) }] : []),
    ...(besides?.list ?? []).map((own) => ({ name: '站里另一股', frame: own.frame, isHere: (m: number) => own.offsetAt(m) !== null && (isTrough(path, m) || seen(own.frame, m)) })),
  ]
}
for (const city of CITIES) test(`${city}：每个洞口的钢轨、道砟、第三轨都不压在铺面底下`, (t) => {
  const url = (name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url), read = (name: string): unknown => JSON.parse(readFileSync(url(name), 'utf8'))
  if (city !== 'shanghai') resetCity({ id: city, files: Object.fromEntries(FILES.filter((name) => existsSync(url(name))).map((name) => [name, read(name)])) })
  const network = read('network') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise(city)), styles = createStationStyles(read('metro-stations'))
  const bads = new Map<string, number>()
  let mouths = 0, asked = 0
  for (const { id, line } of network.routes) {
    if (line === 'maglev') continue // 走在轨道梁上，不进洞
    const route = routes.route(id), other = routes.route(route.info.opposite), along = heights.along(id), tracks = besideTracks(network, id)
    const mated = withMate(createRoutePath(route, along, berthOf(shapeOf(fleetOf(id))), designStops(route, other, along, looksFor(route.info, undefined, styles))), route, other, heights.along(other.id))
    const besides = createBesides(mated, tracks, (station) => route.stop(station).m, (x, z) => route.project(x, z).m), lids = heights.lids(id), path: ExteriorPath = { ...mated, ...(besides && { besides }), lids }, all = tracksOf(path)
    /** 贴着地到埋到 5 m 的一截截 */
    const slopes: { fromM: number; toM: number }[] = []
    for (let m = 1; m <= route.lengthM; m += 2) {
      const upM = path.frame.at(m).y - path.groundY, isCut = !isTrough(path, m) && upM <= -TROUGH.deepM + 1
      if (upM > 0.5 || isCut) continue
      const last = slopes.at(-1)
      if (last && m - last.toM <= 2) last.toM = m
      else slopes.push({ fromM: m, toM: m })
    }
    for (const { fromM, toM } of slopes) {
      if (path.frame.at(fromM).y >= path.groundY && path.frame.at(toM).y >= path.groundY && all.length < 2) continue
      mouths++
      for (const { isCab, behindM, aheadM } of WINDOWS) for (let at = Math.ceil((fromM - aheadM) / SHIFT_M) * SHIFT_M; at <= toM + behindM; at += SHIFT_M) {
        if (at < 0 || at > route.lengthM) continue
        const spots = slotAlong(path, at - behindM, at + aheadM, isCab ? 0 : 1)
        for (let m = Math.max(fromM, at - behindM + 1 + (at - behindM) % 2); m <= Math.min(toM, at + aheadM - 1); m += 2) for (const { name, frame, isHere } of all) {
          if (!isHere(m)) continue
          // 平桥底下本来就盖着
          if (lids.some((lid) => m > lid.fromM - 1 && m < lid.toM + 1)) continue
          const own = frame.at(m)
          for (const [aside, high] of PARTS) for (const side of [-1, 1]) {
            if (own.y + high >= path.groundY) continue
            const [x, , z] = own.place(aside * side, 0), here = path.frame.at(m), pastM = 1.5 * ((x - here.x) * Math.sin(here.heading) - (z - here.z) * Math.cos(here.heading))
            // 斜着进洞的一股，外侧的钢轨先过洞口的端墙，已经在墙后面了；画到头的那一股也一样。弯道内侧的里程走得快，多算一半
            if (m + pastM > at + aheadM || (own.y < path.groundY && !isTrough(path, m + pastM)) || !isHere(m + pastM) || lids.some((lid) => m + pastM > lid.fromM && m + pastM < lid.toM)) continue
            asked++
            if (isOpen(spots, x, z)) continue
            const key = `${id} ${Math.round((fromM + toM) / 2)} ${name} ${isCab ? '驾驶室' : '车外'}`
            bads.set(key, (bads.get(key) ?? 0) + 1)
          }
        }
      }
    }
  }
  t.diagnostic(`${mouths} 处，量了 ${asked} 点，${bads.size} 处被盖住：${[...bads].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([key, n]) => `${key} ${n}`).join('；')}`)
  assert.equal(bads.size, 0)
})

test('贴着地的轨道两边 6 米都是碎石，一直铺到开始往下走的地方，不露出底下的铺装', () => {
  const { network, routes } = shanghai, own = routes.route(network.routes[0]?.id ?? ''), route = { ...own, info: { ...own.info, stops: [] } }, downAt = (m: number) => Math.max(-11, 0.8 - Math.max(0, m - 500) * 0.03), path = createRoutePath(route, downAt), exterior = createExterior({ path, vehicle: shapeOf(fleetOf(own.id)), uniforms: createCityUniforms() })
  exterior.update({ frontM: 450, doorProgress: 0, origin: path.frame.at(450), grown: 0, lidM: 6.2, isAlone: true, isCab: true })
  const at = exterior.way.geometry.getAttribute('position'), index = exterior.way.geometry.index ?? assert.fail(), origin = path.frame.at(450), by = exterior.way.position, [ox, oy, oz] = [by.x + origin.x, by.y + origin.y, by.z + origin.z]
  /** 从正上方往下看，这一点最高的面离地多高 */
  const topAt = (x: number, z: number): number => {
    let top = -Infinity
    for (let i = 0; i < exterior.way.geometry.drawRange.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => { const v = index.getX(i + k); return { x: at.getX(v) + ox, y: at.getY(v) + oy, z: at.getZ(v) + oz } })
      if (!a || !b || !c) continue
      const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z), s = ((b.x - x) * (c.z - z) - (c.x - x) * (b.z - z)) / area, t = ((c.x - x) * (a.z - z) - (a.x - x) * (c.z - z)) / area
      if (Math.abs(area) > 1e-6 && s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) top = Math.max(top, a.y * s + b.y * t + c.y * (1 - s - t))
    }
    return top
  }
  for (const m of [430, 470, 505, 515, 524]) for (const aside of [2.8, 3.6, 4.5, 5.9]) for (const side of [-1, 1]) {
    const [x, , z] = path.frame.at(m).place(aside * side, 0), top = topAt(x, z)
    assert.ok(top > (aside < 3 ? -1 : 0), `${m} m，离中线 ${aside * side} m：${top}`)
  }
  exterior.dispose()
})
