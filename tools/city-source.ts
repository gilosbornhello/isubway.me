// 用法：OSM_CACHE=<放提取包的目录> node --import tsx tools/city-source.ts <城市>
// 从登记的 OpenStreetMap 提取包取线路关系、轨道和停靠点，写成 data/<城市>/source/metro.json。核对 SHA-256，不联网。
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CityPack } from '../src/line/city-pack.ts'
import { cityUrl, type CitySourceFile } from './city-network.ts'
import { ATTRIBUTION, compactElements, LICENSE, type RawElement } from './shanghai-source.ts'
import { speedDrift } from './city-caps.ts'
import { joinRelations } from './city-joins.ts'
import { dropKinks } from './city-kinks.ts'
import { BESIDE_M, addStops, dropStops, listStops } from './city-stops.ts'
import { dropStrays } from './city-strays.ts'
import { mirrorTracks } from './city-mirrors.ts'
import { swapTracks } from './city-swaps.ts'
import { splitAtChanges } from './city-changes.ts'
import { leaveLoops } from './city-loops.ts'
import { cutEnds, trimTracks } from './city-trims.ts'
import { readPbf } from './street-pbf.ts'

const [city] = process.argv.slice(2), cache = process.env.OSM_CACHE
if (!city || !cache) throw new Error('要给城市名，和放提取包的 OSM_CACHE')
const { extract, origin, lines, corrections } = JSON.parse(readFileSync(cityUrl(city, 'pack.json'), 'utf8')) as CityPack, path = join(cache, extract.file)
if (createHash('sha256').update(readFileSync(path)).digest('hex') !== extract.sha256) throw new Error(`原始包与登记的 SHA-256 不符：${path}`)

/** 城市包切在边界上的，缺的轨道和点另从官方接口按编号取，也核对哈希 */
type Extra = { type: 'node' | 'way'; id: number; lat: number; lon: number; tags?: Record<string, string>; nodes?: number[] }
const extras = (extract.also ?? []).filter(({ file }) => file.endsWith('.osm.json')).flatMap(({ file, sha256 }) => {
  const own = readFileSync(join(cache, file))
  if (createHash('sha256').update(own).digest('hex') !== sha256) throw new Error(`补的原始包与登记的 SHA-256 不符：${file}`)
  return (JSON.parse(own.toString('utf8')) as { elements: Extra[] }).elements
}), extraOf = (type: Extra['type'], id: number) => extras.find((own) => own.type === type && own.id === id)
/** 离原点这么远以内，够装下一座城 */
const REACH_DEG = 0.8
const wanted = new Set(extract.relations), box = { south: origin.lat - REACH_DEG, north: origin.lat + REACH_DEG, west: origin.lon - REACH_DEG, east: origin.lon + REACH_DEG }
// 台北的线路关系列的多是车站中心点，不是轨道上的停靠点，所以 railway=station 的点也读名字
// 带 fixme 的点也读，单股变双股的登记要核地图的原话
// 关系的编号在挑选时还不知道，先收下全部地铁、轻轨、磁浮和火车线路，再按编号留。莫斯科中央环线在地图上算火车
const pack = readPbf(path, { node: (tags) => tags.fixme !== undefined || tags.railway === 'stop' || tags.railway === 'station' || tags.public_transport === 'stop_position', way: () => false, relation: (tags) => ['subway', 'light_rail', 'monorail', 'train'].includes(tags.route ?? '') }, box)
const edits = extract.stops ?? []
const rawRelation = (id: number) => {
  const own = pack.relations.find((item) => item.id === id) ?? fail(`提取包里没有关系 ${id}`)
  return { ...own, members: own.members.filter(({ role }) => !role.startsWith('platform') && !role.includes('inactive')) } // 站台不是轨道，还有 platform_entry_only 之类的写法。标了 inactive 的是封着的站和还没开的站
}
const nameOf = (id: number) => pack.nodes.find((node) => node.id === id)?.tags['name'] ?? extraOf('node', id)?.tags?.['name']
const used = [...new Set([...extract.relations, ...(extract.joins ?? []).flatMap(({ first, then }) => [first, then])])], nodesOfWay = (id: number) => pack.ways.find((way) => way.id === id)?.refs ?? extraOf('way', id)?.nodes ?? fail(`提取包里没有轨道 ${id}`)
const placeOf = (id: number) => pack.at(id) ?? extraOf('node', id) ?? null
/** 地图上没有写站名的停靠点，补列时用 corrections 里给它登记的站名；写了站名的一律照地图 */
const claimed = new Map((corrections ?? []).flatMap(({ element, tag, from, value }) => (tag === 'name' && from === null && element.startsWith('node/') ? [[Number(element.slice(5)), value] as const] : [])))
const listed = listStops(dropStops(new Map(used.map((id) => [id, rawRelation(id).members])), edits, nameOf), edits, (id) => nameOf(id) ?? claimed.get(id), nodesOfWay, (id) => placeOf(id) ?? fail(`提取包里没有点 ${id}`))
const world = {
  nameOf, placeOf: (id: number) => placeOf(id) ?? fail(`提取包里没有点 ${id}`),
  nodesOf: nodesOfWay, tagsOf: (id: number) => pack.ways.find((way) => way.id === id)?.tags ?? extraOf('way', id)?.tags ?? {},
}
/** 截到尽头站的，要知道是哪条线、车多长 */
const trims = extract.trims ?? [], fleets = trims.length > 0 ? (JSON.parse(readFileSync(cityUrl(city, 'metro-fleets.json'), 'utf8')) as { fleets: Record<string, { line: string; cars: { value: number | null }; lengthM: { value: number | null } }> }).fleets : {}
const lineOfRelation = (id: number): string => { const ref = extractRef(id); return Object.entries(lines).find(([line, own]) => (own.ref ?? line) === ref)?.[0] ?? fail(`关系 ${id} 的线号 ${ref} 没有登记`) }
const ends = { ...world, missingOf: (id: number) => (lines[lineOfRelation(id)]?.missing ?? []).map(({ what, note }) => `${what}${note}`).join(), trainM: (id: number) => { const line = lineOfRelation(id), longM = Object.values(fleets).filter((own) => own.line === line).map(({ lengthM }) => lengthM.value ?? fail(`${line} 的车多长没有写`)); return longM.length > 0 ? Math.max(...longM) : fail(`${line} 没有登记车`) } }
const kept = trimTracks(mirrorTracks(swapTracks(listed, extract.swaps ?? [], world), extract.mirrors ?? [], world), trims, ends), relationOf = (id: number) => ({ ...rawRelation(id), members: [...kept.get(id) ?? []] })
const relations = extract.relations.map((id) => {
  const join = extract.joins?.find(({ first, then }) => first === id || then === id)
  return join ? { ...joinRelations(relationOf(join.first), relationOf(join.then), join, id, world) } : relationOf(id)
})
const drift = Object.entries(lines).flatMap(([line, { caps = [] }]) => speedDrift(line, caps, (way) => pack.ways.find(({ id }) => id === way)?.tags ?? extraOf('way', way)?.tags))
if (drift.length > 0) fail(drift.join('\n'))
const refs = (type: 'node' | 'way') => [...new Set(relations.flatMap(({ members }) => members.filter((own) => own.type === type).map(({ ref }) => ref)))]
const raw: RawElement[] = [
  ...relations.map(({ id, tags, members }): RawElement => ({ type: 'relation', id, tags, members: members.map((own) => ({ ...own })) })),
  ...refs('node').map((id): RawElement => { // 有的停靠点没有任何标签，只知道在哪里。站名在 pack 的 names 里认领
    const own = placeOf(id) ?? fail(`提取包里没有停靠点 ${id}`), tags = pack.nodes.find((node) => node.id === id)?.tags ?? extraOf('node', id)?.tags ?? {}; return { type: 'node', id, lat: own.lat, lon: own.lon, tags } }),
  ...refs('way').map((id): RawElement => { const extra = extraOf('way', id), own = pack.ways.find((way) => way.id === id) ?? (extra ? { tags: extra.tags ?? {}, refs: extra.nodes ?? [] } : fail(`提取包里没有轨道 ${id}`)); return { type: 'way', id, tags: own.tags, nodes: [...own.refs], geometry: own.refs.map((node) => placeOf(node) ?? fail(`轨道 ${id} 缺点 ${node}`)) } }),
]
const strayAway = dropStrays(raw, extract.strays ?? [], (id) => world.nodesOf(id).map(world.placeOf)) // 要赶在下一步之前：停靠点不在轨道上的会补一个折点，又把误连的接回来
cutEnds(raw, trims, ends.trainM)
dropKinks(raw, extract.kinks ?? [], (id) => pack.nodes.find((node) => node.id === id)?.tags['fixme'])
// 有的停靠点画在轨道旁边，不在线上。离得近的在轨道上最近的地方补一个折点，线网里标成推定
for (const { id, members } of relations) {
  const own = members.filter(({ type }) => type === 'way').map(({ ref }) => raw.find((item) => item.type === 'way' && item.id === ref) ?? fail(`没有轨道 ${ref}`))
  for (const { ref } of members.filter(({ type }) => type === 'node')) {
    if (own.some(({ nodes }) => nodes?.includes(ref))) continue
    const at = placeOf(ref) ?? fail(`提取包里没有停靠点 ${ref}`), lonM = 111_320 * Math.cos(at.lat * Math.PI / 180), spots = own.flatMap((way) => (way.geometry ?? []).slice(1).map((to, i) => {
      const from = way.geometry?.[i] ?? to, [ax, ay, bx, by] = [(from.lon - at.lon) * lonM, (from.lat - at.lat) * 111_320, (to.lon - at.lon) * lonM, (to.lat - at.lat) * 111_320]
      const long = (bx - ax) ** 2 + (by - ay) ** 2, share = long === 0 ? 0 : Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / long))
      return { way, i, awayM: Math.hypot(ax + share * (bx - ax), ay + share * (by - ay)), lat: from.lat + share * (to.lat - from.lat), lon: from.lon + share * (to.lon - from.lon) }
    })), best = spots.sort((a, b) => a.awayM - b.awayM)[0]
    if (!best || best.awayM > BESIDE_M) fail(`关系 ${id} 的停靠点 ${ref} 离轨道 ${best?.awayM.toFixed(0) ?? '不知多少'} m`)
    best.way.nodes?.splice(best.i + 1, 0, ref); best.way.geometry?.splice(best.i + 1, 0, { lat: best.lat, lon: best.lon })
  }
}
const unsettled = new Set<number>(), placedNotes = new Map([...addStops(raw, edits, unsettled), ...edits.flatMap((own): [number, string][] => (own.kind === 'list' ? [[own.node, own.instead === undefined ? '位置用地图上这条轨道的停靠点；关系漏列了这一站，推定' : '位置用地图上这条轨道的停靠点；关系列的是离轨道太远的同名点，推定']] : []))])
const renamed = (id: number) => corrections?.find(({ element, tag }) => element === `node/${id}` && tag === 'name')?.value ?? nameOf(id)
leaveLoops(raw, trims, { ...ends, nameOf: renamed })
splitAtChanges(raw, trims, { refs: Object.fromEntries(Object.entries(lines).map(([line, own]) => [line, own.ref ?? line])), cars: Object.fromEntries(Object.keys(lines).map((line) => [line, Object.values(fleets).filter((own) => own.line === line).map(({ cars }) => cars.value)])), nameOf: renamed })
const { file: _file, relations: _relations, joins: _joins, ...from } = extract
const source: CitySourceFile = { schema: 'itrain.city-source/1', name: 'metro', attribution: ATTRIBUTION, license: LICENSE, snapshot: from, elements: compactElements(raw).map((own) => ({ ...own, tags: { ...own.tags, ...addedTags(own.id) } })) }
const { elements, ...head } = source
writeFileSync(cityUrl(city, 'source/metro.json'), `${JSON.stringify(head, null, 1).replace(/\n\}$/, '')},\n "elements": [\n${elements.map((own) => JSON.stringify(own)).join(',\n')}\n ]\n}\n`)
console.log(`${city}：关系 ${wanted.size}，停靠点 ${refs('node').length}，轨道 ${refs('way').length}`)

/** 精简标签时不留的：接上来那条线的颜色，补的、挪到站台中心的停靠点位置是推定的 */
function addedTags(id: number): Record<string, string> {
  const joined = extract.joins?.length ? relations.find((own) => own.id === id)?.tags ?? {} : {}
  return { ...Object.fromEntries(Object.entries(joined).filter(([key]) => key.startsWith('colour:'))), ...(placedNotes.has(id) ? { placed: '0', 'placed:note': placedNotes.get(id) ?? '', ...(unsettled.has(id) ? { 'placed:unsettled': 'yes' } : {}) } : {}), ...(strayAway.has(id) ? { placed: (strayAway.get(id) ?? 0).toFixed(2), 'placed:note': '位置推定（按地图站台中心）' } : {}) }
}
/** 关系的线号，照 corrections 改过的 */
function extractRef(id: number): string { return corrections?.find(({ element, tag }) => element === `relation/${id}` && tag === 'ref')?.value ?? pack.relations.find((own) => own.id === id)?.tags['ref'] ?? '' }
function fail(message: string): never { throw new Error(message) }
