// 有哪几座城。首页要用，所以只写名字；资料在各城的入口里，选了才下载。

export interface CityChoice {
  readonly id: string
  readonly name: string
  /** 选城时按它分组。组里照下面的次序 */
  readonly region: '中国' | '亚洲' | '欧洲' | '美洲'
  /** 没开放的不出现，地址里写了也不认。和 data/<城市>/pack.json 的 status 一致：open 开放，held 做完了先不开放，draft 没做完 */
  readonly isOpen: boolean
  /** 读齐这座城的资料。上海的本来就在，是 null */
  readonly open: (() => Promise<void>) | null
}
export const CITIES: readonly [CityChoice, ...CityChoice[]] = [
  { id: 'shanghai', name: '上海', region: '中国', isOpen: true, open: null },
  { id: 'shenzhen', name: '深圳', region: '中国', isOpen: true, open: async () => { await (await import('./city-tables.ts')).shenzhen() } },
  { id: 'guangzhou', name: '广州', region: '中国', isOpen: true, open: async () => { await (await import('./city-tables.ts')).guangzhou() } },
  { id: 'beijing', name: '北京', region: '中国', isOpen: true, open: async () => { await (await import('./city-tables.ts')).beijing() } },
  { id: 'tokyo', name: '东京', region: '亚洲', isOpen: true, open: async () => { await (await import('./city-tables.ts')).tokyo() } },
  { id: 'moscow', name: '莫斯科', region: '欧洲', isOpen: false, open: async () => { await (await import('./city-tables.ts')).moscow() } },
  { id: 'newyork', name: '纽约', region: '美洲', isOpen: true, open: async () => { await (await import('./city-tables.ts')).newyork() } },
]

/** 可以选的城。只有一座时，界面上不提城市 */
export const openCities = (): readonly CityChoice[] => CITIES.filter(({ isOpen }) => isOpen)

const PARAM = 'city'
/** 地址里 ?city= 写的城。没写、写错、写了几次、还没开放的，都是上海 */
export function cityIn(search: string): CityChoice {
  const asked = new URLSearchParams(search).getAll(PARAM)
  return (asked.length === 1 ? CITIES.find(({ id, isOpen }) => isOpen && id === asked[0]) : undefined) ?? CITIES[0]
}

/** 写了 ?city= 却没有这座城：先打开上海，再说一句 */
export const isMissingCity = (search: string): boolean => new URLSearchParams(search).has(PARAM) && !new URLSearchParams(search).getAll(PARAM).every((asked, i) => i === 0 && asked === cityIn(search).id)
/** 换城要重新载入的地址。上海和从前一样，什么也不写 */
export const cityHref = (id: string, path: string): string => (id === CITIES[0].id ? path : `${path}?${PARAM}=${id}`)
/** 拿掉写错的 city，刷新后不再提示 */
export function withoutCity(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(PARAM)
  return url.href
}
