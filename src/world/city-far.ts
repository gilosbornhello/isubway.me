import type { CityMask } from '../line/shanghai-mask.ts'
import { createCityMask } from '../line/shanghai-mask.ts'
import type { CityData as CityFacts } from '../line/city-facts.ts'
import { createBlocks, type Block, type Blocks, type BlocksOptions, type Parcel } from './city-blocks.ts'
import { createAreas, type Quarter } from './city-districts-areas.ts'
import type { Flat } from './city-geometry.ts'
import { createStreetPlan, type Street, type StreetData, type StreetPlan } from './city-street-plan.ts'
import type { Pause } from './green-bake.ts'

// 全城的示意街道和远处的粗楼、地块，要算大半秒，只由资料决定，也不碰画面，所以放到后台线程算，主线程接着搭别的。
// 没有后台线程、起不来或者太久没回话，就照旧当场算，结果一个数不差。

/** 示意街区照什么排：主线程自己也留一份，近处的细楼用它 */
export interface FarOrder extends StreetData {
  readonly stops: readonly Flat[]
  /** 哪一片是什么样的街区 */
  readonly quarters: readonly Quarter[]
  readonly guides: readonly (readonly Flat[])[]
  readonly cores: readonly Flat[]
  /** 现在是哪座城。后台线程里的模块是另一份，不知道，所以随单子发过去；上海是 null */
  readonly facts: CityFacts | null
}
export interface FarCity { readonly far: readonly Block[]; readonly parcels: readonly Parcel[] }
/** 后台线程先交街道，再交楼和地块 */
export type FarAnswer = { readonly streets: readonly Street[] } | FarCity

/** 街道占着的地方，示意街区当作道路让开 */
export const besideOf = (mask: CityMask, plan: StreetPlan): CityMask =>
  ({ ...mask, coverAt: (x, z, marginM = 0) => { const own = mask.coverAt(x, z, marginM); return own === 'open' && plan.reserves(x, z, marginM) ? 'road' : own } })
export const blocksOf = ({ stops, quarters, guides, cores }: Pick<FarOrder, 'stops' | 'quarters' | 'guides' | 'cores'>, mask: BlocksOptions['mask']): Blocks =>
  createBlocks({ mask, stops, guides, cores, areas: createAreas(quarters) })

/** 一行一行算 */
export function* farRows(blocks: Blocks): Generator<void, FarCity> {
  const far: Block[] = [], parcels: Parcel[] = []
  for (let row = 0; row < blocks.rowCount; row++) {
    far.push(...blocks.farRow(row))
    parcels.push(...blocks.parcelRow(row))
    yield
  }
  return { far, parcels }
}
/** 后台线程做的全部：两份答案依次交给 say。先要换到单子上的那座城 */
export function answerFar(order: FarOrder, say: (answer: FarAnswer) => void): void {
  const work = createStreetPlan(order)
  for (;;) {
    const step = work.next()
    if (!step.done) continue
    say({ streets: step.value.streets })
    const rows = farRows(blocksOf(order, besideOf(createCityMask(order.city, order.corridor, order.network), step.value)))
    for (;;) { const row = rows.next(); if (row.done) { say(row.value); return } }
  }
}

export interface FarOven {
  /** 取算好的街道，没好就等。后台指望不上时是 null，自己算 */
  streets(): Generator<Pause, readonly Street[] | null>
  /** 取远处的楼和地块。后台指望不上就用 blocks 当场算 */
  rows(blocks: Blocks): Generator<Pause | void, FarCity>
  /** 不要了 */
  dispose(): void
}
/** 后台线程这么久没做完就不等了 */
export const MOST_FAR_MS = 3000

/** 一座城一个炉子、一个线程，结果只有自己拿得到；换城就停掉，晚到的结果没人收 */
export function startFarBake(order: FarOrder): FarOven {
  let streets: readonly Street[] | null = null, city: FarCity | null = null, worker: Worker | null = null
  const startMs = performance.now(), stop = (): void => { worker?.terminate(); worker = null }
  if (typeof Worker !== 'undefined') try {
    const own = new Worker(new URL('./city-far-worker.ts', import.meta.url), { type: 'module' })
    worker = own
    own.onmessage = ({ data }: MessageEvent<FarAnswer>) => {
      if (worker !== own) return
      if ('streets' in data) streets = data.streets
      else { city = data; stop() }
    }
    own.onmessageerror = stop
    own.onerror = (event) => { event.preventDefault(); stop() }
    own.postMessage(order)
  } catch {
    stop()
  }
  const isWorthWaiting = () => worker !== null && performance.now() - startMs < MOST_FAR_MS
  return {
    *streets() {
      while (!streets && isWorthWaiting()) yield 'wait'
      if (!streets) stop()
      return streets
    },
    *rows(blocks) {
      while (!city && isWorthWaiting()) yield 'wait'
      stop()
      const ready = city ?? (yield* farRows(blocks))
      city = streets = null
      return ready
    },
    dispose: stop,
  }
}
