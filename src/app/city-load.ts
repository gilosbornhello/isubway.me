import type { CityEntry } from '../line/city-entry.ts'
import { cityRaw } from '../line/city-facts.ts'
import type { CityTrees } from '../line/city-trees.ts'
import type { PartStyle, StreetStyle } from '../line/street-style.ts'
import { loadTrackRise, type TrackRise } from '../line/track-rise.ts'
import { openedCity } from '../line/opened-city.ts'
import { bareGround, loadNetwork } from '../line/city-network-load.ts'
import { loadShanghaiCity, loadShanghaiCorridor } from '../line/shanghai-load.ts'
import { loadPierPlan } from '../line/pier-plan.ts'
import { loadRoadDecks } from '../line/road-decks.ts'
import { spanDecks } from '../line/span-bridges.ts'
import { loadStreetTiles, streetSourceAt } from '../line/street-tiles-load.ts'
import type { CityData } from '../world/city.ts'
import { dressCity } from '../world/city-style.ts'
import { layBridges } from '../world/bridge-style.ts'
import { layGround } from '../world/ground-style.ts'
import { plantCity } from '../world/green-species.ts'

// 城市那一半的入口。整份脚本和资料都等第一次拉远或打开全网时才读，不拖慢开始驾驶。

export { dataCredit } from '../line/city-network-load.ts'
export { createAtlasScene } from '../world/atlas.ts'
export { LINE_COLOURS } from '../world/city-lines.ts'
export { createDrivePath } from '../world/exterior-path.ts'
export { createSpots } from '../world/city-spots.ts'
export { createOutdoors, tunnelLidAt, zoomSceneOf } from '../world/city-view.ts'

/** 别的城目前只有线网、街道和树种，其余是平地加示意街区 */
async function loadOwn({ streets: streetsUrl, piers: piersUrl }: CityEntry, roadSide: 'left' | undefined): Promise<CityData> {
  const [network, streets, piers] = await Promise.all([loadNetwork(), streetsUrl === undefined ? null : loadStreetTiles(streetSourceAt(streetsUrl)).catch(() => null), piersUrl === undefined ? null : loadPierPlan(piersUrl).catch(() => null)])
  plantCity(cityRaw('city-trees') as CityTrees | undefined ?? null) // 格式由 city-trees.test.ts 查；没给的照上海的种
  const style = cityRaw('street-style') as StreetStyle | PartStyle | undefined ?? null
  dressCity(style, roadSide)
  layBridges(style && 'bridges' in style ? style.bridges : undefined, network, piers) // 格式由 street-style.test.ts 查；没给的照上海的画
  layGround(style?.ground ?? null)
  const rise = cityRaw('track-rise') as TrackRise | undefined // 格式由 track-rise.test.ts 查；没给的照原来的画法
  return { network, ...bareGround(network), streets, decks: spanDecks(), piers, ...(rise && { rise }) }
}

let loaded: Promise<CityData> | null = null

/** 只读一次，进出多少趟都用同一份。没读到就不留，下次重读 */
export function loadCityData(): Promise<CityData> {
  const own = openedCity()
  loaded ??= (own ? loadOwn(own.entry, own.manifest.roadSide) : Promise.all([loadNetwork(), loadShanghaiCity(), loadShanghaiCorridor(), loadStreetTiles().catch(() => null), loadRoadDecks().catch(() => null), loadPierPlan().catch(() => null), loadTrackRise().catch(() => null)]) // 真实街道读不到不耽误开车，退回示意
    .then(([network, city, corridor, streets, decks, piers, rise]) => ({ network, city, corridor, streets, decks, piers, ...(rise && { rise }) })))
    .catch((error: unknown) => {
      loaded = null
      throw error
    })
  return loaded
}
