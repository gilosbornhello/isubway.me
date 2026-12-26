import { openedCity, openedCredit } from '../line/opened-city.ts'
import type { Line } from '../line/schema.ts'
import { openSourceList, type SourceList } from '../ui/source-list.ts'

// 来源页。总表在首页闲下来时先读好，之后断网也列得全；没读到就先列三站的。

const LIST_URL = new URL('../../data/stations/sources.json', import.meta.url).href
/** 按现在开的城列。别的城的总表在它自己的目录里 */
const listUrl = (): string => openedCity()?.entry.sources ?? LIST_URL
let list: SourceList | null = null, reading: Promise<void> | null = null

export function prepareSources(): Promise<void> {
  if (list) return Promise.resolve()
  return reading ??= fetch(listUrl()).then(async (response) => { if (response.ok) list = await response.json() as SourceList }) // 由 tools/station-sources.ts 生成，data:check 核对
    .catch(() => undefined).finally(() => { reading = null })
}

/** 返回值用来关掉 */
export function openSources(root: HTMLElement, line: Line): () => void {
  const own = openedCity(), bare = own && openedCredit(own)
  let isClosed = false, close = openSourceList(root, line, list, bare)
  if (!list) void prepareSources().then(() => {
    if (!list || isClosed || !root.querySelector('.source-list')) return
    close()
    close = openSourceList(root, line, list, bare)
  })
  return () => { isClosed = true; close() }
}
