// 外城轨道画多高要用的一份小资料：站台多长、哪座桥底下真有路。由 tools/city-rise.ts 从车辆、线网和街道资料算出，全部是推定。

import { loosen } from './tight.ts'

/** 桥底下的路要多高：car 走汽车，walk 只走人和自行车 */
export type RoadUnder = 'car' | 'walk'
export interface TrackRise {
  readonly schema: 'itrain.city-track-rise/1'
  /** 照哪一版线网算的 */
  readonly network: string
  /** 每条线的站台从停车点往后、往前各多长。这一段轨道放平 */
  readonly platforms: Readonly<Record<string, readonly [behindM: number, aheadM: number]>>
  /** 轨道在路上面过的地方：tracks 的下标、离这段轨道起点多少米、什么路 */
  readonly roads: readonly (readonly [track: number, atM: number, road: RoadUnder])[]
  /** 露天轨道跨过的水面：tracks 的下标，从哪里到哪里。贴着地的一段画成小桥，水从下面过 */
  readonly waters: readonly (readonly [track: number, fromM: number, toM: number])[]
  /** 路堑上面有横路的地方：tracks 的下标、离这段轨道起点多少米 */
  readonly cuts?: readonly (readonly [track: number, atM: number])[]
  /** 隧道顶上有横路、离洞口又近的地方：tracks 的下标、离这段轨道起点多少米。路的整个宽度都照洞里那么深，坡放到洞外；路紧挨着洞口的，洞外几十米也算 */
  readonly topped?: readonly (readonly [track: number, atM: number])[]
  /** 路堑上面的平桥盖住轨道的哪一截：tracks 的下标，从多少米到多少米。只有路和人行道那么宽，两头仍露天 */
  readonly lids?: readonly (readonly [track: number, fromM: number, toM: number])[]
  /** 有轨电车的平交道口：tracks 的下标、离这段轨道起点多少米、车行道半宽、人行道宽（没有是 0） */
  readonly gates?: readonly (readonly [track: number, atM: number, halfM: number, walkM: number, skew: number])[]
  /** 贴地的轨道上面抬起来过去的路：由哪几条路连成；桥面中线的点，写法同 road-decks.ts，车道数是 0 */
  readonly overs?: readonly (readonly [ways: readonly number[], line: readonly number[]])[]
  /** 查到最大坡度的线，‰。没列的照推定的 30‰ */
  readonly grades?: Readonly<Record<string, number>>
  /** 过江大桥上的股道：tracks 的下标，离起点多少米、轨面多高。落在里面的点就是这么高，两头照坡度接。由 river-bridges.json 算出 */
  readonly spans?: readonly (readonly [track: number, line: readonly (readonly [atM: number, heightM: number])[]])[]
  /** 正线和正线上下错开的几处，格式同 spans。这里头两个方向各照各的，不并成一样高。由 track-levels.json 算出 */
  readonly levels?: TrackRise['spans']
  /** 挨着正线走的场线，近处的栏板、围栏在那里开口：一股股折线，每三个数一点，x、z、轨面高，分米 */
  readonly yards?: readonly (readonly number[])[]
  /** 地图写高架、另一份公开资料写地面线的短桥：先不抬，轨面照原来那么高 */
  readonly held?: readonly (readonly [track: number, heightM: number])[]
}
/** 上海的一份，独立的数据文件。别的城跟着城的入口来 */
export async function loadTrackRise(): Promise<TrackRise> {
  return loosen(await (await fetch(new URL('../../data/shanghai/track-rise.json', import.meta.url).href)).json()) as TrackRise // 格式由 track-rise.test.ts 查
}
