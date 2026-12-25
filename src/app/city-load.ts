import { loadShanghaiCity, loadShanghaiCorridor, loadShanghaiNetwork } from '../line/shanghai-load.ts'
import type { CityData } from '../world/city.ts'

// 城市那一半的入口。整份脚本和资料都等第一次拉远或打开全网时才读，不拖慢开始驾驶。

export { SHANGHAI_DATA } from '../line/shanghai-load.ts'
export { createAtlasScene } from '../world/atlas.ts'
export { LINE_COLOURS } from '../world/city-lines.ts'
export { createDrivePath } from '../world/exterior-path.ts'
export { createSpots } from '../world/city-spots.ts'
export { createOutdoors, tunnelLidAt, zoomSceneOf } from '../world/city-view.ts'

let loaded: Promise<CityData> | null = null

/** 只读一次，进出多少趟都用同一份。没读到就不留，下次重读 */
export function loadCityData(): Promise<CityData> {
  loaded ??= Promise.all([loadShanghaiNetwork(), loadShanghaiCity(), loadShanghaiCorridor()])
    .then(([network, city, corridor]) => ({ network, city, corridor }))
    .catch((error: unknown) => {
      loaded = null
      throw error
    })
  return loaded
}
