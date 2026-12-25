// 用法：node --import tsx tools/shanghai-build.ts
// 只读仓库内事实子集，生成 data/shanghai/ 下的运行时数据包。核对用 shanghai-check.ts。
import { writeFileSync } from 'node:fs'
import { buildPacks, packUrl } from './shanghai-packs.ts'

const { texts } = await buildPacks()
for (const [name, text] of Object.entries(texts)) {
  writeFileSync(packUrl(name), text)
  console.log(`${name}.json ${Buffer.byteLength(text)} 字节`)
}
