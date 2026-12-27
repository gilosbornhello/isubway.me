import type { CityTrees } from '../line/city-trees.ts'
import { impostorPixels } from './green-impostor.ts'
import { grainPixels, leafPixels } from './green-leaves.ts'
import { buildPieces, type Pieces } from './green-shapes.ts'
import { plantCity, type Season } from './green-species.ts'

// 树的贴图要算几百毫秒，每次算出来都一样，也不碰画面，所以搭城市时放到后台线程去算，主线程接着搭别的。
// 没有后台线程、起不来或者太久没回话，就照旧当场算，像素一个不差。

type Pixels = Uint8Array<ArrayBuffer>
export interface GreenBaked { readonly pieces: Pieces; readonly leaves: Pixels; readonly sheet: Pixels; readonly grain: Pixels }

/** 要算哪一套。sunRad 是太阳多高，远树的小图照它画影子。trees 是本城的树种表，上海没有，给 null；后台线程里的模块是另一份，不知道现在是哪座城，季节也一样，所以都要随单子发过去 */
export interface GreenOrder { readonly sunRad: number; readonly trees: CityTrees | null; readonly season: Season }

/** 一步一步算 */
export function* bakeGreen({ sunRad, trees: own, season }: GreenOrder): Generator<void, GreenBaked> {
  plantCity(own, season)
  const leaves = yield* leafPixels(), { trees, ...pieces } = yield* buildPieces(), sheet = yield* impostorPixels(trees, leaves, sunRad), grain = yield* grainPixels()
  return { pieces, leaves, sheet, grain }
}

/** 停一步的意思，平时什么都不说。'wait' 是在等后台线程：这一口气里再问也没用，要先让出主线程它的话才进得来 */
export type Pause = 'wait'
export interface GreenOven {
  /** 取算好的，没好就一步步等 */
  take(): Generator<Pause | void, GreenBaked>
  /** 不要了 */
  stop(): void
}
/** 后台线程这么久没回话就不等了 */
export const MOST_WAIT_MS = 2500

/** 一座城一个炉子、一个线程，结果只有自己拿得到；换城就停掉，晚到的结果没人收 */
export function startGreenBake(order: GreenOrder): GreenOven {
  let baked: GreenBaked | null = null, worker: Worker | null = null
  const startMs = performance.now(), stop = (): void => { worker?.terminate(); worker = null }
  if (typeof Worker !== 'undefined') try {
    worker = new Worker(new URL('./green-worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<GreenBaked>) => { baked = data; stop() }
    worker.onmessageerror = stop
    worker.onerror = (event) => { event.preventDefault(); stop() }
    worker.postMessage(order)
  } catch {
    stop()
  }
  return {
    *take() {
      while (!baked && worker && performance.now() - startMs < MOST_WAIT_MS) yield 'wait'
      stop()
      return baked ?? (yield* bakeGreen(order))
    },
    stop,
  }
}
