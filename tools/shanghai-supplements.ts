// SH02 补录：原始六份快照里缺的两处地标、两座公园和城区高架。原始事实子集不改，这里登记、核对、套用。
import type { Name, Sources } from '../src/line/schema.ts'
import { packLine, unpackLine } from '../src/line/shanghai-geo.ts'
import type { ShanghaiCity, Supplement } from '../src/line/shanghai-schema.ts'
import { isStop, localOf, ringOf, roadsOf, sourceEntry, TOLERANCE_M } from './shanghai-city.ts'
import type { Draft } from './shanghai-network.ts'
import type { SourceElement, SourceFile } from './shanghai-source.ts'

export const SUPPLEMENT_NAMES = ['landmarks', 'parks', 'elevated'] as const
export type SupplementFiles = Record<(typeof SUPPLEMENT_NAMES)[number], SourceFile>

/** tagged 是要素上的名称，用来核对没有取错 */
interface LandmarkFix { id: string; osm: string; tagged: string; name: Name; note: string }
const LANDMARK_FIXES: LandmarkFix[] = [
  {
    id: 'oriental-pearl', osm: 'way/40778038', tagged: '东方明珠电视塔', name: { zh: '东方明珠广播电视塔', en: 'Oriental Pearl Tower' },
    note: '位置取塔身建筑的中心，不是同名公交站；没有高度标签，外形为推定',
  },
  {
    id: 'xujiahui-cathedral', osm: 'relation/22308873', tagged: '徐家汇圣依纳爵主教座堂', name: { zh: '徐家汇圣依纳爵主教座堂', en: 'Xujiahui Saint Ignatius Catholic Cathedral' },
    note: '即徐家汇天主堂。位置取教堂建筑的中心；没有高度标签，外形为推定',
  },
]
const PARKS: Record<string, string> = { 1919664: '世纪公园', 6262915: '鲁迅公园' }

const SUPPLEMENTS: Supplement[] = [
  { id: 'landmarks', source: 'osm-landmarks', before: '东方明珠、徐家汇天主堂只有同名公交站或没有要素，位置未知', after: '取塔身和教堂的建筑要素' },
  { id: 'parks', source: 'osm-parks', before: '世纪公园、鲁迅公园没有返回结果', after: '两座都是多重轮廓，外环和内环分开收录' },
  { id: 'elevated', source: 'osm-elevated', before: '快速路只有标为 motorway 的，城区高架缺失', after: '补 480 段标为 trunk 的内环、中环、南北、延安高架和相连的桥' },
]
const TITLES: Record<keyof SupplementFiles, string> = { landmarks: '补查地标', parks: '补查公园', elevated: '城区高架与桥' }

function centreOf(files: SupplementFiles, { id, osm, tagged }: LandmarkFix): [number, number] {
  const e = files.landmarks.elements.find((x) => `${x.type}/${x.id}` === osm)
  if (!e?.at) throw new Error(`补录 ${id}：快照里没有 ${osm}`)
  if (isStop(e) || !e.tags['building']) throw new Error(`补录 ${id}：${osm} 是车站或不是建筑`)
  if (e.tags['name'] !== tagged) throw new Error(`补录 ${id}：${osm} 的名称是 ${e.tags['name']}，登记的是 ${tagged}`)
  return e.at
}

/** 一个环可以拆成几条线首尾相接，方向不一定一致。坐标是原始整数，端点要完全相同才接 */
function joinRings(pieces: NonNullable<SourceElement['rings']>, name: string): number[][] {
  const left = pieces.map(({ line }) => unpackLine(line)), rings: number[][] = []
  for (let ring = left.shift(); ring; ring = left.shift()) {
    while (String(ring[0]) !== String(ring.at(-1))) {
      const end: string = String(ring.at(-1)), next = left.findIndex((line) => [line[0], line.at(-1)].some((p) => String(p) === end)), [found] = next < 0 ? [] : left.splice(next, 1)
      if (!found) throw new Error(`${name} 的环没有闭合`)
      ring = [...ring, ...(String(found[0]) === end ? found : found.reverse()).slice(1)]
    }
    rings.push(packLine(ring))
  }
  return rings
}

/** 官方页面写明的高度。不是 OpenStreetMap 数据，来源各自登记 */
export interface HeightFile { schema: 'itrain.shanghai-heights/1'; sources: Sources; records: { id: string; heightM: number; source: string; note: string }[] }

/** 在补查地标之后套用，只填快照里没有的高度 */
export function applyHeights(city: Draft<ShanghaiCity>, { sources, records }: HeightFile): Draft<ShanghaiCity> {
  for (const { id, heightM, source } of records) {
    const landmark = city.landmarks.find((l) => l.id === id)
    if (!landmark?.at) throw new Error(`补录高度 ${id}：没有这处地标或没有位置`)
    if (landmark.heightM.value !== null) throw new Error(`补录高度 ${id}：快照已有高度，不必补录`)
    if (!sources[source]) throw new Error(`补录高度 ${id}：来源 ${source} 没有登记`)
    if (!(heightM > 0 && heightM < 700)) throw new Error(`补录高度 ${id}：${heightM} 不合理`)
  }
  return {
    ...city,
    landmarks: city.landmarks.map((old) => {
      const found = records.find(({ id }) => id === old.id)
      return found ? { ...old, heightM: { value: found.heightM, level: 'public' as const, source: found.source, note: found.note } } : old
    }),
    sources: { ...city.sources, ...sources },
    coverage: city.coverage.map((c) => (/东方明珠/.test(c.what) ? { ...c, note: '位置是补查到的建筑中心，高度取自官方页面；外形和层数没有资料，画出来的是示意' } : c)),
    supplements: [...city.supplements ?? [], { id: 'heights', source: 'gov-oriental-pearl', before: '东方明珠、徐家汇天主堂没有高度标签', after: '按官方页面补：东方明珠通高 468 m，教堂南北塔楼 57 m（来源 gov-xujiahui-cathedral）' }],
  }
}

/** 只增不改：原有的江河、海岸、快速路、公园和其余地标原样保留 */
export function applySupplements(city: Draft<ShanghaiCity>, files: SupplementFiles): Draft<ShanghaiCity> {
  const toCm = localOf(city.origin)
  const landmarks = city.landmarks.map((old) => {
    const fix = LANDMARK_FIXES.find((f) => f.id === old.id)
    if (!fix) return old
    const unknown = { value: null, level: 'unknown' as const, source: 'osm-landmarks', note: '快照没有这个标签' }
    return { ...old, name: fix.name, at: toCm(centreOf(files, fix)), osm: fix.osm, level: 'public' as const, source: 'osm-landmarks', note: fix.note, heightM: unknown, levels: unknown }
  })
  const parks = files.parks.elements.map((e) => {
    const name = PARKS[e.id], rings = e.rings ?? []
    if (!name || e.tags['name'] !== name) throw new Error(`补录公园 relation/${e.id} 的名称没有登记`)
    const joined = (role: string) => joinRings(rings.filter((r) => r.role === role), name).map((line) => ringOf(line, toCm, TOLERANCE_M.park, name))
    const way = rings.find((r) => r.role === 'outer')?.way, [points, ...others] = joined('outer')
    if (!points || way === undefined || others.length > 0) throw new Error(`${name} 应有一个外环，得到 ${points ? others.length + 1 : 0} 个`)
    return { name, way, relation: e.id, points, holes: joined('inner') }
  })
  return {
    ...city, landmarks, parks: [...city.parks, ...parks],
    expressways: [...city.expressways, ...roadsOf(files.elevated.elements, toCm, 'osm-elevated')],
    sources: { ...city.sources, ...Object.fromEntries(SUPPLEMENT_NAMES.map((name) => [`osm-${name}`, sourceEntry(files[name], TITLES[name])])) },
    coverage: [
      ...city.coverage.filter((c) => !/东方明珠|世纪公园|^快速路$/.test(c.what)),
      { what: '快速路和城区高架', status: 'partial', note: 'motorway 加上内环、中环、南北、延安高架和相连的桥，范围 31.10–31.37°N、121.30–121.72°E。匝道和其余主干路没有' },
      { what: '公园：世纪公园、鲁迅公园', status: 'complete', note: '补查所得，含内环' },
      { what: '地标：东方明珠、徐家汇圣依纳爵主教座堂', status: 'partial', note: '补查到建筑本体的中心；没有高度和外形' },
    ],
    supplements: SUPPLEMENTS,
  }
}
