// 外城轨道画多高要用的一份小资料：站台多长、哪座桥底下真有路。由 tools/city-rise.ts 从车辆、线网和街道资料算出，全部是推定。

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
  /** 地图写高架、另一份公开资料写地面线的短桥：先不抬，轨面照原来那么高 */
  readonly held?: readonly (readonly [track: number, heightM: number])[]
}
/** 上海的一份，独立的数据文件。别的城跟着城的入口来 */
export async function loadTrackRise(): Promise<TrackRise> {
  return (await fetch(new URL('../../data/shanghai/track-rise.json', import.meta.url).href)).json() as Promise<TrackRise> // 格式由 track-rise.test.ts 查
}
