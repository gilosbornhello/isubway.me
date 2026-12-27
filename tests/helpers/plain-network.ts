import { readFileSync } from 'node:fs'
import type { CityNetwork, CityPack } from '../../src/line/city-pack.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { readBerths } from '../../tools/shanghai-berths.ts'
import { readCityBerths } from '../../tools/city-berths.ts'
import { buildCityNetwork, type CitySourceFile } from '../../tools/city-network.ts'
import { readCity } from '../../tools/city-packs.ts'
import { readYard, withYard } from '../../tools/city-yard.ts'
import { buildNetwork } from '../../tools/shanghai-network.ts'
import { readCitySources, readCorrections } from '../../tools/shanghai-packs.ts'

// 没有套结构资料之前的线网：核对原始资料的用例照旧对着它，一条断言不用改。
// 套上以后只许多出切开的轨道，由 track-structures.test.ts 核对一字不差。

/** 上海。net 是仓库里的线网，借它不随轨道变的几格 */
export function plainShanghai(net: ShanghaiNetwork): ShanghaiNetwork {
  const { origin } = JSON.parse(readFileSync(new URL('../../data/lines/cn-shanghai-1/alignment.seed.json', import.meta.url), 'utf8')) as Pick<ShanghaiNetwork, 'origin'>, { version, attribution, license, licenseUrl, dataUrl } = net
  return { ...buildNetwork(readCitySources().metro, origin, { version, attribution, license, licenseUrl, dataUrl }, readCorrections(), readBerths()), sampleLink: net.sampleLink, hash: net.hash }
}
export function plainCity(city: string, hash: string): CityNetwork {
  const pack = readCity(city, 'pack') as CityPack
  return { ...withYard(buildCityNetwork(readCity(city, 'source/metro') as CitySourceFile, pack, readCityBerths(city)), readYard(city), pack), hash }
}
