import { readJson, readPack, type ReadJson } from './city-entry.ts'
import { openLine, type AddedLine } from './added-lines.ts'
import { openedCity, openedCredit } from './opened-city.ts'
import { splitGroups, splitsNow } from './metro-transfers.ts'
import { loadShanghaiNetwork, SHANGHAI_DATA } from './shanghai-load.ts'
import type { MetroNetwork, ShanghaiCity, ShanghaiCorridor } from './shanghai-schema.ts'
import { validateNetwork } from './shanghai-validate.ts'

// 现在开的城的线网。上海照旧走 shanghai-load.ts，读完再把要出站换乘的同名站拆开。

// 地址写成字面量，Vite 才当独立文件输出
const MAGLEV_URL = new URL('../../data/shanghai/maglev.json', import.meta.url).href, AIRPORT_URL = new URL('../../data/shanghai/airport.json', import.meta.url).href

export async function loadNetwork(read: ReadJson = readJson): Promise<MetroNetwork> {
  const own = openedCity()
  if (!own) {
    const more = (url: string, name: string): Promise<AddedLine> => read(url).then((raw) => raw as AddedLine, (cause: unknown) => { throw new Error(`${name}资料没有读到：${String(cause)}`, { cause }) }) // 格式和每个数由 maglev-data、airport-data 两份用例查
    const [network, maglev, airport] = await Promise.all([loadShanghaiNetwork(read), more(MAGLEV_URL, '磁浮线'), more(AIRPORT_URL, '市域机场线')])
    return openLine(openLine(splitGroups(network, splitsNow()), maglev), airport)
  }
  const raw = await readPack(own, 'network', own.entry.network, read), { counts, attribution } = own.manifest
  const problems = validateNetwork(raw, { counts, attribution })
  if (problems.length > 0) throw new Error(`${own.entry.id} 的线网不合格：\n${problems.slice(0, 20).map(({ rule, path, message }) => `[${rule}] ${path}：${message}`).join('\n')}`)
  return raw as MetroNetwork // 上面已逐项核对结构
}

/** 给界面显示的署名、许可和下载入口，见 shanghai-load.ts 的 SHANGHAI_DATA */
export function dataCredit(): typeof SHANGHAI_DATA & Partial<Pick<ReturnType<typeof openedCredit>, 'more'>> {
  const own = openedCity()
  return own ? openedCredit(own) : SHANGHAI_DATA
}

/** 没有江河、海岸、公园和地标资料的城：一片平地。不拿上海的顶上，也不编 */
export function bareGround({ version, attribution, license, licenseUrl, dataUrl, origin }: MetroNetwork): { readonly city: ShanghaiCity; readonly corridor: ShanghaiCorridor } {
  const head = { version, attribution, license, licenseUrl, dataUrl, origin, sources: {}, hash: '', coverage: [] }
  return {
    city: { schema: 'itrain.shanghai-city/1', ...head, toleranceM: { river: 0, coast: 0, road: 0, park: 0 }, rivers: [], coast: [], expressways: [], parks: [], landmarks: [] },
    corridor: {
      schema: 'itrain.shanghai-corridor/1', ...head, toleranceM: 0, buildingBounds: { westM: 0, southM: 0, eastM: 0, northM: 0 }, roads: [], parks: [], water: [],
      buildings: { fields: [], kinds: [], typicalLevels: [], storeyM: 3, names: {}, rows: [], note: '' },
    },
  }
}
