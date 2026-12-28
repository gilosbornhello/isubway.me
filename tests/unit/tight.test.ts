import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { build, type Rolldown } from 'vite'
import { loadNetwork } from '../../src/line/city-network-load.ts'
import { loadShanghaiCity, loadShanghaiCorridor } from '../../src/line/shanghai-load.ts'
import { tileFile } from '../../src/line/street-tiles-load.ts'
import { loosen, TIGHT } from '../../src/line/tight.ts'
import { tighten } from '../../tools/tight.ts'

// 大份资料重新编码再下载：还原回来一个字都不能差，也不能比原来大。

const BIG = ['shanghai/network', 'shanghai/track-round', 'shanghai/road-decks', 'shanghai/corridor', 'shanghai/city', 'shanghai/track-rise', 'shanghai/city-sights', 'shanghai/streets/index', 'lines/cn-shanghai-1/line']
const read = (name: string): string => readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8')
const kb = (text: string): number => gzipSync(text, { level: 9 }).length / 1024
const back = (raw: unknown): string => JSON.stringify(loosen(JSON.parse(tighten(raw))))

test('每一份大资料：还原以后连字段次序都一样，压缩后更小', () => {
  let before = 0, after = 0
  for (const name of BIG) {
    const raw = read(name), out = tighten(JSON.parse(raw))
    assert.equal((JSON.parse(out) as { schema: string }).schema, TIGHT)
    assert.equal(JSON.stringify(loosen(JSON.parse(out))), JSON.stringify(JSON.parse(raw)), name)
    assert.ok(kb(out) < kb(raw), name)
    before += kb(raw); after += kb(out)
  }
  assert.ok(after < before * 0.62, `${before.toFixed(0)} → ${after.toFixed(0)} KB`)
})

test('各种怪样子也还原得回来', () => {
  const wild = Array.from({ length: 300 }, (_, i) => Math.round(Math.sin(i * 7.3) * 10 ** (i % 13)))
  const cases: unknown[] = [
    [], {}, null, '', 0, [0, 0, 0, 0], [1, 2, 3], wild, wild.map((own) => own / 1000), [2 ** 43, -(2 ** 43), 1, 0, -1], [0.1, 0.25, 1e-6, 5], [1e-9, 1, 2, 3], [1e300, 1, 2, 3], [-0, 1, 2, 3].slice(1),
    { rows: Array.from({ length: 9 }, (_, i) => [i, i % 3 ? null : 'a', { b: i }]), ragged: Array.from({ length: 9 }, (_, i) => (i % 2 ? [i, 1] : [i, 1, 'x'])), holes: Array.from({ length: 6 }, (_, i) => (i % 2 ? [i, null] : [i, 1, 2])) },
    { same: Array.from({ length: 8 }, (_, i) => ({ id: `station-${i % 5}`, at: [i, -i, i * 2, 5], more: i % 2 === 0 })), other: ['station-1', 'station-2', 'station-1', 'station-4'], mixed: [{ a: 1 }, { b: 1 }, { a: 1 }, { a: 2 }] },
    { hex: Array.from({ length: 120 }, (_, i) => (i * 2654435761 >>> 0).toString(16).padStart(8, '0')) }, [[[1, 2, 3, 4], [5, 6, 7, 8]], [[1, 2, 3, 4], []]], [true, false, true, false], ['', '', '', ''],
  ]
  for (const raw of cases) assert.equal(back(raw), JSON.stringify(raw))
  assert.throws(() => tighten({ a: '~1' }), /不能有 ~/)
})

test('没有重新编码的照原样交回；编码坏了会说出来', () => {
  const raw = { schema: 'itrain.other/1', a: [1, 2, 3, 4] }
  assert.equal(loosen(raw), raw)
  assert.throws(() => loosen({ schema: TIGHT, ways: [], words: [], bits: '', rest: '~3' }), /编码不对/)
})

/** 加开的线各一份资料，别的地址给 null */
const addedAt = (url: string): string | null => { const name = /\/(maglev|airport)\.json$/.exec(url)?.[1]; return name ? read(`shanghai/${name}`) : null }
test('线网、城市、沿线：不管用哪个读法，读到重新编码的都会还原，照旧核对哈希', async () => {
  for (const [name, load] of [['network', loadNetwork], ['city', loadShanghaiCity], ['corridor', loadShanghaiCorridor]] as const) {
    // 读线网时还要读磁浮和市域机场线那两份，照地址给，不能都给线网
    const raw = read(`shanghai/${name}`), once = (text: string) => (url: string): Promise<unknown> => Promise.resolve(JSON.parse(addedAt(url) ?? text))
    assert.deepEqual(await load(once(tighten(JSON.parse(raw)))), await load(once(raw)))
  }
  const lines = ['maglev', 'airport'].map((name) => (JSON.parse(read(`shanghai/${name}`)) as { line: string }).line), network = await loadNetwork((url) => Promise.resolve(JSON.parse(addedAt(url) ?? tighten(JSON.parse(read('shanghai/network'))))))
  assert.deepEqual(network.lines.slice(-2).map(({ id }) => id), lines, '重新编码的线网里也开得出磁浮和市域机场线')
})

test('正式构建：输出的是重新编码过的，还原以后和仓库里的一样', async () => {
  const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
  const packs = out.output.flatMap((own) => { const raw = own.type === 'asset' && own.fileName.endsWith('.json') ? JSON.parse(Buffer.from(own.source).toString('utf8')) as Record<string, unknown> : null; return raw?.schema === TIGHT ? [JSON.stringify(loosen(raw))] : [] })
  assert.deepEqual(packs.sort(), BIG.map((name) => JSON.stringify(JSON.parse(read(name)))).sort())
})

test('正式构建：重新编码的几份，换出来的地址都带域名，街道的格子照它拼得出', async () => {
  const out = await build({ logLevel: 'silent', build: { write: false } }) as Rolldown.RolldownOutput
  const files = out.output.flatMap((own) => (own.type === 'asset' && own.fileName.endsWith('.json') && (JSON.parse(Buffer.from(own.source).toString('utf8')) as Record<string, unknown>).schema === TIGHT ? [own.fileName] : []))
  const code = out.output.flatMap((own) => (own.type === 'chunk' ? [own.code] : [])).join('\n'), at = 'https://example.test/assets/some.js'
  assert.equal(files.length, BIG.length)
  for (const file of files) {
    const uses = [...code.matchAll(new RegExp(`(new URL\\()?["'\`]/${file.replace(/[.]/g, '\\.')}["'\`](, ?[^()]*import\\.meta\\.url\\)\\.href)?`, 'g'))]
    assert.ok(uses.length > 0, `${file} 没有人用`)
    if (/\/(track-round|sights)-|city-sights/.test(file)) continue // 这两份只拿整个地址去要，不拼别的
    for (const [words, opens, closes] of uses) assert.ok(opens && closes, `${words} 不带域名`)
    assert.equal(new URL(`/${file}`, at).href, `https://example.test/${file}`)
  }
  const index = files.find((file) => file.includes('/streets/')) ?? assert.fail('街道目录')
  assert.equal(new URL(tileFile('t0_0', '0123456789abcdef'), new URL(`/${index}`, at).href).href, `https://example.test/${index.replace(/[^/]*$/, '')}tiles/t0_0-01234567.bin`)
})
