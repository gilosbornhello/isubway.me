// 街道数据按格子边开边读。读文件和解压都不占画面的时间，解码切成小段，一帧里最多用 4 毫秒。
import { NotReached, tellMissing } from './again.ts'
import { COVER_M, decodeTile, STEP_M, TILE_M, tileKey } from './street-tiles-codec.ts'
import type { CityOrigin } from './shanghai-geo.ts'
import type { StreetTile, StreetTiles } from './street-tiles.ts'
import { loosen } from './tight.ts'

/**
 * 一格一行：列、行、压缩后字节数、文件 SHA-256 的前 16 位、覆盖标记（十六进制，每个数字管东西相邻四个小格，由北往南、由西往东）。
 * 第六项是荒地标记，写法同覆盖标记，和它一样时写 '='，一个小格也没有就不写
 */
export type TileRow = readonly [i: number, j: number, bytes: number, hash: string, cover: string, bare?: string]
/** 街道里用到的一家资料。来源页照这里列，不另抄一份 */
export interface StreetCredit {
  /** 用在哪里 */
  readonly what: string
  readonly name: string; readonly author: string; readonly url: string
  /** 从哪里转来 */
  readonly via?: string
  readonly license: string; readonly licenseUrl: string
  /** 本项目改了什么 */
  readonly changes: string
}
export interface StreetIndex {
  readonly schema: 'itrain.streets/1'
  readonly city: string; readonly version: string
  readonly credits: readonly StreetCredit[]
  /** credits 连成的一句 */
  readonly attribution: string; readonly license: string; readonly licenseUrl: string; readonly dataUrl: string
  readonly origin: CityOrigin
  readonly tileM: number; readonly stepM: number; readonly coverM: number
  readonly tiles: readonly TileRow[]
}
/** 出发前先读起点四周这么远的街道。构建时照它写好每趟短程要哪几格 */
export const START_REACH_M = 1400
export interface StreetSource {
  index(): Promise<unknown>
  /** hash 是目录里登记的那一串，拼进网址，内容变了网址就变 */
  tile(key: string, hash: string): Promise<ArrayBuffer>
}
export interface StreetOptions {
  /** 一帧里解码最多用多久 */
  readonly budgetMs?: number
  /** 内存里最多留几格，多出来的从最远的丢起 */
  readonly keep?: number
  /** 等到下一帧 */
  readonly nextFrame?: () => Promise<void>
  readonly now?: () => number
}

const BUDGET_MS = 4, KEEP = 60, READS_AT_ONCE = 4, RETRY_AFTER_MS = 10_000, HASH_DIGITS = 16, COVER_SIDE = TILE_M / COVER_M

/** 页面藏起来时没有帧，用定时器兜底 */
const frame = (): Promise<void> => new Promise((done) => {
  if (typeof requestAnimationFrame === 'undefined') { setTimeout(done, 0); return }
  let isDone = false
  const once = () => { if (!isDone) { isDone = true; done() } }
  requestAnimationFrame(once)
  setTimeout(once, 200)
})
/** 没连上、收到一半断了，和文件不对分开：前一种过一会儿再要多半就有 */
const notReached = (cause: unknown): never => { throw new NotReached(String(cause)) }
const readFile = async (url: string): Promise<Response> => {
  const answer = await fetch(url).catch(notReached)
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`)
  return answer
}
/** 正式版里格子的文件名。vite.config.ts 照它输出 */
export const tileFile = (key: string, hash: string): string => `tiles/${key}-${hash.slice(0, 8)}.bin`
/**
 * 一座城的来源。只要目录的地址，格子都在它旁边的 tiles/ 里，名字由目录算出，所以脚本里不用带一千多个网址。
 * 目录的地址要写成 new URL('字面量', import.meta.url)，Vite 才会把它和格子一起输出。
 */
export const streetSourceAt = (indexUrl: string): StreetSource => ({
  index: async () => loosen(await (await readFile(indexUrl)).json()),
  tile: async (key, hash) => (await readFile(new URL(import.meta.env.PROD ? tileFile(key, hash) : `tiles/${key}.bin`, indexUrl).href)).arrayBuffer().catch(notReached),
})
export const SHANGHAI_STREETS = streetSourceAt(new URL('../../data/shanghai/streets/index.json', import.meta.url).href)

export async function unpackTile(file: ArrayBuffer): Promise<Uint8Array> {
  const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
export async function fileHash(file: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', file))
  return [...digest.subarray(0, HASH_DIGITS / 2)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function checkIndex(raw: unknown): StreetIndex {
  const index = raw as Partial<StreetIndex> | null
  if (index?.schema !== 'itrain.streets/1' || index.tileM !== TILE_M || index.stepM !== STEP_M || index.coverM !== COVER_M || !Array.isArray(index.tiles)) throw new Error('街道目录与程序不是同一版本，请刷新')
  return index as StreetIndex
}

/** 读目录，压缩后约 20 KB。读完就能问 covers，格子等 want 才读 */
export async function loadStreetTiles(source: StreetSource = SHANGHAI_STREETS, options: StreetOptions = {}): Promise<StreetTiles> {
  return createStreetTiles(checkIndex(await source.index()), source, options)
}

/** 没有画面要让时，一口气解码这么久 */
const HURRY_MS = 14
/** 让别的事先走一步，不等下一帧 */
const soon = (): Promise<void> => new Promise((go) => {
  const { port1, port2 } = new MessageChannel()
  port1.onmessage = () => { port1.close(); go() }
  port2.postMessage(null)
})

/** 荒地标记和覆盖标记一样 */
export const SAME = '='
function isMarked([i, j]: TileRow, marks: string, x: number, z: number): boolean {
  const n = Math.floor((z - j * TILE_M) / COVER_M) * COVER_SIDE + Math.floor((x - i * TILE_M) / COVER_M)
  return (parseInt(marks[n >> 2] ?? '0', 16) >> (n & 3) & 1) === 1
}

interface Slot { readonly row: TileRow; tile: StreetTile | null; reading: Promise<void> | null; failedAt: number; /** 接连几回没读到 */ misses: number }

export function createStreetTiles(index: StreetIndex, source: Pick<StreetSource, 'tile'>, options: StreetOptions = {}): StreetTiles {
  const { budgetMs = BUDGET_MS, keep = KEEP, nextFrame = frame, now = () => performance.now() } = options
  const slots = new Map<string, Slot>(index.tiles.map((row) => [tileKey(row[0], row[1]), { row, tile: null, reading: null, failedAt: -Infinity, misses: 0 }]))
  const loaded = new Set<Slot>(), waiting: (() => void)[] = []
  let isHurried = false, reads = 0, isDisposed = false, isTold = false, centre = { x: 0, z: 0 }, reachNow = 0

  const awayM = ([i, j]: TileRow, x: number, z: number): number => Math.hypot(Math.max(i * TILE_M - x, 0, x - (i + 1) * TILE_M), Math.max(j * TILE_M - z, 0, z - (j + 1) * TILE_M))
  function* around(x: number, z: number, reachM: number): Generator<Slot> {
    for (let i = Math.floor((x - reachM) / TILE_M); i <= Math.floor((x + reachM) / TILE_M); i++) for (let j = Math.floor((z - reachM) / TILE_M); j <= Math.floor((z + reachM) / TILE_M); j++) {
      const slot = slots.get(tileKey(i, j))
      if (slot && awayM(slot.row, x, z) <= reachM) yield slot
    }
  }

  const slotAt = (x: number, z: number): Slot | undefined => slots.get(tileKey(Math.floor(x / TILE_M), Math.floor(z / TILE_M)))
  const turn = (): Promise<void> => (isHurried ? soon() : nextFrame())
  // 所有格子共用一份时间，不是每格各 4 毫秒
  let decoding = Promise.resolve(), sliceFrom = -Infinity
  function decode(bytes: Uint8Array, [i, j]: TileRow): Promise<StreetTile> {
    const run = async (): Promise<StreetTile> => {
      const steps = decodeTile(bytes, i, j)
      await turn()
      sliceFrom = now()
      for (;;) {
        const step = steps.next()
        if (step.done) return step.value
        // 留一点余地：下一小段不会正好在限额前开始、越过限额
        if (now() - sliceFrom > (isHurried ? HURRY_MS : budgetMs * 0.6)) {
          await turn()
          if (isDisposed) throw new Error('已经关闭')
          sliceFrom = now()
        }
      }
    }
    const own = decoding.then(run)
    decoding = own.then(() => undefined, () => undefined)
    return own
  }

  async function read(slot: Slot): Promise<void> {
    if (reads >= READS_AT_ONCE) await new Promise<void>((go) => waiting.push(go))
    if (isDisposed) return
    reads++
    try {
      const key = tileKey(slot.row[0], slot.row[1])
      const file = await source.tile(key, slot.row[3]).catch(() => source.tile(key, slot.row[3]))
      if (await fileHash(file) !== slot.row[3]) throw new Error('内容与哈希不符')
      const tile = await decode(await unpackTile(file), slot.row)
      if (isDisposed) return
      slot.tile = tile
      slot.misses = 0
      loaded.add(slot)
      trim()
    } catch (error) {
      // 读不到就当这里没有数据，covers 改答否，画面退回示意；过一会儿再要会重读
      slot.failedAt = now()
      slot.misses++
      // 头一回没连上不算，过一会儿重读；重读还不行，或者文件、地址不对，就说一声。一座城只说一次
      if (isDisposed || isTold || (error instanceof NotReached && slot.misses < 2)) return
      isTold = true
      tellMissing(`街道的一格 ${tileKey(slot.row[0], slot.row[1])} `, error)
    } finally {
      reads--
      waiting.shift()?.()
    }
  }
  function trim(): void {
    if (loaded.size <= keep) return
    const far = [...loaded].filter(({ row }) => awayM(row, centre.x, centre.z) > reachNow).sort((a, b) => awayM(b.row, centre.x, centre.z) - awayM(a.row, centre.x, centre.z))
    for (const slot of far.slice(0, loaded.size - keep)) { slot.tile = null; loaded.delete(slot) }
  }

  return {
    hurry(next) { isHurried = next },
    near(x, z, reachM) {
      const out: StreetTile[] = []
      for (const { tile } of around(x, z, reachM)) if (tile) out.push(tile)
      return out
    },
    async want(x, z, reachM) {
      if (isDisposed) return
      centre = { x, z }; reachNow = reachM
      const need = [...around(x, z, reachM)].filter((slot) => !slot.tile && (slot.reading || now() - slot.failedAt > RETRY_AFTER_MS)).sort((a, b) => awayM(a.row, x, z) - awayM(b.row, x, z))
      await Promise.all(need.map((slot) => (slot.reading ??= read(slot).finally(() => { slot.reading = null }))))
    },
    covers(x, z) {
      const slot = slotAt(x, z)
      return slot !== undefined && (slot.tile !== null || slot.failedAt === -Infinity) && isMarked(slot.row, slot.row[4], x, z)
    },
    isBare(x, z) {
      const row = slotAt(x, z)?.row, marks = row?.[5]
      return row !== undefined && marks !== undefined && isMarked(row, marks === SAME ? row[4] : marks, x, z)
    },
    dispose() {
      isDisposed = true
      slots.clear(); loaded.clear()
      for (const go of waiting.splice(0)) go()
    },
  }
}
