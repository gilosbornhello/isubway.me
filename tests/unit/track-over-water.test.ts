import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CITIES } from '../../src/line/cities.ts'
import type { CityNetwork } from '../../src/line/city-pack.ts'
import { unpackLine } from '../../src/line/shanghai-geo.ts'
import { decodeAll, readStreetFiles } from '../../tools/street-check.ts'

// 线路压在水面上时，敷设只能是地下或桥。写成地面或未知，画出来就是贴着水面开。
// 地图没有隧道标签又跨着水的只能是桥：写成高架、推定，理由写「跨水，地图没有桥的标签」。这里不留例外，新开的城一样要过。
// 水面取两份：街道格子里的，和地标包里的江河海湾。

type Spot = readonly [x: number, y: number]
interface Water { readonly rings: readonly (readonly Spot[])[]; readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number }
/** 桥头和岸线两份资料差几米、贴地跨过的小河沟，不算压在水上 */
const BANK_M = 15
const CELL_M = 500
const ROOT = new URL('../../data/', import.meta.url)

const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8')) as T
const waterOf = (rings: readonly (readonly Spot[])[]): Water => {
  const xs = (rings[0] ?? []).map(([x]) => x), ys = (rings[0] ?? []).map(([, y]) => y)
  return { rings, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}
/** 外框里、岛外面 */
const isWet = ([x, y]: Spot, { rings, x0, x1, y0, y1 }: Water): boolean => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  let isIn = false
  for (const ring of rings) ring.forEach(([ax, ay], i) => { const [bx, by] = ring.at(i - 1) ?? [ax, ay]; if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) isIn = !isIn })
  return isIn
}
const metres = (packed: readonly number[]): Spot[] => unpackLine([...packed]).map(([x, y]) => [x / 100, y / 100])

function watersOf(city: string): Map<string, Water[]> {
  const problems: string[] = [], tiles = decodeAll(readStreetFiles(fileURLToPath(new URL(`${city}/streets`, ROOT))), problems), grid = new Map<string, Water[]>()
  assert.deepEqual(problems, [])
  const ponds = tiles.flatMap(({ areas }) => areas.flatMap(({ kind, ring }) => (kind === 'water' ? [waterOf([ring.map(({ x, z }): Spot => [x, -z])])] : [])))
  const lakes = existsSync(new URL(`${city}/city-sights.json`, ROOT)) ? read<{ lakes?: { outline: number[]; holes?: number[][] }[] }>(`${city}/city-sights.json`).lakes ?? [] : []
  for (const water of [...ponds, ...lakes.map(({ outline, holes = [] }) => waterOf([outline, ...holes].map(metres)))]) {
    for (let i = Math.floor(water.x0 / CELL_M); i <= Math.floor(water.x1 / CELL_M); i++) for (let j = Math.floor(water.y0 / CELL_M); j <= Math.floor(water.y1 / CELL_M); j++) { const list = grid.get(`${i},${j}`); if (list) list.push(water); else grid.set(`${i},${j}`, [water]) }
  }
  return grid
}

/** 写着地面或未知、却连着在水上的各截，隔 1 m 看一眼 */
function wetRuns({ tracks, routes }: Pick<CityNetwork, 'tracks' | 'routes'>, waters: ReadonlyMap<string, readonly Water[]>): string[] {
  const lineOf = new Map(routes.flatMap(({ line, tracks: own }) => own.map((index) => [index, line] as const)))
  return tracks.flatMap(({ structure, points }, index) => {
    if (structure === 'underground' || structure === 'elevated') return []
    const line = metres(points), runs: [from: number, to: number][] = []
    let fromM = 0
    line.forEach((b, i) => {
      const a = line[i - 1]
      if (!a) return
      const longM = Math.hypot(b[0] - a[0], b[1] - a[1])
      for (let s = 0.5; s < longM; s++) {
        const at: Spot = [a[0] + (b[0] - a[0]) * s / longM, a[1] + (b[1] - a[1]) * s / longM], last = runs.at(-1), m = fromM + s
        if (!(waters.get(`${Math.floor(at[0] / CELL_M)},${Math.floor(at[1] / CELL_M)}`) ?? []).some((water) => isWet(at, water))) continue
        if (last && m - last[1] < 3) last[1] = m; else runs.push([m, m])
      }
      fromM += longM
    })
    return runs.map(([from, to]) => to - from + 1).filter((longM) => longM > BANK_M).map((longM) => `${lineOf.get(index) ?? '场线'} ${structure} ${Math.round(longM)}`)
  })
}

for (const { id: city } of CITIES) test(`${city}：压在水面上的线路只写地下或桥，不写地面和未知`, () => {
  assert.deepEqual(wetRuns(read<CityNetwork>(`${city}/network.json`), watersOf(city)), [])
})
test('把过东河的隧道改回未知，就报得出来', () => {
  const { tracks, routes } = read<CityNetwork>('newyork/network.json'), waters = watersOf('newyork')
  const own = new Set(routes.filter(({ line }) => ['r', 'n', 'w'].includes(line)).flatMap((route) => route.tracks))
  const spoilt = tracks.map((track, i) => (own.has(i) && track.structure === 'underground' ? { ...track, structure: 'unknown' as const } : track))
  assert.ok(wetRuns({ tracks: spoilt, routes }, waters).some((run) => /unknown/.test(run)))
})
