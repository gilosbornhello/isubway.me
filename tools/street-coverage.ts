// 哪里的楼画全了。标准能算，covers() 照这里写进目录的标记回答；另外逐线列出两侧有多少楼、多少路和空白区间。
import { COVER_M, STEPS } from '../src/line/street-tiles-codec.ts'
import type { AreaKind, BuildingUse } from '../src/line/street-tiles.ts'
import { pathPoints } from '../src/line/shanghai-city.ts'
import { createShanghaiRoutes } from '../src/line/shanghai-route.ts'
import type { DraftBuilding, DraftTile, Step } from './street-encode.ts'
import { GROUND, readQuiet } from './street-areas.ts'
import { isWalk } from './street-roads.ts'
import { awayFrom, boxOf, centreOf, createGrid, isInRing } from './street-shape.ts'
import { alignmentText } from './street-align.ts'
import { besideSights, metres, steps, type City } from './street-source.ts'
import { MOST_WILD, SAMPLES, type WildAt } from './street-wild.ts'

export interface Coverage { /** 这一圈里有没有不算有数据的小格 */ isBlank(ring: readonly Step[]): boolean; coverOf(i: number, j: number): string; /** 从远处看也不放示意楼的小格 */ bareOf(i: number, j: number): string; text: string; summary: string }

const CELL = steps(COVER_M), SIDE = STEPS / CELL
/** 本来就没有楼的地方 */
const OPEN: ReadonlySet<AreaKind> = new Set<AreaKind>(['park', 'grass', 'wood', 'garden', 'farmland', 'water', 'pitch', 'plaza', 'railway', 'construction', 'wetland'])
/** 只画了站房和车棚，不算这一片有楼 */
const MINOR: ReadonlySet<BuildingUse> = new Set<BuildingUse>(['station', 'shed'])
/** 空地以外的部分，楼占到这么多算画了。只有人画的数据时，稀多半是没画完；有机器外框补过的，稀就是真的稀，村子也算 */
const LEAST_BUILT = 0.08, LEAST_BUILT_FILLED = 0.03
/** 空地占到这么多，没有楼也是对的 */
const MOST_OPEN = 0.7
/** 自己不够，但周围八格里有这么多格够，算中间的空当 */
const LEAST_AROUND = 5
const SIDE_M = 300, EVERY_M = 50, LEAST_GAP_M = 300

/** openLand：不画、但确实没有楼的地方，比如机场里面 */
export function coverageOf(city: City, tiles: readonly DraftTile[], openLand: readonly (readonly Step[])[] = [], islands: readonly (readonly Step[])[] = [], /** 水、湿地滩涂和树林，见 street-wild.ts */ wildAt: WildAt = () => null): Coverage {
  const walls = createGrid<DraftBuilding>(steps(200)), open = createGrid<readonly Step[]>(steps(400)), lanes = createGrid<{ a: Step; b: Step; half: number; isDrive: boolean }>(steps(200))
  for (const ring of openLand) open.add(ring, boxOf(ring))
  for (const { buildings, areas, roads } of tiles) {
    for (const own of buildings) walls.add(own, boxOf(own.ring))
    for (const { kind, ring } of areas) if (OPEN.has(kind)) open.add(ring, boxOf(ring))
    for (const { points, widthM, tunnel, class: own } of roads) if (!tunnel) points.forEach((b, i) => { const a = points[i - 1]; if (a) lanes.add({ a, b, half: steps(widthM / 2 + 2), isDrive: !isWalk(own) }, boxOf([a, b])) })
  }
  const leastBuilt = city.config.footprints.length > 0 ? LEAST_BUILT_FILLED : LEAST_BUILT, enough = new Map<string, boolean>(), inside = new Set<string>()
  for (const tile of tiles) for (let a = 0; a < SIDE; a++) for (let b = 0; b < SIDE; b++) {
    const i = tile.i * SIDE + a, j = tile.j * SIDE + b, box = { x0: i * CELL, z0: j * CELL, x1: (i + 1) * CELL, z1: (j + 1) * CELL }
    const nearWalls = walls.near(box).filter(({ use }) => !MINOR.has(use)), nearOpen = open.near(box), nearLanes = lanes.near(box, steps(20)).filter(({ isDrive }) => isDrive)
    let built = 0, empty = 0, all = 0
    for (let p = 0; p < SAMPLES; p++) for (let q = 0; q < SAMPLES; q++) {
      const x = box.x0 + (p + 0.5) * CELL / SAMPLES, z = box.z0 + (q + 0.5) * CELL / SAMPLES
      if (!city.reach.has(x, z)) continue
      all++
      if (nearWalls.some(({ ring }) => isInRing(ring, x, z))) built++
      else if (wildAt(x, z) || nearOpen.some((ring) => isInRing(ring, x, z)) || nearLanes.some((lane) => awayFrom(x, z, lane.a, lane.b) <= lane.half)) empty++
    }
    if (all < SAMPLES * SAMPLES / 4) continue
    inside.add(`${i},${j}`)
    enough.set(`${i},${j}`, empty / all >= MOST_OPEN || built / (all - empty) >= leastBuilt)
  }
  const bare = city.far ? bareCells(tiles, [...islands, ...city.bare, ...readQuiet(city)], wildAt) : new Set<string>(), isBeside = besideSights(city)
  for (const tile of tiles) for (let a = 0; a < SIDE; a++) for (let b = 0; b < SIDE; b++) { const i = tile.i * SIDE + a, j = tile.j * SIDE + b; if (isBeside({ x0: i * CELL, z0: j * CELL, x1: (i + 1) * CELL, z1: (j + 1) * CELL })) bare.add(`${i},${j}`) }
  const isFull = (i: number, j: number): boolean => {
    const own = enough.get(`${i},${j}`)
    if (own !== false) return own ?? false
    let around = 0
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (enough.get(`${i + a},${j + b}`)) around++
    return around >= LEAST_AROUND
  }
  const full = new Set([...inside].filter((key) => { const [i = 0, j = 0] = key.split(',').map(Number); return isFull(i, j) })), hasKey = (key: string): boolean => full.has(key) || bare.has(key), share = `${(full.size / Math.max(1, inside.size) * 100).toFixed(1)}%`
  const hamlets = hamletsIn(full, bare, walls)
  const lines = linesText(city, walls, lanes, (x, z) => hasKey(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`))
  return {
    isBlank(ring) {
      const { x0, z0, x1, z1 } = boxOf(ring)
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const key = `${i},${j}`
        if (inside.has(key) && !full.has(key) && (isInRing(ring, (i + 0.5) * CELL, (j + 0.5) * CELL) || ring.some(([x, z]) => Math.floor(x / CELL) === i && Math.floor(z / CELL) === j))) return true
      }
      return false
    },
    coverOf: (i, j) => marksOf(i, j, hasKey),
    bareOf: (i, j) => marksOf(i, j, (key) => bare.has(key) || hamlets.has(key)),
    text: `# ${city.config.name}：沿线街道覆盖率\n\n由 \`tools/street-build.ts\` 生成，不要手改。标准见 README.md 的「哪里算有数据」。全部范围内 ${share} 的 ${COVER_M} m 小格算有数据。\n\n${city.rails ? '只列地面和高架段，长度是单股道的，两个方向各算一次；' : city.config.reachM.underground === 0 ? '每条线算一个方向，长是全长；地下区间只取了车站周围，其余各列只算取了的地方；' : '每条线算一个方向；'}楼和路都按两侧 ${SIDE_M} m 内算，路是车行路中线总长，不含地下。空白指沿线连续 ${LEAST_GAP_M} m 以上、两侧多数小格没有楼的地方（多半既没画用地，影像也看不出是农田或树林），那里画示意，已有的楼、路和用地仍是真的。\n\n${lines}${city.alignment ? `\n## 和线网对位\n\n${alignmentText(city.alignment)}。\n${offText(city)}` : ''}${city.config.later ? `\n## 以后可以补\n\n${city.config.later.map((own) => `- ${own}`).join('\n')}\n` : ''}`,
    summary: `覆盖：${full.size} / ${inside.size} 个 ${COVER_M} m 小格算有数据（${share}）${city.far ? `；另有 ${[...bare].filter((key) => !full.has(key)).length} 格是水面、岛、湿地、树林、公园和广场，也不放示意楼` : ''}`,
  }
}

/** 一格 64 个小格的标记，每四个并成一个十六进制数字 */
function marksOf(i: number, j: number, isOn: (key: string) => boolean): string {
  let out = ''
  for (let b = 0; b < SIDE; b++) for (let a = 0; a < SIDE; a += 4) {
    let digit = 0
    for (let k = 0; k < 4; k++) if (isOn(`${i * SIDE + a + k},${j * SIDE + b}`)) digit |= 1 << k
    out += digit.toString(16)
  }
  return out
}

/** 往四面各看这么多小格，过半是水和树林的算水中、林中的小村；真楼都不到这么高 */
const HAMLET_REACH = 3, HAMLET_MOST_M = 15
/** 楼画全了、但不该先放示意楼占位的：海湾里的小村只有两层的房子，读到之前立一排高楼，从远处看就是错的 */
function hamletsIn(full: ReadonlySet<string>, bare: ReadonlySet<string>, walls: ReturnType<typeof createGrid<DraftBuilding>>): Set<string> {
  const all = (2 * HAMLET_REACH + 1) ** 2, out = new Set<string>()
  for (const key of full) {
    if (bare.has(key)) continue
    const [i = 0, j = 0] = key.split(',').map(Number)
    let count = 0
    for (let a = -HAMLET_REACH; a <= HAMLET_REACH; a++) for (let b = -HAMLET_REACH; b <= HAMLET_REACH; b++) if (bare.has(`${i + a},${j + b}`)) count++
    if (count * 2 > all && !walls.near({ x0: i * CELL, z0: j * CELL, x1: (i + 1) * CELL, z1: (j + 1) * CELL }).some(({ heightM }) => heightM >= HAMLET_MOST_M)) out.add(key)
  }
  return out
}

/** 大半是水面、岛、湿地、树林、公园和广场的小格，不管取没取到楼都算画全：空着也比立一栋没有的楼好。岛只要沾上就按一半算，岛外一圈是水 */
const MOST_BARE = 0.7, MOST_BARE_BY_ISLAND = 0.5
export function bareCells(tiles: readonly DraftTile[], islands: readonly (readonly Step[])[], wildAt: WildAt = () => null): Set<string> {
  const ground = createGrid<readonly Step[]>(steps(400)), isles = createGrid<readonly Step[]>(steps(400)), out = new Set<string>()
  for (const { areas } of tiles) for (const { kind, ring } of areas) if (GROUND.has(kind)) ground.add(ring, boxOf(ring))
  for (const ring of islands) isles.add(ring, boxOf(ring))
  for (const tile of tiles) for (let a = 0; a < SIDE; a++) for (let b = 0; b < SIDE; b++) {
    const i = tile.i * SIDE + a, j = tile.j * SIDE + b, box = { x0: i * CELL, z0: j * CELL, x1: (i + 1) * CELL, z1: (j + 1) * CELL }, nearGround = ground.near(box), nearIsles = isles.near(box)
    let open = 0, isle = 0, wild = 0
    for (let p = 0; p < SAMPLES; p++) for (let q = 0; q < SAMPLES; q++) {
      const x = box.x0 + (p + 0.5) * CELL / SAMPLES, z = box.z0 + (q + 0.5) * CELL / SAMPLES
      const isWild = wildAt(x, z) !== null
      if (isWild) wild++
      if (nearIsles.some((ring) => isInRing(ring, x, z))) isle++
      else if (isWild || nearGround.some((ring) => isInRing(ring, x, z))) open++
    }
    if ((open + isle) / (SAMPLES * SAMPLES) >= (isle > 0 ? MOST_BARE_BY_ISLAND : MOST_BARE) || wild / (SAMPLES * SAMPLES) >= MOST_WILD) out.add(`${i},${j}`)
  }
  return out
}

/** 露天的股道和地图错开的地方逐处列出。桥面照线网，路照地图，在这里会偏 */
function offText({ offRuns, stops }: City): string {
  if (offRuns.length === 0) return ''
  const rows = [...offRuns].sort((a, b) => b.mostM - a.mostM || a.at.x - b.at.x).map(({ at, lengthM, mostM, isEnd }) => {
    const x = steps(at.x), z = steps(at.z), near = stops.map((stop) => ({ stop, away: Math.hypot(stop.at[0] - x, stop.at[1] - z) })).sort((a, b) => a.away - b.away)[0]
    return `| ${near ? `${near.stop.lineName} ${near.stop.name}` : ''} | ${near ? `${Math.round(metres(x - near.stop.at[0]))}，${Math.round(metres(z - near.stop.at[1]))}` : ''} | ${lengthM} | ${mostM.toFixed(1)} | ${isEnd ? '线网的尽头线比地图多画一截' : '两份资料画得不同'} |`
  })
  return `\n露天的股道每 10 m 量一点，错开超过 5 m 的有这些。写“两份资料画得不同”的，说不准哪份更准，两边都没有改。桥面照线网画，路照地图画，桥面在这里会偏；楼已经让开线网的轨道。位置从最近的站算，向东、向南，米。\n\n| 最近的站 | 东，南 | 长 m | 最大差 m | 怎么回事 |\n|---|---:|---:|---:|---|\n${rows.join('\n')}\n`
}

interface Spot { x: number; z: number; headingRad: number }
/** 一条线：一段或几段，每 EVERY_M 一个点 */
interface Walk { name: string; lengthM: number; runs: Spot[][]; near(at: Spot): string }
function walksOf({ network, rails, stops, reach }: City): Walk[] {
  const nearest = (list: readonly { name: string; at: Step }[]) => ({ x, z }: Spot): string => list.reduce((best, own) => { const away = Math.hypot(own.at[0] - steps(x), own.at[1] - steps(z)); return away < best.away ? { away, name: own.name } : best }, { away: Infinity, name: '' }).name
  if (network) {
    const routes = createShanghaiRoutes(network)
    return network.lines.flatMap((line) => {
      const id = line.routes[0]
      if (!id) return []
      const route = routes.route(id), runs: Spot[][] = [[]]
      // 本来就没取的地下区间不算空白，从那里断开
      for (let m = 0; m <= route.lengthM; m += EVERY_M) { const pose = route.poseAt(m); if (reach.has(steps(pose.x), steps(pose.z))) runs.at(-1)?.push(pose); else if (runs.at(-1)?.length) runs.push([]) }
      return [{ name: line.name.zh, lengthM: route.lengthM, runs: runs.filter(({ length }) => length > 0), near: nearest(stops.filter((stop) => stop.line === route.info.line)) }]
    })
  }
  const lines = new Map<string, Walk>()
  for (const { name = '没写线名', points, structure, isMain } of rails?.tracks ?? []) {
    if (!isMain || structure === 'underground') continue
    const path = pathPoints(points), run: Spot[] = [], own = lines.get(name) ?? { name, lengthM: 0, runs: [], near: nearest(stops) }
    let left = 0
    path.forEach((b, i) => {
      const a = path[i - 1]
      if (!a) return
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      for (; left <= length && length > 0; left += EVERY_M) run.push({ x: a.x + (b.x - a.x) * left / length, z: a.z + (b.z - a.z) * left / length, headingRad: Math.atan2(b.x - a.x, a.z - b.z) })
      left -= length
      own.lengthM += length
    })
    if (run.length > 0) own.runs.push(run)
    lines.set(name, own)
  }
  return [...lines.values()].sort((a, b) => b.lengthM - a.lengthM || (a.name < b.name ? -1 : 1))
}

function linesText(city: City, walls: ReturnType<typeof createGrid<DraftBuilding>>, lanes: ReturnType<typeof createGrid<{ a: Step; b: Step; half: number; isDrive: boolean }>>, isFull: (x: number, z: number) => boolean): string {
  const rows: string[] = [], blanks: string[] = [], reach = steps(SIDE_M)
  for (const { name, lengthM, runs, near } of walksOf(city)) {
    const found = new Set<DraftBuilding>(), roads = new Map<object, number>(), gaps: { from: Spot; to: Spot; m: number }[] = []
    let covered = 0, count = 0
    for (const run of runs) {
      let from = -1
      const close = (to: number) => { const a = run[from], b = run[to], m = (to - from) * EVERY_M; if (from >= 0 && a && b && m >= LEAST_GAP_M) gaps.push({ from: a, to: b, m }); from = -1 }
      run.forEach((pose, i) => {
        const x = steps(pose.x), z = steps(pose.z), here = { x0: x, z0: z, x1: x, z1: z }
        for (const own of walls.near(here, reach)) if (!found.has(own)) { const c = centreOf(own.ring); if (Math.hypot(c[0] - x, c[1] - z) <= reach) found.add(own) }
        for (const own of lanes.near(here, reach)) if (own.isDrive && !roads.has(own)) { const mx = (own.a[0] + own.b[0]) / 2, mz = (own.a[1] + own.b[1]) / 2; if (Math.hypot(mx - x, mz - z) <= reach) roads.set(own, metres(Math.hypot(own.b[0] - own.a[0], own.b[1] - own.a[1]))) }
        const right = [Math.cos(pose.headingRad), Math.sin(pose.headingRad)] as const, seen = [-220, -90, 90, 220].filter((off) => isFull(x + steps(off) * right[0], z + steps(off) * right[1])).length
        count++
        covered += seen / 4
        if (seen >= 2) close(i)
        else if (from < 0) from = i
      })
      close(run.length - 1)
    }
    const all = [...found], tagged = all.filter((own) => own.heightLevel === 'public').length, machine = all.filter((own) => own.outlineLevel === 'inferred').length, roadKm = [...roads.values()].reduce((sum, own) => sum + own, 0) / 1000
    rows.push(`| ${name} | ${(lengthM / 1000).toFixed(1)} | ${all.length} | ${machine} | ${tagged} | ${roadKm.toFixed(0)} | ${(covered / Math.max(1, count) * 100).toFixed(0)}% | ${gaps.length === 0 ? '无' : `${gaps.length} 处，${(gaps.reduce((sum, { m }) => sum + m, 0) / 1000).toFixed(1)} km`} |`)
    const between = (a: string, b: string) => (a === b ? `${a}附近` : `${a}—${b}`)
    if (gaps.length > 0) blanks.push(`- ${name}：${gaps.map(({ from, to, m }) => `${between(near(from), near(to))}（${(m / 1000).toFixed(1)} km）`).join('；')}`)
  }
  return `| 线 | 长 km | 楼 | 其中机器认的 | 高度公开 | 路 km | 有数据 | 空白 |\n|---|---:|---:|---:|---:|---:|---:|---|\n${rows.join('\n')}\n\n## 空白区间\n\n${blanks.length > 0 ? blanks.join('\n') : '没有。'}\n`
}
