import { test } from 'node:test'
import type { CityPack } from '../../src/line/city-pack.ts'
import { readFiles } from '../../tools/city-packs.ts'
import { cityOf, lineFiles, rideBoth } from '../helpers/city.ts'

// 纽约各车次两个方向自动开完，两遍逐位相同，每站停准，一路不超限速
const files = readFiles('newyork')
for (const line of Object.keys((files.pack as CityPack).lines)) test(`${line} 两个方向都开得完，停得准，两遍一样`, (t) => {
  rideBoth(cityOf(lineFiles(files, line)), (words) => { t.diagnostic(words) })
})
