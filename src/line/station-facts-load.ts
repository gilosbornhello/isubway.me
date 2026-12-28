import { tellMissing } from './again.ts'
import { cityRaw, isShanghai } from './city-facts.ts'
import { disputesNow, interchangesNow, transferSourceOf } from './metro-transfers.ts'
import type { StationPack } from './schema.ts'
import { createStationFacts, writtenStations, type CardFact, type CardSource, type DoorBook, type StationFacts, type WrittenStation } from './station-facts.ts'
import type { ReadJson } from './shanghai-load.ts'
import type { MetroNetwork } from './shanghai-schema.ts'
import { createStationStyles } from './station-styles.ts'

// 车站卡要的几份资料，用到时才下载，全部在本站。

const PACK_URL = new URL('../../data/stations/cn-shanghai-1.json', import.meta.url).href
const STYLES_URL = new URL('../../data/shanghai/metro-stations.json', import.meta.url).href

const RESEARCH_URL = new URL('../../data/stations/research.json', import.meta.url).href

/** 逐站查来的资料的精简版，由 tools/station-research.ts 生成 */
export interface ResearchPack {
  readonly schema: 'itrain.station-research/1'
  readonly sources: readonly CardSource[]
  /** source 是上面那张表里的第几个 */
  readonly stations: Readonly<Record<string, readonly (Omit<CardFact, 'scope' | 'note' | 'source'> & { readonly scope?: string; readonly note?: string; readonly source: number })[]>>
}
export const unpackResearch = ({ sources, stations }: ResearchPack): WrittenStation[] => Object.entries(stations).map(([id, facts]) => ({
  id, name: null, nameEn: null, lead: null, facts: facts.map(({ scope = null, note = null, source, ...rest }) => ({ ...rest, scope, note, source: sources[source] ?? null })),
}))

async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

/** 全网驾驶已经装好这两份，不会再下载。点名要哪几个，构建时才会把核对用的那些去掉 */
async function readDoors(): Promise<DoorBook> {
  const { doorOf, doorSourceOf, stationFormOf } = await import('./metro-doors.ts')
  const { servicesOf } = await import('./metro-fleet.ts')
  return { doorOf, doorSourceOf, stationFormOf, servicesOf }
}

/** 不给线网就只有三站挑战那三座。查来的资料没读到，只是少显示几项，不挡住卡片 */
export async function loadStationFacts(network: MetroNetwork | null, read: ReadJson = readJson): Promise<StationFacts> {
  // 三站和逐站查来的资料只有上海有。站号里没有城市，别的城不能读
  const hasOwn = isShanghai()
  const [pack, styles, doors, research] = await Promise.all([
    hasOwn ? read(PACK_URL) : null, network ? (hasOwn ? read(STYLES_URL) : cityRaw('metro-stations')) : null, network ? readDoors() : null,
    network && hasOwn ? read(RESEARCH_URL).then((raw) => raw as ResearchPack).catch((error: unknown) => { tellMissing('逐站查来的资料', error, '卡片上先少几项'); return null }) : null, // 内容由 data:check 核对
  ])
  const drawn = styles === null ? null : { factOf: createStationStyles(styles).factOf, checked: (styles as { accessed?: string }).accessed ?? '' } // 格式由 createStationStyles 核对
  return createStationFacts({ whole: network && doors && { network, doors, linked: { interchanges: interchangesNow(), disputes: disputesNow(), sourceOf: transferSourceOf } }, styles: drawn, written: [...(pack === null ? [] : [writtenStations(pack as StationPack)]), ...(research ? [unpackResearch(research)] : [])] }) // 内容由 data:check 核对
}
