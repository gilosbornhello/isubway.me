import type { Plugin } from 'vite'

// 打包工具照「谁用到」来切：几个模块的用处差一点，就各成一个小脚本。首页和进场时它们反正全部要下载，分开放只是压不紧。
// 这里照引用关系把本来就一起下载的合成一块。每次构建现查，不列清单。

export type Together = 'home' | 'ride' | 'cab-common' | 'exterior'
/** to：每个模块静态引用了谁；later：点开才引用的；waits：自己一载入就要等资料的 */
export interface Graph { readonly to: ReadonlyMap<string, readonly string[]>; readonly later: ReadonlySet<string>; readonly waits: ReadonlySet<string> }
/** 从哪几个入口看：首页、全网驾驶、搭城市、三站示范段、后台线程。outside 是搭城市里的一半（车外的车站、轨道和桥），从它往下的另成一块 */
export interface Roots { readonly home: string; readonly ride: string; readonly city: string; readonly outside?: string; readonly drive: string; readonly workers: readonly string[] }

function reach({ to }: Graph, from: Iterable<string>): Set<string> {
  const found = new Set<string>(), todo = [...from]
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) if (!found.has(id)) { found.add(id); todo.push(...to.get(id) ?? []) }
  return found
}
/**
 * 哪个模块进哪一块，没提到的照旧由打包工具切。
 * home：首页要，点开的部分也要。ride：进场要，图鉴、手册这些也要；其中三站示范段也要的归 cab-common，免得它多下载。
 * 搭城市的那一大块太大，断一次线就得从头下，所以把 outside 和它一路引用到的分出去：分出去的不会反过来引用剩下的。
 * 后台线程用得到的都不动。合成的块只引用比它更早下载的，不会互相引用。
 */
export function togetherIn(graph: Graph, { home, ride, city, outside, drive, workers }: Roots): Map<string, Together> {
  const inHome = reach(graph, [home]), inRide = reach(graph, [ride]), inDrive = reach(graph, [drive]), inCity = reach(graph, [city]), inWorkers = reach(graph, workers), others = reach(graph, [...graph.later].filter((id) => id !== ride)), out = new Map<string, Together>()
  // 一路引用下去要等资料的也不合：别处只要其中一小段，却得把几份资料都等来；两块脚本互相等，还会谁也起不来
  const isFree = (id: string): boolean => !inWorkers.has(id) && ![...reach(graph, [id])].some((own) => graph.waits.has(own))
  for (const id of inHome) if (id !== home && isFree(id) && (others.has(id) || inRide.has(id))) out.set(id, 'home')
  for (const id of inRide) if (id !== ride && isFree(id) && !graph.later.has(id) && !inHome.has(id) && !inCity.has(id) && others.has(id)) out.set(id, inDrive.has(id) ? 'cab-common' : 'ride')
  if (outside === undefined || !inCity.has(outside)) return out
  // 不搭城市也要的，本来就各在自己的块里
  const elsewhere = reach(graph, [home, drive, ...workers, ...graph.later].filter((id) => !reach(graph, [id]).has(city)))
  for (const id of reach(graph, [outside])) if (!elsewhere.has(id) && !graph.waits.has(id) && !out.has(id)) out.set(id, 'exterior')
  return out
}

/** 模块表在切块前才齐，所以分两步：插件记下来，groupOf 交给打包设置去问 */
export function together(roots: Roots): { readonly plugin: Plugin; readonly groupOf: (id: string) => Together | null } {
  let groups = new Map<string, Together>()
  return {
    groupOf: (id) => groups.get(id) ?? null,
    plugin: {
      name: 'itrain-together', apply: 'build',
      renderStart() {
        const ids = [...this.getModuleIds()], to = new Map<string, readonly string[]>(), later = new Set<string>()
        for (const id of ids) { const own = this.getModuleInfo(id); to.set(id, own?.importedIds ?? []); own?.dynamicallyImportedIds.forEach((next) => later.add(next)) }
        const waits = ids.filter((id) => /^\0(?:json|slim)-pack:/.test(id))
        groups = togetherIn({ to, later, waits: new Set(waits) }, roots)
      },
    },
  }
}
