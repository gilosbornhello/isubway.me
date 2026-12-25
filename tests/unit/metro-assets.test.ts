import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { build, type Rolldown } from 'vite'

// 生产构建把开门侧、车辆这两份纯资料单独输出成 JSON，不塞进脚本。源码和本地测试照旧直接引用。

const PACKS = [['metro-doors', 'itrain.shanghai-doors/1'], ['metro-fleets', 'itrain.shanghai-fleets/1']] as const

test('两份资料原样成了独立文件，脚本里没有它们的内容，首页的脚本也不去读', async () => {
  const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
  const scripts = out.output.flatMap((item) => (item.type === 'chunk' ? [item] : []))
  for (const [name, schema] of PACKS) {
    const file = out.output.find((item) => item.type === 'asset' && new RegExp(`^assets/${name}-[\\w-]+\\.json$`).test(item.fileName))
    assert.ok(file?.type === 'asset', `没有单独输出 ${name}.json`)
    // 逐字节相同：没有改资料，也没有往里藏东西
    assert.equal(Buffer.from(file.source).toString('utf8'), readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8'))
    assert.deepEqual(scripts.filter(({ code }) => code.includes(schema)).map(({ fileName }) => fileName), [], `${name} 还在脚本里`)
    const users = scripts.filter(({ code }) => code.includes(file.fileName.replace('assets/', '')))
    assert.ok(users.length === 1 && !users[0]?.isEntry, `${name} 应当只由全网驾驶那份脚本读`)
  }
})
