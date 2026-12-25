import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, type Rolldown } from 'vite'
import { squeezeShaders } from '../../vite.config.ts'

// 给灯光腾地方：街景、大桥、开法这几份纯资料也单独输出，着色器里的注释和缩进不进脚本。资料一个字不改，首页不去读。

const PACKS = ['street-scenes', 'minpu-bridge', 'metro-drive'] as const

test('三份资料原样成了独立文件，不在脚本里，首页脚本不直接读', async () => {
  const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
  const scripts = out.output.flatMap((item) => (item.type === 'chunk' ? [item] : []))
  for (const name of PACKS) {
    const file = out.output.find((item) => item.type === 'asset' && new RegExp(`^assets/${name}-[\\w-]+\\.json$`).test(item.fileName))
    assert.ok(file?.type === 'asset', `没有单独输出 ${name}.json`)
    assert.equal(Buffer.from(file.source).toString('utf8'), readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
    const users = scripts.filter(({ code }) => code.includes(file.fileName.replace('assets/', '')))
    assert.ok(users.length === 1 && !users[0]?.isEntry, `${name} 应当只由点了才下载的脚本读`)
  }
  const shaders = scripts.map(({ code }) => code).join('\n')
  assert.match(shaders, /gl_FragColor/)
  assert.doesNotMatch(shaders, /\n {6,}\S/, '着色器还带着大段缩进')
})

test('只去掉注释和行首空白：代码、网址、字符串里的双斜线都不动', () => {
  const source = "const a = 'https://example.com//x' // 说明\nconst b = `\n    // 只是说明\n    float x = 1.0; // 行尾说明\n    #ifdef A\n      y = 2.0;\n    #endif`\n"
  assert.equal(squeezeShaders(source), "const a = 'https://example.com//x' // 说明\nconst b = `\nfloat x = 1.0;\n#ifdef A\ny = 2.0;\n#endif`\n")
  const kept = "x ? 'c = 1.0; // 远处' : ''\n" // 引号里的一段着色器，截断就编译不过
  assert.equal(squeezeShaders(kept), kept)
})
