import { pathPoints } from '../line/shanghai-city.ts'
import { streetHalfM, type CityMask, type Cover } from '../line/shanghai-mask.ts'
import type { ShanghaiCity, ShanghaiCorridor } from '../line/shanghai-schema.ts'
import type { Block } from './city-blocks.ts'
import { resample, type Flat } from './city-geometry.ts'

// 固定种下的树：街道两侧、江边步道、三站沿线的楼间和公园里。资料没有树，间距和位置都是示意。
// 示意街区院子里的树跟着街区走，在 city-blocks.ts。

const STREET_EVERY_M = 17, RIVER_EVERY_M = 21, YARD_EVERY_M = 23, PARK_EVERY_M = 16
/** 江边两排，离水多远 */
const PROMENADE_M = [17, 32] as const
/** 树冠离墙 */
const CLEAR_M = 3.5
const INDEX_M = 60
/** 车行大路和人行小路不种行道树 */
const BARE = /motorway|trunk|footway|path|service|_link/

export interface Woods {
  readonly city: Pick<ShanghaiCity, 'parks'>
  readonly corridor: ShanghaiCorridor
  readonly rivers: readonly { readonly points: readonly Flat[]; readonly halfM: number }[]
  readonly mask: CityMask
  /** 有资料的楼，树要避开 */
  readonly real: readonly Block[]
}

/** 分很多小步，最后返回全部 */
export function* plantTrees({ city, corridor, rivers, mask, real }: Woods): Generator<void, Block[]> {
  const out: Block[] = [], isInHouse = createHouseIndex(real)
  let seed = 0
  const plant = (x: number, z: number, share: number, on: readonly Cover[], marginM: number): void => {
    seed++
    if (fraction(seed * 0.29) >= share || !on.includes(mask.coverAt(x, z, marginM)) || isInHouse(x, z)) return
    const sizeM = 5.5 + 3 * fraction(seed * 0.618)
    out.push({ x, z, eastWestM: sizeM, northSouthM: sizeM, heightM: sizeM * 1.25, baseM: 0, turnRad: seed, kind: 'mass', tone: fraction(seed * 0.37) })
  }
  /** 沿线两侧各一排 */
  function alongside(line: readonly Flat[], everyM: number, offsetM: number, use: (x: number, z: number) => void): void {
    resample(line, everyM, (a, b, t) => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })).forEach((p, i, all) => {
      const q = all[i - 1], lengthM = q ? Math.hypot(p.x - q.x, p.z - q.z) : 0
      if (q && lengthM > everyM * 0.45) for (const side of [-1, 1]) use((p.x + q.x) / 2 - (p.z - q.z) / lengthM * offsetM * side, (p.z + q.z) / 2 + (p.x - q.x) / lengthM * offsetM * side)
    })
  }

  for (const [i, { points, roadClass, structure }] of corridor.roads.entries()) {
    if (structure !== 'surface' || BARE.test(roadClass)) continue
    alongside(pathPoints(points), STREET_EVERY_M, streetHalfM(roadClass) + 1.5, (x, z) => plant(x, z, 1, ['mapped', 'open', 'park'], 0))
    if (i % 12 === 0) yield
  }
  for (const { points, halfM } of rivers) for (const awayM of PROMENADE_M) {
    alongside(points, RIVER_EVERY_M, halfM + awayM, (x, z) => plant(x, z, 0.78, ['open', 'park', 'mapped'], 3))
    yield
  }
  const { westM, eastM, northM, southM } = corridor.buildingBounds
  for (let x = westM, i = 0; x < eastM; x += YARD_EVERY_M, i++) {
    for (let z = -northM; z < -southM; z += YARD_EVERY_M) plant(x + 18 * fraction(seed * 0.71), z + 18 * fraction(seed * 0.43), 0.7, ['mapped'], 2)
    if (i % 12 === 0) yield
  }
  // 徐家汇公园两份资料里都有，只种一遍
  for (const { points } of [...city.parks.filter(({ name }) => !corridor.parks.some((park) => park.name === name)), ...corridor.parks]) {
    const line = pathPoints(points), xs = line.map((p) => p.x), zs = line.map((p) => p.z)
    for (let x = Math.min(...xs); x < Math.max(...xs); x += PARK_EVERY_M) for (let z = Math.min(...zs); z < Math.max(...zs); z += PARK_EVERY_M) plant(x + 9 * fraction(seed * 0.71), z + 9 * fraction(seed * 0.43), 0.62, ['park'], 0)
    yield
  }
  return out
}

function createHouseIndex(real: readonly Block[]): (x: number, z: number) => boolean {
  const near = new Map<string, Block[]>()
  for (const block of real) {
    const reachM = Math.hypot(block.eastWestM, block.northSouthM) / 2 + CLEAR_M
    for (let i = Math.floor((block.x - reachM) / INDEX_M); i <= Math.floor((block.x + reachM) / INDEX_M); i++) for (let j = Math.floor((block.z - reachM) / INDEX_M); j <= Math.floor((block.z + reachM) / INDEX_M); j++) {
      const list = near.get(`${i},${j}`)
      if (list) list.push(block)
      else near.set(`${i},${j}`, [block])
    }
  }
  return (x, z) => (near.get(`${Math.floor(x / INDEX_M)},${Math.floor(z / INDEX_M)}`) ?? []).some((b) => {
    const c = Math.cos(b.turnRad), s = Math.sin(b.turnRad), dx = x - b.x, dz = z - b.z
    return Math.abs(dx * c + dz * s) < b.eastWestM / 2 + CLEAR_M && Math.abs(dz * c - dx * s) < b.northSouthM / 2 + CLEAR_M
  })
}

const fraction = (x: number) => x - Math.floor(x)
