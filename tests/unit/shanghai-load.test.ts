import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build, type Rolldown } from 'vite'
import { contentHash } from '../../src/line/hash.ts'
import { loadShanghaiCity, loadShanghaiCorridor, loadShanghaiNetwork, SHANGHAI_DATA } from '../../src/line/shanghai-load.ts'
import { validateCity, validateCorridor, validateNetwork } from '../../src/line/shanghai-validate.ts'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const text = (name: string) => readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')
const fromDisk = (url: string) => Promise.resolve(JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as unknown)

test('三个包可以各自单独载入', async () => {
  assert.equal((await loadShanghaiNetwork(fromDisk)).lines.length, 19)
  assert.equal((await loadShanghaiCity(fromDisk)).rivers.length, 2)
  assert.equal((await loadShanghaiCorridor(fromDisk)).buildings.rows.length, 3744)
})

test('读不到、内容被改、版本混用都会说明是哪个文件', async () => {
  await assert.rejects(loadShanghaiNetwork(() => Promise.reject(new Error('404'))), /线网数据没有读到.*404/)
  const edited = JSON.parse(text('city')) as ShanghaiCity
  edited.version = '9.9.9'
  await assert.rejects(loadShanghaiCity(() => Promise.resolve(edited)), /城市数据.*哈希/)
  edited.hash = await contentHash(edited) // 自洽，但不是这一版程序要的那份
  await assert.rejects(loadShanghaiCity(() => Promise.resolve(edited)), /城市数据.*版本/)
})

test('给界面的署名和数据入口齐全，数据文件都在本站', () => {
  assert.equal(SHANGHAI_DATA.attribution, '© OpenStreetMap contributors')
  assert.match(SHANGHAI_DATA.license, /ODbL 1\.0/)
  assert.deepEqual(SHANGHAI_DATA.files.map((f) => f.name), ['network', 'city', 'corridor'])
  for (const { url, bytes } of SHANGHAI_DATA.files) {
    assert.ok(existsSync(fileURLToPath(url)))
    assert.equal(readFileSync(fileURLToPath(url)).length, bytes)
  }
})

const bad: [rule: string, name: string, damage: (net: ShanghaiNetwork) => void][] = [
  ['shape', '格式名不对', (n) => { Object.assign(n, { schema: 'itrain.line/1' }) }],
  ['shape', '轨道数字不成对', (n) => { n.tracks[0]?.points.pop() }],
  ['shape', '缺未知项说明', (n) => { Reflect.deleteProperty(n.unknowns, 'doorSide') }],
  ['attribution', '署名丢失', (n) => { n.attribution = '' }],
  ['provenance', '来源没有登记', (n) => { n.sources = {} }],
  ['provenance', '未知项被填了值', (n) => { Object.assign(n.unknowns.depthM, { value: 12 }) }],
  ['reference', '停靠站不存在', (n) => { Object.assign(n.routes[0]?.stops[3] ?? {}, { station: '1/nowhere' }) }],
  ['reference', '对向交路不存在', (n) => { Object.assign(n.routes[0] ?? {}, { opposite: 'x' }) }],
  ['connectivity', '中间少一段轨道', (n) => { n.routes[0]?.tracks.splice(5, 1) }],
  ['connectivity', '环线没有闭合', (n) => { n.routes.find((r) => r.id === '4-inner')?.tracks.pop() }],
  ['mileage', '站序与里程不符', (n) => { n.routes[0]?.stops.reverse() }],
  ['mileage', '停靠点不在折点上', (n) => { Object.assign(n.routes[0]?.stops[3] ?? {}, { m: 5000.5 }) }],
  ['mileage', '总长不对', (n) => { Object.assign(n.routes[0] ?? {}, { lengthM: 1 }) }],
  ['bounds', '坐标飞出上海', (n) => { const p = n.tracks[0]?.points; if (p) p[0] = 9e8 }],
  ['count', '少一条线', (n) => { n.lines.pop() }],
]
test('线网校验：原样通过', () => assert.deepEqual(validateNetwork(JSON.parse(text('network'))), []))
for (const [rule, name, damage] of bad) {
  test(`线网校验拦下：${name}`, () => {
    const net = JSON.parse(text('network')) as ShanghaiNetwork
    damage(net)
    const rules: string[] = validateNetwork(net).map((p) => p.rule)
    assert.ok(rules.includes(rule), `得到 ${rules.join('、') || '无问题'}`)
  })
}

test('城市与沿线校验：原样通过，坏样例拦下', () => {
  const city = () => JSON.parse(text('city')) as ShanghaiCity, corridor = () => JSON.parse(text('corridor')) as ShanghaiCorridor
  assert.deepEqual([...validateCity(city()), ...validateCorridor(corridor())], [])
  const rulesOf = (problems: { rule: string }[]) => problems.map((p) => p.rule)
  const pearl = city()
  Object.assign(pearl.landmarks.find((l) => l.id === 'oriental-pearl') ?? {}, { at: [0, 0], level: 'unknown' })
  assert.ok(rulesOf(validateCity(pearl)).includes('provenance'), '给未知位置填坐标')
  const river = city()
  river.rivers[0]?.points.pop()
  assert.ok(rulesOf(validateCity(river)).includes('shape'))
  const flat = corridor()
  if (flat.buildings.rows[0]) flat.buildings.rows[0][3] = 0
  assert.ok(rulesOf(validateCorridor(flat)).includes('shape'), '没有宽度的建筑')
  const kind = corridor()
  if (kind.buildings.rows[0]) kind.buildings.rows[0][5] = 99
  assert.ok(rulesOf(validateCorridor(kind)).includes('reference'))
  for (const junk of [null, 1, 'x', [], {}]) {
    for (const validate of [validateNetwork, validateCity, validateCorridor]) assert.ok(validate(junk).length > 0)
  }
})

test('用 Vite 打包：数据是独立文件，不进脚本，压缩后合计不到 500 KB', async () => {
  const entry = '\0shanghai-entry'
  const result = await build({
    root, configFile: false, logLevel: 'silent', build: { write: false, rollupOptions: { input: 'shanghai-entry' } },
    plugins: [{
      name: 'shanghai-entry', resolveId: (id) => (id === 'shanghai-entry' ? entry : null),
      load: (id) => (id === entry ? `import { loadShanghaiNetwork } from ${JSON.stringify(`${root}src/line/shanghai-load.ts`)}\nloadShanghaiNetwork()` : null),
    }],
  }) as Rolldown.RolldownOutput
  const assets = result.output.filter((f) => f.type === 'asset'), scripts = result.output.filter((f) => f.type === 'chunk')
  assert.deepEqual(assets.map((f) => f.fileName.replace(/^assets\/|-.{8}(?=\.json$)/g, '')).sort(), ['city.json', 'corridor.json', 'network.json'])
  const zipped = (list: (string | Uint8Array)[]) => list.reduce((sum, body) => sum + gzipSync(body).length, 0)
  const scriptBytes = zipped(scripts.map((f) => f.code)), dataBytes = zipped(assets.map((f) => f.source))
  console.log(`压缩后：脚本 ${scriptBytes} 字节，数据 ${assets.map((f) => `${f.fileName} ${zipped([f.source])}`).join('、')}`)
  assert.ok(scriptBytes < 20_000 && dataBytes < 500_000, `${scriptBytes} / ${dataBytes}`)
  // 除署名链接外没有外部地址
  const urls = new Set(scripts.flatMap((f) => f.code.match(/https?:\/\/[^"'`\s]+/g) ?? []))
  assert.deepEqual([...urls].filter((u) => !/opendatacommons\.org|openstreetmap\.org\/copyright/.test(u)), [])
})

test('仓库内事实子集可离线重建出逐字节相同的数据包', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', 'tools/shanghai-check.ts'], { cwd: root, encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  assert.match(stdout, /重建逐字节一致/)
})
