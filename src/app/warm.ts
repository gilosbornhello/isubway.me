// 提前下载。清单由 vite.config.ts 在构建时写进 index.html 的 <meta name="warm-…">，开发模式没有，就什么也不做。
// 只把文件放进浏览器缓存，不解析也不运行；真正用时照常读。读不到不作声，由真正读的那一次说明。

import { cityId } from '../line/city-facts.ts'

export type WarmGroup = 'metro' | 'atlas'
/** navigator.connection 只有 Chromium 有，没有就当网络正常 */
interface Connection { readonly saveData?: boolean; readonly effectiveType?: string }

/** 开了省流量，或者网络只有 2g，就不替玩家提前下载 */
export function mayWarm({ connection }: { readonly connection?: Connection } = navigator as Navigator & { readonly connection?: Connection }): boolean {
  return connection?.saveData !== true && !/2g$/.test(connection?.effectiveType ?? '')
}

/** 清单是照上海列的。开别的城时脚本和样式一样，资料用那座城自己的，由它的入口去读 */
const isWanted = (url: string): boolean => cityId() === 'shanghai' || !url.endsWith('.json')
export const filesOf = (group: WarmGroup): string[] => document.querySelector<HTMLMetaElement>(`meta[name="warm-${group}"]`)?.content.split(' ').filter((url) => url !== '' && isWanted(url)) ?? []

/** 每个文件只提前要一次。没要到的不再试，留给真正读的那一次 */
const asked = new Set<string>()
async function read(url: string, priority: RequestPriority): Promise<void> {
  if (asked.has(url)) return
  asked.add(url)
  try {
    await (await fetch(url, { priority })).arrayBuffer() // 读完才会整份进缓存
  } catch {
    // 真正读的时候会说明
  }
}

/** 已经点了：脚本由 import() 自己并行下载，这里把资料也同时要来，不等脚本跑起来才要 */
export function warmNow(group: WarmGroup): void {
  for (const url of filesOf(group)) if (url.endsWith('.json')) void read(url, 'high')
}
/** 还没点，先备着。排在别的请求后面 */
export function warmLater(group: WarmGroup): void {
  if (mayWarm()) for (const url of filesOf(group)) void read(url, 'low')
}
