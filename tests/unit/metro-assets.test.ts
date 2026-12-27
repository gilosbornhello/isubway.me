import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, type Rolldown } from 'vite'

// 生产构建把开门侧、车辆这两份纯资料单独输出成 JSON，不塞进脚本。源码和本地测试照旧直接引用。

const PACKS = ['metro-doors', 'metro-fleets'] as const
const rawOf = (name: string): string => readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'), ALL = PACKS.map(rawOf).join('')

/** 资料里的长句，不带引号和反斜杠：不管构建把资料写成对象还是整串文字，这些字都原样在 */
function sentencesIn(value: unknown): string[] {
  if (typeof value === 'string') return value.length >= 16 && /[\u4e00-\u9fff]{4}/.test(value) && !/["'`\\\n]/.test(value) ? [value] : []
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(sentencesIn) : []
}
/** 每个大项的开头、中间、结尾各取一句，只取两份里总共出现一次的。只引用其中一项的，也认得出。格式名不算：脚本要拿它核对读回来的是哪一份 */
const piecesOf = (raw: string): string[] => [...new Set(Object.values(JSON.parse(raw) as Record<string, unknown>).flatMap((part) => { const all = sentencesIn(part).filter((one) => ALL.split(one).length === 2); return [all[0], all[all.length >> 1], all.at(-1)].filter((one) => one !== undefined) }))]

test('两份资料原样成了独立文件，脚本里没有它们的内容，首页的脚本也不去读', async () => {
  const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
  const scripts = out.output.flatMap((item) => (item.type === 'chunk' ? [item] : []))
  for (const name of PACKS) {
    const raw = rawOf(name), pieces = piecesOf(raw)
    const file = out.output.find((item) => item.type === 'asset' && new RegExp(`^assets/${name}-[\\w-]+\\.json$`).test(item.fileName))
    assert.ok(file?.type === 'asset', `没有单独输出 ${name}.json`)
    // 逐字节相同：没有改资料，也没有往里藏东西
    assert.equal(Buffer.from(file.source).toString('utf8'), raw)
    assert.ok(pieces.length >= 6, `${name} 只取到 ${pieces.length} 句，不够认`)
    assert.deepEqual(scripts.flatMap(({ code, fileName }) => pieces.filter((piece) => code.includes(piece)).map((piece) => `${fileName}：${piece}`)), [], `${name} 还在脚本里`)
    const users = scripts.filter(({ code }) => code.includes(file.fileName.replace('assets/', '')))
    assert.ok(users.length === 1 && !users[0]?.isEntry, `${name} 应当只由全网驾驶那份脚本读`)
  }
})
