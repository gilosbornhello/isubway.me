// 用法：node --import tsx tools/city-check.ts <城市>
// 只查一座城，规则见 docs/07 第 4 节。不联网、不写盘。npm run data:check 会查全部城市。
import { checkCity } from './city-packs.ts'

const [city] = process.argv.slice(2)
if (!city) throw new Error('要给城市名')
console.log(await checkCity(city))
