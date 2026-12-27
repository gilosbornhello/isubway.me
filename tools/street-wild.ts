// 水面、湿地滩涂和树林在哪里：那里没有成排的楼，不许补示意的楼、店和车。
// 只用来判断，不画。所以不占成品的体积，边界也不必细。
import { COVER_M } from '../src/line/street-tiles-codec.ts'
import { readFlats, readTowns } from './street-areas.ts'
import type { Step } from './street-encode.ts'
import { boxOf, type Box, type Shape } from './street-shape.ts'
import { steps, type City } from './street-source.ts'

export type Wild = 'water' | 'wetland' | 'wood'
/** 和 street-coverage.ts 在每个小格里取的点对齐：横竖各取 8 个，每点代表这么大一块 */
export const SAMPLES = 8
export const SAMPLE = steps(COVER_M) / SAMPLES

const NONE = 0, LAND = 1, KINDS: readonly Wild[] = ['water', 'wetland', 'wood'], codeOf = (kind: Wild): number => 2 + KINDS.indexOf(kind)
/** 影像分类里算数的几类。裸地多半是工地和停车场，农田和草地里有村子，都不算 */
const SEEN: Readonly<Record<string, Wild>> = { wetland: 'wetland', mangrove: 'wetland', forest: 'wood' }

/** 过半是水、湿地和树林的小格，不放示意楼 */
export const MOST_WILD = 0.5

/** 一点是不是水、湿地或树林。小格外、说不清的地方答 null */
export type WildAt = (x: number, z: number) => Wild | null
type Facts = Pick<City, 'landCover' | 'sea'> & { readonly flats: readonly Shape[]; /** 有楼的用地，盖过树林，盖不过水和湿地 */ readonly towns: readonly Shape[]; /** 影像取了的范围，几块 */ readonly seenIn: readonly Box[] }

export function wildOf({ landCover, sea, flats, towns, seenIn }: Facts, { x0, z0, x1, z1 }: Box): WildAt {
  const i0 = Math.floor(x0 / SAMPLE), j0 = Math.floor(z0 / SAMPLE), wide = Math.ceil(x1 / SAMPLE) - i0, deep = Math.ceil(z1 / SAMPLE) - j0, cells = new Uint8Array(wide * deep)
  /** 逐行求和轮廓的交点，两两之间是里面。外圈和洞一起算，洞自然空出来 */
  const paint = (rings: readonly (readonly Step[])[], code: number, only?: number): void => {
    const rows = new Map<number, number[]>()
    for (const ring of rings) ring.forEach(([bx, bz], i) => {
      const [ax, az] = ring.at(i - 1) ?? [bx, bz], low = Math.min(az, bz), high = Math.max(az, bz)
      for (let j = Math.max(0, Math.ceil(low / SAMPLE - 0.5) - j0); j < deep; j++) {
        const z = (j + j0 + 0.5) * SAMPLE
        if (z >= high) break
        const cuts = rows.get(j) ?? []
        cuts.push(ax + (bx - ax) * (z - az) / (bz - az))
        rows.set(j, cuts)
      }
    })
    for (const [j, cuts] of rows) {
      cuts.sort((a, b) => a - b)
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const from = Math.max(0, Math.ceil((cuts[k] ?? 0) / SAMPLE - 0.5) - i0), to = Math.min(wide, Math.ceil((cuts[k + 1] ?? 0) / SAMPLE - 0.5) - i0)
        if (only !== undefined) { for (let at = j * wide + from; at < j * wide + to; at++) if (cells[at] === only) cells[at] = code } else if (to > from) cells.fill(code, j * wide + from, j * wide + to)
      }
    }
  }
  // Overture 的这份分类不收水面：取了的范围里，哪一类都没有的就是水
  for (const box of seenIn) paint([[[box.x0, box.z0], [box.x0, box.z1], [box.x1, box.z1], [box.x1, box.z0]]], codeOf('water'))
  const all = { x0, z0, x1, z1 }
  for (const { kind, rings } of landCover) {
    const [outer] = rings, own = SEEN[kind]
    if (outer && outer.length >= 3 && meets(boxOf(outer), all)) paint(rings, own ? codeOf(own) : LAND)
  }
  for (const { outer, holes } of towns) paint([outer, ...holes], LAND, codeOf('wood'))
  for (const { outer, holes } of sea) paint([outer, ...holes], codeOf('water'))
  for (const { outer, holes } of flats) paint([outer, ...holes], codeOf('wetland'))
  return (x, z) => {
    const i = Math.floor(x / SAMPLE) - i0, j = Math.floor(z / SAMPLE) - j0, code = i >= 0 && i < wide && j >= 0 && j < deep ? cells[j * wide + i] ?? NONE : NONE
    return KINDS[code - 2] ?? null
  }
}
const meets = (a: Box, b: Box): boolean => a.x0 <= b.x1 && a.x1 >= b.x0 && a.z0 <= b.z1 && a.z1 >= b.z0

/** 一座城的，三样资料合起来 */
export const wildIn = (city: City): WildAt => wildOf({ ...city, flats: readFlats(city), towns: readTowns(city), seenIn: seenBoxes(city) }, city.wideBox)

/** 取数的命令里依次写着西、南、东、北 */
function seenBoxes({ config, place }: Pick<City, 'config' | 'place'>): Box[] {
  return config.landCover.map(({ query, file }) => {
    const [west, south, east, north] = (/ (-?\d+\.\d+) (-?\d+\.\d+) (-?\d+\.\d+) (-?\d+\.\d+) /.exec(query)?.slice(1) ?? []).map(Number)
    if (west === undefined || south === undefined || east === undefined || north === undefined) throw new Error(`query 里认不出范围：${file}`)
    return boxOf([place({ lat: north, lon: west }), place({ lat: south, lon: east })])
  })
}
/** 一个小格里水、湿地和树林占几成 */
export function wildShare(wildAt: WildAt, x0: number, z0: number): number {
  let count = 0
  for (let p = 0; p < SAMPLES; p++) for (let q = 0; q < SAMPLES; q++) if (wildAt(x0 + (p + 0.5) * SAMPLE, z0 + (q + 0.5) * SAMPLE)) count++
  return count / (SAMPLES * SAMPLES)
}
