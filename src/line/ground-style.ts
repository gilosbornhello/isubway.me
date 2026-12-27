/** '#rrggbb' */
type Hex = string

// 空地上铺什么：street-style.json 的 ground 一项。没写的城、没写的哪一块，都照上海的铺法。

/** slab 浇的混凝土，paver 错缝的砖，tar 沥青 */
export const LAYS = ['slab', 'paver', 'tar'] as const
export interface Surface {
  readonly lay: (typeof LAYS)[number]; readonly color: Hex
  /** 一块多长多宽；slab 只看长，tar 不用写 */ readonly tileM?: readonly [number, number]
  /** 每隔几米嵌一道深色条 */ readonly band?: { readonly color: Hex; readonly everyM: number }
}
/** works 厂区和装卸区，shops 商业办公门前，homes 住宅楼间，school 学校，plaza 广场，edge 楼脚和站前一圈，path 小路 */
export const PLACES = ['works', 'shops', 'homes', 'school', 'plaza', 'edge', 'path'] as const
export type Place = (typeof PLACES)[number]
export type GroundStyle = { readonly [K in Place]?: Surface } & {
  /** 用地未知的地方有几成是硬地，铺法同 edge；其余是草地；只铺城里，郊外还是草。过两成时里面的路铺沥青，不画土路和菜地 */
  readonly openPaved: number
}
