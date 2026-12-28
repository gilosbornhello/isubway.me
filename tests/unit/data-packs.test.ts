import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, type Rolldown } from 'vite'
import { loosen, TIGHT } from '../../src/line/tight.ts'

// 供电、站台形式、天气、地标、地标外形也单独输出成资料文件：一个字不改，不占脚本，首页不去读。

const PACKS = ['metro-power', 'metro-forms', 'metro-weather', 'city-sights', 'sight-shapes'] as const
/** 构建时换过写法的只有这几份，还原以后要和源文件去掉排版空格后逐字节相同，字段次序也算。不在名单里的必须原样输出 */
const REWRITTEN: readonly string[] = ['city-sights']
/** 资料里最长的一句中文，还在脚本里就找得到 */
const sentenceOf = (json: string): string => (json.match(/[\u4e00-\u9fff，。、；]{8,}/g) ?? []).reduce((longest, own) => (own.length > longest.length ? own : longest), '')

test('五份资料原样成了独立文件，算在下载总量里，脚本里没有它们的内容', async () => {
  const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
  const scripts = out.output.flatMap((item) => (item.type === 'chunk' ? [item] : []))
  for (const name of PACKS) {
    const source = readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'), sentence = sentenceOf(source)
    const files = out.output.filter((item) => item.type === 'asset' && new RegExp(`^assets/${name === 'city-sights' ? 'sights' : name}-[\\w-]+\\.json$`).test(item.fileName)), [file] = files
    assert.ok(files.length === 1 && file?.type === 'asset', `${name}.json 应当恰好输出一份，放在 assets/ 下，算进公共部分`)
    const sent = Buffer.from(file.source).toString('utf8'), isRewritten = (JSON.parse(sent) as { schema: string }).schema === TIGHT
    assert.equal(isRewritten, REWRITTEN.includes(name), `${name} 换没换写法，和名单对不上`)
    if (isRewritten) assert.equal(JSON.stringify(loosen(JSON.parse(sent))), JSON.stringify(JSON.parse(source)))
    else assert.equal(sent, source)
    if (sentence) assert.deepEqual(scripts.filter(({ code }) => code.includes(sentence)).map(({ fileName }) => fileName), [], `${name} 还在脚本里`)
    const users = scripts.filter(({ code }) => code.includes(file.fileName.replace('assets/', '')))
    assert.ok(users.length === 1 && !users[0]?.isEntry, `${name} 应当只由点了才下载的脚本读`)
  }
})
