// 工具照页面上的线网算。上海就用页面那个 loadNetwork 读，磁浮和机场线都并在里面；自己另并一遍，少一条线，按次序记的资料就全错位。
import { readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { closeLines, withAdded } from '../src/line/added-lines.ts'
import { resetCity, type CityData } from '../src/line/city-facts.ts'
import { loadNetwork } from '../src/line/city-network-load.ts'
import type { MetroNetwork } from '../src/line/shanghai-schema.ts'
import type { TrackRise } from '../src/line/track-rise.ts'
import { readRise } from './city-rise.ts'

const readFileJson = async (url: string): Promise<unknown> => JSON.parse(await readFile(fileURLToPath(url), 'utf8'))
/** 换到这座城，给出页面上那一份线网和画多高的资料。facts 是上海以外的城自己的几份 */
export async function openNetwork(city: string, facts: CityData['files'] = {}): Promise<{ readonly network: MetroNetwork; readonly rise: TrackRise | undefined }> {
  closeLines()
  resetCity(city === 'shanghai' ? null : { id: city, files: facts })
  if (city !== 'shanghai') return { network: JSON.parse(readFileSync(new URL(`../data/${city}/network.json`, import.meta.url), 'utf8')) as MetroNetwork, rise: readRise(city) } // 各城的线网由 city-check.ts 查
  const network = await loadNetwork(readFileJson), rise = readRise(city)
  return { network, rise: rise && withAdded(rise) }
}
