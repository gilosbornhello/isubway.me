import { cityId } from '../line/city-facts.ts'

// 本机存储的键名。上海的键一个不改，旧存档照常能读；别的城在前缀后面加上城市，同名的站、同号的线互不影响。
// 设置、提示和挑错各城共用，不用这里的名字。

export const PREFIX = 'itrain:v1:'
/** 要用时才问是哪座城，不能在载入脚本时就定下来 */
export const cityKey = (name: string): string => keyIn(cityId(), name)
/** 指明哪座城。跨城的护照要看别的城 */
export const keyIn = (city: string, name: string): string => `${PREFIX}${city === 'shanghai' ? '' : `${city}:`}${name}`
/** 不管哪座城，是不是这一种键 */
export const isKeyOf = (key: string, name: string): boolean => key.startsWith(PREFIX) && new RegExp(`^(?:[a-z]+:)?${name}$`).test(key.slice(PREFIX.length))
