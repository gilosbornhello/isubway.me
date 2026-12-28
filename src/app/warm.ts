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
/** 首页自己就下了这么久，网一定慢。300 kbps 上约 4 秒 */
const SLOW_HOME_MS = 3000
export const isSlowHome = (): boolean => ((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.domContentLoadedEventEnd ?? 0) > SLOW_HOME_MS // 这一类里只有这一种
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

/** 断过以后剩下的几个几个地要：一起要的话，下次再断，每个都只下到一半，又白下一遍 */
const REPAIRS_MOST = 4
let repairs = 0
const queue: (() => void)[] = []
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  while (repairs >= REPAIRS_MOST) await new Promise<void>((resolve) => { queue.push(resolve) })
  repairs++
  try { return await run() } finally { repairs--; queue.shift()?.() }
}

/** 每个文件内容的 SHA-256 开头几位，和清单同一个次序 */
let sums: ReadonlyMap<string, string> | null = null
const sumOf = (url: string): string => (sums ??= new Map((['metro', 'drive'] as const).flatMap((group) => { const own = wordsOf(`${group}-sums`); return wordsOf(group).map((url, i) => [url, own[i] ?? ''] as const) }))).get(url) ?? ''
function read(url: string, priority: RequestPriority): Asked {
  const before = asked.get(url)
  if (before) return before
  const own: Asked = { bytes: 0, isDone: false, done: receive(url, { priority, sum: sumOf(url), count: (bytes) => { own.bytes += bytes } }).then(() => { own.isDone = true }, (error: unknown) => { asked.delete(url); throw error }) }
  own.done.catch(() => undefined) // 提前要的读不到不作声，由等它的那一处说明
  asked.set(url, own)
  return own
}

/** 断了以后补的 */
const mend = (url: string): Promise<void> => inTurn(() => read(url, 'high').done)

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
  const bytesOf = new Map(wordsOf(group).map((url, i) => [url, Number(wordsOf(`${group}-bytes`)[i] ?? 0)])), files = filesOf(group), all = files.reduce((sum, url) => sum + (bytesOf.get(url) ?? 0), 0)
  const twice = (url: string): Promise<void> => (isAgain ? mend(url) : read(url, 'high').done.catch((error: unknown) => { if (error instanceof NotThere) throw error; return mend(url) }))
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
  if (mayWarm()) for (const url of filesOf(group)) read(url, 'low')
}
