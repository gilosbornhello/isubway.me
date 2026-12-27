// 用法：node --import tsx tools/city-build.ts <城市>
// 重建 data/<城市>/ 下由工具写的三份：network、metro-limits、manifest；pack.json 登记了站名不同的换乘的，再写 metro-transfers。有 metro-fixes.json 的城，先把开门侧和站台形式更正好。
import { writeFileSync } from 'node:fs'
import { applyFixes } from './city-doors.ts'
import { cityUrl } from './city-network.ts'
import { BUILT, buildCity, TRANSFERS } from './city-packs.ts'

const [city] = process.argv.slice(2)
if (!city) throw new Error('要给城市名')
applyFixes(city)
const texts = await buildCity(city)
for (const name of [...BUILT, TRANSFERS] as const) {
  const text = texts[name]
  if (text === undefined) continue
  writeFileSync(cityUrl(city, `${name}.json`), text)
  console.log(`${name}.json ${Buffer.byteLength(text)} 字节`)
}
