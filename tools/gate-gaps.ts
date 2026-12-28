import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MeshBasicMaterial, Vector3 } from 'three'
import { looksFor } from '../src/app/metro-stations.ts'
import { rowIdOf, type GateGaps, type GateRowId } from '../src/line/gate-gaps.ts'
import { shapeOfTrain, trainsOf } from '../src/line/metro-cabs.ts'
import { doorOf } from '../src/line/metro-doors.ts'
import { servicesOf, type ServiceId } from '../src/line/metro-fleet.ts'
import { gateCounts } from '../src/line/metro-gates.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../src/line/shanghai-schema.ts'
import { besideTracks } from '../src/line/station-tracks.ts'
import { createStationStyles } from '../src/line/station-styles.ts'
import { createTrackHeights } from '../src/world/city-heights.ts'
import { berthOf, createRoutePath, withMate, type ExteriorPath } from '../src/world/exterior-path.ts'
import type { TrackFrame } from '../src/world/frame.ts'
import { createBesides } from '../src/world/rail-beside.ts'
import { GATE_HALF_M, gateRows, type Row } from '../src/world/station-gates.ts'
import { designStops, hallOf } from '../src/world/station-hall.ts'
import { createTrain, layoutTrain } from '../src/world/station.ts'
import { readRise } from './city-rise.ts'

// 上海全网每一排站台门离车体多远。用画面上同一套中线、站台和车：先看停稳时整列车，再看进出站时车身从头到尾扫过去。
// 小于 0 的那一排先不画，写进 data/shanghai/gate-gaps.json。--check 只核对，--table 逐排列出。

/** 门口上方的横楣比门多出来的，和 station-gates.ts 一致。半高的没有横楣，也照这么算，宁可多留 */
const BEAM_M = 0.03
/** 车门开着时扇在车身外面，关着时门缝略微凸出 */
const LEAF_M = { open: 0.05, shut: 0.012 } as const
/** 扫过去时车头每次往前多少，每节车看几处 */
const SWEEP = { stepM: 3, points: 8, endM: 0.25 } as const
/** 轨道在站台前后这么长里转得不到这么多，就是直的，不用扫 */
const STRAIGHT = { reachM: 30, rad: 0.002 } as const
/** 两条交路自己这一侧的门，隔不到这么远、走向一样，就是同一排 */
const SAME = { nearM: 1.5, rad: 0.1 } as const

export const GAPS_URL = new URL('../data/shanghai/gate-gaps.json', import.meta.url)
const read = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
export interface Gap { readonly route: string; readonly station: string; readonly row: GateRowId; readonly gapM: number; readonly isStopped: boolean; readonly atM: number; /** 这排门正中在地图上的位置 */ readonly x: number; readonly z: number; readonly heading: number; /** 对面那一排是反方向交路自己的哪一排 */ readonly twin: string | null; /** 旁边的对向轨道没有画全，这一排会断开、跳到本线旁边去 */ readonly isBroken?: true }

const wrap = (rad: number) => rad - 2 * Math.PI * Math.round(rad / (2 * Math.PI)), ORIGIN = { x: 0, y: 0, z: 0 } as ReturnType<TrackFrame['at']>
/** 世界里的一点在中线的哪一处、往右多远 */
function nearest(frame: TrackFrame, p: Vector3, guessM: number): { readonly m: number; readonly lateral: number } {
  let m = guessM, s = frame.at(m)
  for (let i = 0; i < 12; i++) {
    const along = (p.x - s.x) * Math.sin(s.heading) - (p.z - s.z) * Math.cos(s.heading)
    if (Math.abs(along) < 1e-3) break
    m += along
    s = frame.at(m)
  }
  return { m, lateral: (p.x - s.x) * Math.cos(s.heading) + (p.z - s.z) * Math.sin(s.heading) }
}
const isStraight = (frame: TrackFrame, fromM: number, toM: number): boolean => { const first = frame.at(fromM).heading; for (let m = fromM; m <= toM; m += 5) if (Math.abs(wrap(frame.at(m).heading - first)) > STRAIGHT.rad) return false; return true }

/** 全网逐排量一遍。only 只量这几条交路 */
export function measureGaps(only?: readonly string[]): Gap[] {
  const network = read('../data/shanghai/network.json') as ShanghaiNetwork, routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai')), styles = createStationStyles(read('../data/shanghai/metro-stations.json') as Parameters<typeof createStationStyles>[0])
  const least = new Map<string, Gap>(), material = new MeshBasicMaterial()
  const pathOf = (id: string, service: ServiceId | undefined, shape: ReturnType<typeof shapeOfTrain>): ExteriorPath => {
    const route = routes.route(id, service), opposite = routes.route(route.info.opposite, service), along = heights.along(id, service)
    const mated = withMate(createRoutePath(route, along, berthOf(shape), designStops(route, opposite, along, looksFor(route.info, service, styles))), route, opposite, heights.along(opposite.id, service)), besides = createBesides(mated, besideTracks(network, id, service), (station) => route.stop(station).m, (x, z) => route.project(x, z).m)
    return { ...mated, ...(besides && { besides }) }
  }
  for (const { id, line, opposite } of network.routes) if (gateCounts(line) && (!only || only.includes(id))) {
    const shapes = new Map(trainsOf(id).map((train) => { const shape = shapeOfTrain(train, line); return [JSON.stringify([shape.lengthM, shape.widthM, shape.units, shape.formation, shape.doorsPerCar]), shape] as const }))
    // 几种开法走同一条中线、开同样几侧门的，量一种就够
    const ways = new Map([undefined, ...servicesOf(id).map((own) => own.id)].map((service) => { const { isThrough, info } = routes.route(id, service); return [`${isThrough} ${info.stops.map(({ station, m }) => `${station} ${m} ${doorOf(id, station, service).side}`).join()}`, service] as const }))
    for (const service of ways.values()) for (const shape of shapes.values()) {
      const path = pathOf(id, service, shape), half = shape.widthM / 2, { cars, doors } = layoutTrain(shape), lengthM = shape.lengthM, stops = routes.route(id, service).info.stops
      const trains = new Map<TrackFrame, ReturnType<typeof createTrain>>(), trainOn = (frame: TrackFrame) => { const own = trains.get(frame) ?? createTrain({ frame, vehicle: shape, material }); trains.set(frame, own); return own }
      stops.forEach(({ station, m }, index) => {
        const hall = hallOf(path, index, m)
        for (const row of gateRows(path, hall, doors)) {
          const last = row.centresM.at(-1)
          if (last === undefined) continue
          const { fromM, toM } = hall, faceM = Math.abs(row.lateral) - GATE_HALF_M - BEAM_M, sign = Math.sign(row.lateral), train = trainOn(row.frame), p = new Vector3()
          let gapM = Infinity, atM = 0, isStopped = false
          const look = (frontM: number, own: readonly number[], points: number, stopped: boolean) => train.eachCar(frontM, ORIGIN, (i, matrix) => {
            const car = cars[i]
            if (!car || !own.includes(i) || frontM - car.rearM > toM || frontM - car.frontM < fromM) return
            const midM = (car.frontM + car.rearM) / 2, reach = (car.rearM - car.frontM) / 2 - SWEEP.endM
            for (let k = 0; k <= points; k++) {
              const z = -reach + 2 * reach * k / points, isDoor = stopped && doors.some((door) => Math.abs(door - midM - z) < 1.5)
              const at = nearest(row.frame, p.set(sign * (half + (isDoor ? LEAF_M.open : LEAF_M.shut)), 1.5, z).applyMatrix4(matrix), frontM - midM - z), gap = faceM - at.lateral * sign
              if (at.m > fromM && at.m < toM && gap < gapM) { gapM = gap; atM = at.m - m; isStopped = stopped }
            }
          })
          // 对面那一排没有配上对向轨道的，外边那股是示意，没有车开，不用量
          const hasTrack = row.isOwn || row.frame !== path.frame, mate = hasTrack && !row.isOwn ? hall.mate : null
          let isBroken = false
          if (mate) for (let at = fromM; at <= toM; at += SWEEP.stepM) if (mate.offsetAt(at) === null) isBroken = true
          if (row.isOwn) look(m, cars.map((_, i) => i), 24, true)
          // 起点的车不从后面来，终点的车不往前去；对向的车倒着看也一样。直的站台处处一样，看一处就够
          const isLoop = path.lapM !== undefined, haltM = row.isOwn ? m : last + (doors[0] ?? 0), startM = !isLoop && index === 0 ? haltM : fromM, endM = !isLoop && index === stops.length - 1 ? haltM : toM + lengthM, some = [...new Set([0, Math.floor(cars.length / 2), cars.length - 1])]
          if (isBroken) gapM = Infinity
          else if (hasTrack && isStraight(row.frame, fromM - STRAIGHT.reachM, toM + STRAIGHT.reachM)) look(haltM, some, SWEEP.points, false)
          else if (hasTrack) for (let frontM = startM; frontM <= endM; frontM += SWEEP.stepM) look(frontM, some, SWEEP.points, false)
          const name = rowIdOf(row), key = `${id}|${station}|${name}`, before = least.get(key)
          const middle = row.frame.at((fromM + toM) / 2), [x, , z] = middle.place(row.lateral, 0)
          if (!before || before.gapM > gapM) least.set(key, { route: id, station, row: name, gapM, isStopped, atM, x, z, heading: middle.heading, twin: row.isOwn ? null : `${opposite}|${station}|${rowIdOf({ side: row.into < 0 ? 1 : -1, isOwn: true })}`, ...(isBroken && { isBroken }) })
        }
      })
      for (const train of trains.values()) train.dispose()
    }
  }
  return [...least.values()]
}

/** 伸进车体的几排。同一排门在各条交路、两个方向里要么都画、要么都不画，所以有一处量出来伸进去，别处也记上；数取最小的 */
export function gapsOf(all: readonly Gap[]): GateGaps {
  const keyOf = ({ route, station, row }: Gap) => `${route}|${station}|${row}`, least = new Map(all.map((gap) => [keyOf(gap), gap.gapM])), links: (readonly [string, string])[] = []
  for (const gap of all) if (gap.twin !== null && least.has(gap.twin)) links.push([keyOf(gap), gap.twin])
  const own = all.filter(({ twin }) => twin === null)
  own.forEach((a, i) => { for (const b of own.slice(i + 1)) if (Math.hypot(a.x - b.x, a.z - b.z) < SAME.nearM && Math.abs(wrap(a.heading - b.heading)) < SAME.rad) links.push([keyOf(a), keyOf(b)]) })
  for (let isMoving = true; isMoving;) {
    isMoving = false
    for (const [a, b] of links) { const x = least.get(a) ?? Infinity, y = least.get(b) ?? Infinity, low = Math.min(x, y); if (low < 0 && x !== y) { least.set(a, low); least.set(b, low); isMoving = true } }
  }
  const out: Record<string, Record<string, Partial<Record<GateRowId, number | null>>>> = {}
  for (const gap of all) { const gapM = least.get(keyOf(gap)) ?? Infinity; if (gapM < 0 || gap.isBroken) ((out[gap.route] ??= {})[gap.station] ??= {})[gap.row] = gapM < 0 ? Math.floor(gapM * 1000) / 1000 : null }
  return out
}
export function gapsText(routes: GateGaps): string {
  const networkText = readFileSync(new URL('../data/shanghai/network.json', import.meta.url), 'utf8')
  const head = { schema: 'itrain.shanghai-gate-gaps/1', level: 'inferred', note: '先不画的站台门。照现在的站台和中线，这一排门会伸进停稳或进出站的车体。数是门的内边离车体最近多少米，负的是伸进去；同一排门在几条交路里都看得到的，取最小的一个。null 是旁边的对向轨道没有画全，对面那一排没有地方立。由 tools/gate-gaps.ts 算出，不要手改；中线、站台、车辆资料变了就重算。', network: createHash('sha256').update(networkText).digest('hex').slice(0, 16) }
  const rows = Object.entries(routes).map(([id, own]) => `    ${JSON.stringify(id)}: {\n${Object.entries(own).map(([station, sides]) => `      ${JSON.stringify(station)}: ${JSON.stringify(sides)}`).join(',\n')}\n    }`)
  return `{\n${Object.entries(head).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)},`).join('\n')}\n  "routes": {\n${rows.join(',\n')}\n  }\n}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = measureGaps(), known = gapsOf(all), text = gapsText(known)
  if (process.argv.includes('--table')) for (const { route, station, row, gapM, isStopped, atM } of [...all].sort((a, b) => a.gapM - b.gapM)) console.log([gapM.toFixed(3), station, row, isStopped ? '停稳' : '进出站', atM.toFixed(0), route].join('\t'))
  else if (process.argv.includes('--check')) { if (readFileSync(GAPS_URL, 'utf8') !== text) throw new Error('gate-gaps.json 与重算结果不同，请运行 node --import tsx tools/gate-gaps.ts') }
  else { writeFileSync(GAPS_URL, text); console.log(`${all.length} 排，量出来伸进车体 ${all.filter(({ gapM }) => gapM < 0).length} 排，连同各交路里的同一排先不画 ${Object.values(known).flatMap((own) => Object.values(own)).reduce((sum, rows) => sum + Object.keys(rows).length, 0)} 排，${Buffer.byteLength(text)} 字节`) }
}
