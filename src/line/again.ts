// 网络断一下、丢几个包很平常。没要到的隔一会儿再要，有次数上限；间隔带随机，断过的人不会挤在同一刻回来。

import { sha256 } from './hash.ts'
import { loosen } from './tight.ts'

/** 服务器明说没有这个文件，再要也没有 */
export class NotThere extends Error {}
/** 太久没来一个字节，自己掐断的 */
export class Stalled extends Error {}
/** 根本没连上，一个字节也没来 */
export class NotReached extends Error {}

/** 读不到就画示意的那几份：玩家照样开，界面上不说，但控制台留一条错，浏览器用例见到就不过 */
export const tellMissing = (what: string, error: unknown, instead = '先画示意的'): void => { console.error(`${what}没有读到，${instead}`, error) }

export interface Patience {
  /** 一共最多要几次 */
  readonly most: number
  /** 接连这么多次、一个字节都没收到就停。收到过东西就重新数：网慢但一直在来，不该放弃 */
  readonly quiet: number
  readonly firstMs: number
  readonly longestMs: number
}
export const PATIENCE: Patience = { most: 8, quiet: 5, firstMs: 500, longestMs: 6000 }

/** 第几次白要以后等多久。random 是 0 至 1 */
export const waitMs = (quiet: number, random: number, { firstMs, longestMs }: Patience = PATIENCE): number => Math.min(longestMs, firstMs * 2 ** quiet) * (0.5 + random / 2)

/** 用浏览器自己的计时，页面在后台时也不会被拖到一分钟一次 */
const pause = (ms: number): Promise<void> => new Promise((resolve) => { AbortSignal.timeout(Math.round(ms)).addEventListener('abort', () => resolve(), { once: true }); resting.add(resolve) })
const resting = new Set<() => void>()
/** 玩家点了再试：正在歇的都不歇了，马上去要 */
export function hurry(): void {
  for (const go of resting) go()
  resting.clear()
}

/** heard 是到现在一共收到多少字节；onRest 在每次歇一会儿之前说一声，带上这次的错 */
export async function again<T>(once: () => Promise<T>, heard: () => number, { patience = PATIENCE, rest = pause, random = Math.random, onRest }: { readonly patience?: Patience; readonly onRest?: (error: unknown) => void; readonly rest?: (ms: number) => Promise<void>; readonly random?: () => number } = {}): Promise<T> {
  for (let tries = 1, quiet = 0; ; tries++) {
    const before = heard()
    try {
      return await once()
    } catch (error) {
      quiet = heard() > before ? 0 : quiet + 1
      if (error instanceof NotThere || tries >= patience.most || quiet >= patience.quiet) throw error
      if (error instanceof Stalled) continue // 已经干等过一阵了，马上再要
      onRest?.(error)
      await rest(waitMs(quiet, random(), patience))
    }
  }
}

/** 所有下载都这么久没来一个字节，就当断了，重新要。单看一个不行：网慢时排在后面的本来就要等。已经收了一截的多等一会儿，断了那一截就白收了 */
const STALL_MS = 15_000, HALFWAY_MS = 30_000
let heardMs = 0, heardBytes = 0
export const heardSoFar = (): number => heardBytes
/** 多久没收到东西了 */
export const quietMs = (): number => performance.now() - heardMs

/** 没收全、或者内容不对的文件。浏览器可能已经把它存下了，再要时要绕过缓存 */
const failed = new Set<string>()
/** 补来的资料先留着，用它的那一处直接拿，不再要第二遍 */
const mended = new Map<string, Response>()
const fullOf = (url: string): string => new URL(url, self.location.href).href

/** 从头到尾收完一个文件，只要一次。count 每收到一段报一次，按解开以后的字节算；sum 是内容 SHA-256 的开头几位，对不上不算收到 */
export async function receive(url: string, { priority = 'auto', count, sum = '' }: { readonly priority?: RequestPriority; readonly count?: (bytes: number) => void; readonly sum?: string } = {}): Promise<Response> {
  const stop = new AbortController(), parts: Uint8Array<ArrayBuffer>[] = []
  heardMs = performance.now()
  const watch = self.setInterval(() => { if (quietMs() > (parts.length > 0 ? HALFWAY_MS : STALL_MS)) stop.abort() }, 1000)
  try {
    const response = await fetch(url, { priority, signal: stop.signal, cache: failed.has(url) ? 'reload' : 'default' }).catch((cause: unknown) => { throw new NotReached(String(cause)) })
    if (response.status >= 400 && response.status < 500) throw new NotThere(`HTTP ${response.status}`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const reader = response.body?.getReader()
    while (reader) { // 读完才会整份进缓存
      const { done, value } = await reader.read()
      heardMs = performance.now()
      if (done) break
      heardBytes += value.length
      parts.push(value)
      count?.(value.length)
    }
    const body = new Blob(parts)
    if (sum && !(await sha256(await body.arrayBuffer())).startsWith(sum)) throw new Error('内容不对')
    const whole = new Response(body, { headers: { 'content-type': response.headers.get('content-type') ?? '' } })
    if (failed.delete(url) && url.endsWith('.json')) mended.set(fullOf(url), whole)
    return whole
  } catch (error) {
    failed.add(url)
    throw stop.signal.aborted ? new Stalled('停住了') : error
  } finally {
    self.clearInterval(watch)
  }
}
/** 断一下就马上补一次。再不行交给上面那一层隔一会儿再试 */
export const receiveTwice = (url: string): Promise<Response> => receive(url).catch((error: unknown) => { if (error instanceof NotThere) throw error; return receive(url) })
/** 没有别的一层管重试的，自己隔一会儿再要 */
export const receiveAgain = (url: string): Promise<Response> => again(() => receiveTwice(url), heardSoFar, { patience: { ...PATIENCE, quiet: 3 } })
async function take(url: string): Promise<Response | null> {
  const own = mended.get(fullOf(url))
  mended.delete(fullOf(url))
  return own ?? receive(url).catch(() => null)
}
/** 单独输出的资料从这里读，vite.config.ts 和 tools/slim-packs.ts 写进它们的入口。断一下多试一次；还不行就说清缺哪一份。读回来的不是这一份，也当场说，不拿来用。missing 是没读到时说的话 */
export async function takeData(url: string, missing: string, isRight: (schema: string, data: Record<string, unknown>) => boolean): Promise<unknown> {
  const answer = await take(url) ?? await take(url)
  if (!answer) throw new Error(missing)
  const data = await answer.json().then(loosen).catch(() => null) as Record<string, unknown> | null // 下一行核对
  if (!data || !isRight(String(data.schema), data)) throw new Error(missing.replace('没有读到', '内容不对'))
  return data
}
