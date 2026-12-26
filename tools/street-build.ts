// 用法：OSM_CACHE=<放提取包的目录> node --import tsx tools/street-build.ts data/shanghai/streets/source.json
// 由提取包生成一座城的街道格子、目录、清理名单和覆盖表。同样的提取包和配置得到逐字节相同的文件。
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildCity } from './street-city.ts'

const [configPath] = process.argv.slice(2), cache = process.env['OSM_CACHE']
if (!configPath || !cache) throw new Error('要给出城市配置文件，并用 OSM_CACHE 指明提取包放在哪里')
const { dir, files, report } = await buildCity(configPath, cache)
rmSync(join(dir, 'tiles'), { recursive: true, force: true })
mkdirSync(join(dir, 'tiles'), { recursive: true })
for (const [name, data] of files) writeFileSync(join(dir, name), data)
console.log(report)
console.log(`写好 ${readdirSync(join(dir, 'tiles')).length} 格`)
