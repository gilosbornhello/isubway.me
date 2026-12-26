import { CITIES, cityHref, openCities, type CityChoice } from '../line/cities.ts'

// 上次选的城，只记在本机。首页上选过才记；从带城市的链接进来的不改它。键和别的存档同一个开头，「清除本机数据」一起清掉。

const KEY = 'itrain:v1:city'

/** 没记过、读不了、记的那座没有开放，都是 null */
export function keptCity(): CityChoice | null {
  try {
    const id = window.localStorage.getItem(KEY)
    return openCities().find((own) => own.id === id) ?? null
  } catch { return null }
}
export function keepCity(id: string): void {
  try { window.localStorage.setItem(KEY, id) } catch { /* 存不下就下次再选 */ }
}
/** 光开首页时该去哪座城的地址。网址里写了城市、写了去哪一趟，都以网址为准，返回 null */
export function keptHref(kept: CityChoice | null, { search, pathname }: Pick<Location, 'search' | 'pathname'>): string | null {
  return search === '' && kept !== null && kept.id !== CITIES[0].id ? cityHref(kept.id, pathname) : null
}
