import type { Geo } from '../src/line/shanghai-geo.ts'
import type { OsmPack, Tags } from './street-pbf.ts'
import type { Reach } from './street-source.ts'
import type { Step } from './street-encode.ts'

/** 走导向梁的胶轮小车没有钢轨，这里的股道都照两根钢轨画，不收。上海浦江线在地图上写的是 375 伏，钢轨的轻轨没有这样低的 */
const isGuided = (tags: Tags): boolean => tags['railway'] === 'light_rail' && tags['voltage'] === '375'
/** 地铁停车场、车辆段里露天的股道。正线、渡线和地下的归线网包和地铁自己的画法 */
export const isYard = (tags: Tags): boolean => /^(subway|light_rail)$/.test(tags['railway'] ?? '') && !isGuided(tags) && /^(yard|spur)$/.test(tags['service'] ?? '') && (tags['tunnel'] ?? 'no') === 'no'

/**
 * 沿线一带只取几百米，大的停车场会在当中切断，股道断在半路。从沿线一带里的场线出发，顺着相接的一直走到头，
 * 一截截交出来，两旁的库房和路也照样收；出了 seen（车上看得见的那么远）就停。
 */
export function yardLines({ ways, at: geoAt }: Pick<OsmPack, 'ways' | 'at'>, place: (geo: Geo) => Step, reach: Pick<Reach, 'touches'>, seen: Pick<Reach, 'has'>): (readonly [Step, Step])[] {
  const yards = ways.filter(({ tags, refs }) => isYard(tags) && refs.length > 1), byNode = new Map<number, number[]>()
  yards.forEach(({ refs }, i) => { for (const node of refs) { const own = byNode.get(node); if (own) own.push(i); else byNode.set(node, [i]) } })
  const lines = yards.map(({ refs }) => refs.flatMap((ref) => { const geo = geoAt(ref); return geo ? [place(geo)] : [] })), taken = new Set(lines.flatMap((line, i) => (line.length > 1 && reach.touches(line) ? [i] : [])))
  for (const i of taken) for (const node of yards[i]?.refs ?? []) for (const next of byNode.get(node) ?? []) taken.add(next)
  return [...taken].sort((a, b) => a - b).flatMap((i) => (lines[i] ?? []).flatMap((b, k, line): (readonly [Step, Step])[] => { const a = line[k - 1]; return a && seen.has(a[0], a[1]) && seen.has(b[0], b[1]) ? [[a, b]] : [] }))
}
