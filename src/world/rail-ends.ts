import { BufferAttribute, BufferGeometry } from 'three'
import type { ShanghaiNetwork } from '../line/shanghai-schema.ts'
import type { Flat, Point, Rgb } from './city-geometry.ts'
import type { TrackHeights } from './city-heights.ts'
import { bridgeRuns, levelled, openTracks } from './city-viaducts.ts'

// 高架轨道到头的地方：梁端封墙、车挡、护栏，最后一个桥墩。
// 尽头在哪照线路资料；终点站后面多半还有折返线和回库线，资料里没有，不接、不编。车挡和护栏的样子是示意。

/** 轨道的一个尽头。heading 朝外，和线路的朝向同一种算法 */
export interface RailEnd extends Point { readonly heading: number; readonly line: string }

/** 离别的桥这么近就是接着的，不是尽头 */
const JOINED_M = 3
/** 高到这里才算。再低的是坡道上断开的一小段，不是终点 */
const LEAST_M = 6
const headingOf = (from: Flat, to: Flat): number => Math.atan2(to.x - from.x, from.z - to.z)

export function railEnds(network: Pick<ShanghaiNetwork, 'routes' | 'tracks'> & { readonly hash?: string | undefined }, heights: TrackHeights): RailEnd[] {
  return network.routes.reduce<{ readonly lines: Set<string>; readonly ends: RailEnd[] }>(({ lines, ends }, { line }) => {
    if (lines.has(line)) return { lines, ends }
    lines.add(line)
    // 同一条线的几条交路合在一起看，共用的轨道只算一次
    const own = bridgeRuns(levelled(openTracks({ ...network, stationTracks: [], routes: network.routes.filter((route) => route.line === line) }, heights)))
    own.forEach((run, i) => {
      for (const [at, before] of [[run[0], run[1]], [run.at(-1), run.at(-2)]] as const) {
        if (!at || !before || at.y < LEAST_M) continue
        const isJoined = own.some((other, j) => j !== i && other.some((p) => Math.hypot(p.x - at.x, p.z - at.z) + Math.abs(p.y - at.y) < JOINED_M))
        if (!isJoined) ends.push({ ...at, heading: headingOf(before, at), line })
      }
    })
    return { lines, ends }
  }, { lines: new Set(), ends: [] }).ends
}

const COLOUR = { wall: [0.78, 0.8, 0.79], cap: [0.88, 0.9, 0.88], pier: [0.72, 0.75, 0.74], steel: [0.34, 0.39, 0.41], red: [0.72, 0.2, 0.16], white: [0.93, 0.93, 0.9] } as const satisfies Record<string, Rgb>
/** 全市那一份桥面在轨面以下这么多 */
const DECK_M = -0.72
type Pair = readonly [number, number]
/** 一只方块：离尽头往里多远、横向、轨面以上多高。lean 是顶面往外挪多少，斜撑用 */
interface Part { readonly along: Pair; readonly across: Pair; readonly high: Pair; readonly colour: Rgb; readonly lean?: number }

function partsOf(footM: number): Part[] {
  const out: Part[] = [
    { along: [-0.34, 0], across: [-2.95, 2.95], high: [-2.2, 0.3], colour: COLOUR.wall }, { along: [-0.4, 0.06], across: [-3, 3], high: [0.3, 0.42], colour: COLOUR.cap },
    // 尽头的桥墩和墩帽
    { along: [0.5, 2.3], across: [-1.2, 1.2], high: [footM, -2.6], colour: COLOUR.pier }, { along: [0.3, 2.5], across: [-2.3, 2.3], high: [-2.6, -2.07], colour: COLOUR.wall },
  ]
  // 封墙上的护栏
  for (let k = 0; k <= 4; k++) out.push({ along: [-0.2, -0.14], across: [-2.8 + k * 1.385, -2.74 + k * 1.385], high: [0.42, 1.3], colour: COLOUR.steel })
  for (const h of [0.84, 1.26]) out.push({ along: [-0.2, -0.14], across: [-2.8, 2.8], high: [h, h + 0.05], colour: COLOUR.steel })
  // 车挡：两根立柱、两根斜撑、一道红白横梁
  for (const side of [-0.75, 0.75]) out.push({ along: [2.6, 2.8], across: [side - 0.09, side + 0.09], high: [DECK_M, 1], colour: COLOUR.steel }, { along: [1.1, 1.3], across: [side - 0.07, side + 0.07], high: [DECK_M, 0.8], colour: COLOUR.steel, lean: 1.4 })
  for (let k = 0; k < 6; k++) out.push({ along: [2.8, 3.02], across: [-1.26 + k * 0.42, -0.84 + k * 0.42], high: [0.55, 1], colour: k % 2 ? COLOUR.white : COLOUR.red })
  return out
}

/** 把这些尽头合成一份网格，坐标是城市坐标 */
export function endsGeometry(ends: readonly RailEnd[]): BufferGeometry {
  const position: number[] = [], normal: number[] = [], color: number[] = [], index: number[] = []
  for (const { x, y, z, heading } of ends) {
    const sin = Math.sin(heading), cos = Math.cos(heading)
    const spot = (along: number, across: number, high: number) => [x - sin * along + cos * across, y + high, z + cos * along + sin * across] as const
    for (const { along: [a, b], across: [l, r], high: [low, top], colour, lean = 0 } of partsOf(-y)) {
      const at = (i: number, j: number, k: number) => spot((i ? b : a) + (k ? lean : 0), j ? r : l, k ? top : low)
      const faces = [
        [[0, 0, 1], [0, 1, 1], [1, 1, 1], [1, 0, 1], [0, 1, 0]], [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1], [sin, 0, -cos]], [[1, 1, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [-sin, 0, cos]],
        [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1], [cos, 0, sin]], [[1, 0, 0], [0, 0, 0], [0, 0, 1], [1, 0, 1], [-cos, 0, -sin]],
      ] as const
      for (const [p, q, s, t, n] of faces) {
        const first = position.length / 3
        for (const [i, j, k] of [p, q, s, t]) { position.push(...at(i, j, k)); normal.push(...n); color.push(...colour) }
        index.push(first, first + 1, first + 2, first, first + 2, first + 3)
      }
    }
  }
  const geometry = new BufferGeometry()
  for (const [name, list] of [['position', position], ['normal', normal], ['color', color]] as const) geometry.setAttribute(name, new BufferAttribute(new Float32Array(list), 3))
  return geometry.setIndex(index)
}
