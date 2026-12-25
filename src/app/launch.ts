import { rideOf, type Ride } from '../line/metro-rides.ts'

// 从地址直接进某一趟：?ride=3 是 3 号线的短程，?ride=network 是全网选线。
// 地址里的字只用来和名单比对，不显示、不保存、不发出去。

export type Launch = { readonly kind: 'ride'; readonly ride: Ride } | { readonly kind: 'network' }
const PARAM = 'ride'

/** 名单以外的、写了几次的，都当没写 */
export function launchOf(search: string): Launch | null {
  const [asked, ...more] = new URLSearchParams(search).getAll(PARAM)
  if (asked === undefined || more.length > 0) return null
  if (asked === 'network') return { kind: 'network' }
  const ride = rideOf(asked)
  return ride && { kind: 'ride', ride }
}

/** 拿掉 ride 后的地址；本来就没有时为 null，不必改 */
export function withoutLaunch(href: string): string | null {
  const url = new URL(href)
  if (!url.searchParams.has(PARAM)) return null
  url.searchParams.delete(PARAM)
  return url.href
}
