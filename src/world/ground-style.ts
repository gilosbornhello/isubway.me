import type { GroundStyle, Place } from '../line/ground-style.ts'

/** 这座城的空地铺法。null 照上海的。一页只开一座城，搭城以前定一次 */
export let LAID: GroundStyle | null = null
export const layGround = (own: GroundStyle | null): void => { LAID = own }
/** 沥青和水泥的画法自带的底色，换颜色时除掉 */
const OWN = { slab: [0.725, 0.72, 0.695], tar: [0.585, 0.59, 0.585], paver: [1, 1, 1] } as const
const ink = (hex: string, over: readonly number[] = OWN.paver): string => `vec3(${over.map((by, i) => (Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255 / by).toFixed(3)).join()})`
/** 着色器里铺这一块的一句。没写就是 old，一个字不变；at 是用哪个坐标；hasBand 是要不要资料里的深色条 */
export function laid(place: Place, old: string, at = 'at', hasBand = true): string {
  const own = LAID?.[place]
  if (!own) return old
  const [longM, deepM] = (own.tileM ?? [1, 1]).map((v) => v.toFixed(3)), base = own.lay === 'paver' ? `paver(${at}, vec2(${longM}, ${deepM}), ${ink(own.color)}, foot)` : `${own.lay === 'slab' ? `slabs(${at}, ${longM}, foot)` : `tar(${at}, foot)`} * ${ink(own.color, OWN[own.lay])}`
  if (!own.band || !hasBand) return `(${base})`
  const every = own.band.everyM.toFixed(2), way = (axis: string): string => `abs(fract(${at}.${axis} / ${every}) - 0.5)`
  return `mix(${base}, paver(${at}, vec2(0.4), ${ink(own.band.color)}, foot), inside(0.4 - (0.5 - max(${way('x')}, ${way('y')})) * ${every}, foot))`
}
