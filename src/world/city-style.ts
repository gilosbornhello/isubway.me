import type { Hex, PartStyle, StreetStyle } from '../line/street-style.ts'
import type { Rgb } from './city-geometry.ts'

/** 这座城自己的样子。null 就照原来的画，上海是 null。一个页面只开一座城，搭城以前定一次 */
export let HERE: StreetStyle | null = null
/** 靠左行车的城。跟着这座城 pack.json 的 roadSide 走，和有没有自己的样子无关 */
export let IS_LEFT = false
/** 楼的样子。只写了几类楼的城，HERE 是 null，这里有；别的照上海 */
export let BUILT: PartStyle['buildings'] | null = null
export const dressCity = (own: StreetStyle | PartStyle | null, roadSide: 'left' | 'right' = 'right'): void => { HERE = own && 'roads' in own ? own : null; BUILT = own?.buildings ?? null; IS_LEFT = roadSide === 'left' }
export const inkOf = (own: Hex): number => Number.parseInt(own.slice(1), 16)
/** 着色用的三个分量，0 到 1 */
export const inkRgb = (own: string): Rgb => { const v = inkOf(own); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255] }
/** 着色器里的一种颜色：这座城写了就用它的，没写就是原来那几个字 */
export const inkIn = (own: Hex | undefined, old: string): string => (own ? `vec3(${[16, 8, 0].map((by) => ((inkOf(own) >> by & 255) / 255).toFixed(3)).join()})` : old)
