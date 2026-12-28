// 提前下载。清单由 vite.config.ts 在构建时写进 index.html 的 <meta name="warm-…">，开发模式没有，就什么也不做。
// 只把文件放进浏览器缓存，不解析也不运行；真正用时照常读。读不到不作声，由真正读的那一次说明。

import { NotReached, NotThere, quietMs, receive } from '../line/again.ts'
import { cityId } from '../line/city-facts.ts'

export type WarmGroup = 'metro' | 'atlas' | 'drive'
/** navigator.connection 只有 Chromium 有，没有就当网络正常 */
interface Connection { readonly saveData?: boolean; readonly effectiveType?: string }

/** 开了省流量，或者网络只有 2g，就不替玩家提前下载 */
export function mayWarm({ connection }: { readonly connection?: Connection } = navigator as Navigator & { readonly connection?: Connection }): boolean {
  return connection?.saveData !== true && !/2g$/.test(connection?.effectiveType ?? '')
}

const wordsOf = (name: string): string[] => document.querySelector<HTMLMetaElement>(`meta[name="warm-${name}"]`)?.content.split(' ').filter(Boolean) ?? []
/** 首页自己就下了这么久，网一定慢，不替玩家提前下载。300 kbps 上约 4 秒 */
const SLOW_HOME_MS = 3000
/** 比这久就排着队要。线路一直是满的，排队不会更慢，只是断了少白下 */
const QUEUE_HOME_MS = 2000
const homeMs = (): number => (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.domContentLoadedEventEnd ?? 0 // 这一类里只有这一种
export const isSlowHome = (): boolean => homeMs() > SLOW_HOME_MS
/** 清单是照上海列的。开别的城时脚本和样式一样，资料用那座城自己的，由它的入口去读 */
const isWanted = (url: string): boolean => cityId() === 'shanghai' || !url.endsWith('.json')
export const filesOf = (group: WarmGroup): string[] => wordsOf(group).filter(isWanted)
/** 上海某一趟短程起点一带的街道格子，头一个词是目录。首页不替玩家取，点了那条线才要。别的城编号会重，不在清单里 */
function tilesOf(ride: string): string[] {
  const [folder = '', ...names] = cityId() === 'shanghai' ? wordsOf(`ride-${ride}`) : []
  return names.map((name) => `${folder}${name}.bin`)
}

const IS_DATA = /\.json$/
const IS_WORKER = /-worker-[^/]*\.js$/
interface Asked { readonly done: Promise<void>; bytes: number; isDone: boolean }
/** 每个文件只要一次。没要到的不记着，点了再要 */
const asked = new Map<string, Asked>()

/** 每个文件内容的 SHA-256 开头几位，和清单同一个次序 */
let sums: ReadonlyMap<string, string> | null = null
const sumOf = (url: string): string => (sums ??= new Map((['metro', 'drive'] as const).flatMap((group) => { const own = wordsOf(`${group}-sums`); return wordsOf(group).map((url, i) => [url, own[i] ?? ''] as const) }))).get(url) ?? ''
function read(url: string, priority: RequestPriority): Asked {
  const before = asked.get(url)
  if (before) return before
  const own: Asked = { bytes: 0, isDone: false, done: receive(url, { priority, sum: sumOf(url), count: (bytes) => { own.bytes += bytes; next() } }).then(() => { own.isDone = true }, (error: unknown) => { asked.delete(url); throw error }) }
  own.done.catch(() => undefined) // 提前要的读不到不作声，由等它的那一处说明
  asked.set(url, own)
  return own
}

/**
 * 网慢或者断过以后排着队要：大的先要，在路上的快收完了才要下一个。
 * 一起要的话，断一次每个都只下到一半，全部从头来；压缩过的文件浏览器不会接着下。留一截尾巴叠着，线路不会空等一个来回。
 */
const TAIL = 300_000 // 解开以后的字节，压缩后约 80 KB。再短，最后一批小文件就要一个个等来回
interface Waiting { readonly size: number; readonly go: () => void }
const queue: Waiting[] = [], coming = new Set<() => number>()
function next(): void {
  while ([...coming].reduce((sum, left) => sum + left(), 0) < TAIL) {
    const first = queue.shift()
    if (!first) return
    first.go()
  }
}
const inTurn = (url: string, size: number, priority: RequestPriority = 'high'): Promise<void> => new Promise((resolve, reject) => {
  const go = (): void => {
    const own = read(url, priority), left = (): number => (own.isDone ? 0 : Math.max(0, size - own.bytes))
    coming.add(left)
    own.done.finally(() => { coming.delete(left); next() }).then(resolve, reject)
  }
  queue.push({ size, go })
  queue.sort((a, b) => b.size - a.size)
  // 这一批都排好了再开始，大的才排得到前面
  queueMicrotask(next)
})

/** 每个文件解开以后多大 */
const sizesOf = (group: WarmGroup): ReadonlyMap<string, number> => { const sizes = wordsOf(`${group}-bytes`); return new Map(wordsOf(group).map((url, i) => [url, Number(sizes[i] ?? 0)])) }

export interface Fetching {
  /** 收到了多少，0 至 1 */
  share(): number
  /** 压缩以后一共约多少 KB，构建时算好的。开发模式是 0 */
  readonly totalKb: number
  /** 多久没收到东西了 */
  quietMs(): number
  /** 全到了。有一个补了一次还没要到就失败 */
  done: Promise<void>
  /** 有资料没连上，留给真正读它的那一处去试了 */
  hasMissed: boolean
}
/** 已经点了：要用的一起要来，不等上一个跑起来才知道下一个。首页备过的不再要。给了短程，起点一带的街道紧接着要，不等它。断了马上补一次，还不行就失败，由等着的那一页隔一会儿再来一遍，只要没到的 */
export function warmNow(group: WarmGroup, ride?: string, isAgain = false): Fetching {
  const bytesOf = sizesOf(group), files = filesOf(group), all = files.reduce((sum, url) => sum + (bytesOf.get(url) ?? 0), 0)
  const isSlow = homeMs() > QUEUE_HOME_MS, mend = (url: string): Promise<void> => inTurn(url, bytesOf.get(url) ?? 0)
  const twice = (url: string): Promise<void> => (isAgain ? mend(url) : (isSlow ? mend(url) : read(url, 'high').done).catch((error: unknown) => { if (error instanceof NotThere) throw error; return mend(url) }))
  // 后台线程的脚本缺了，主线程自己算，不等它；根本连不上的资料，由真正读它的那一处说明缺哪份。isAgain 是断过以后再来的：只要一次，少一份资料也不行
  const fetched = (url: string): Promise<void> => (IS_WORKER.test(url) ? read(url, 'high').done.catch(() => undefined) : IS_DATA.test(url) ? twice(url).catch((error: unknown) => { if (isAgain || !(error instanceof NotReached)) throw error; own.hasMissed = true }) : twice(url))
  const own: Fetching = { done: Promise.resolve(), hasMissed: false, quietMs, totalKb: Number(wordsOf(`${group}-kb`)[0] ?? 0), share: () => (all === 0 ? 0 : files.reduce((sum, url) => { const each = asked.get(url), size = bytesOf.get(url) ?? 0; return sum + (each?.isDone ? size : Math.min(size, each?.bytes ?? 0)) }, 0) / all) }
  const done = Promise.all(files.map(fetched)).then(() => undefined)
  done.catch(() => undefined)
  // 搭城市要一两秒，街道格子等脚本到齐了再要也赶得上；一起要会占去脚本一成多的带宽，反而都晚
  if (ride !== undefined && mayWarm()) done.then(() => { for (const url of tilesOf(ride)) read(url, 'high') }, () => undefined)
  return Object.assign(own, { done })
}
/** 还没点，先备着。排在别的请求后面 */
export function warmLater(group: WarmGroup): void {
  if (!mayWarm()) return
  const bytesOf = sizesOf(group), isSlow = homeMs() > QUEUE_HOME_MS
  for (const url of filesOf(group)) {
    if (isSlow) inTurn(url, bytesOf.get(url) ?? 0, 'low').catch(() => undefined) // 备着的没读到不作声，点了再要
    else read(url, 'low')
  }
}
