import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'

const TOOL = new URL('../../deploy/package.mjs', import.meta.url).pathname
function site(files: Readonly<Record<string, string>>): { from: string; to: string } {
  const root = mkdtempSync(join(tmpdir(), 'isubway-package-')), from = join(root, 'dist')
  for (const dir of ['assets', '.vite']) mkdirSync(join(from, dir), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(from, name), text)
  return { from, to: join(root, 'out') }
}
const GOOD = { 'index.html': '<p>首页</p>', 'assets/index-AbCd_-12.js': 'run()', 'assets/index-AbCd_-12.js.map': '{}', '.vite/manifest.json': '{}' }
const pack = ({ from, to }: { from: string; to: string }): string => execFileSync('node', [TOOL, from, to], { encoding: 'utf8' }).trim().split('\n').at(-1) ?? ''

test('发布目录：文本都有 .gz，不带构建清单和 source map，校验和对得上，同样的内容同样的名字', () => {
  const place = site(GOOD), release = pack(place)
  assert.match(release, /\/rel-[0-9a-f]{12}$/)
  const names = readdirSync(join(release, 'site'), { recursive: true, encoding: 'utf8' }).sort()
  assert.deepEqual(names, ['LICENSES.txt', 'LICENSES.txt.gz', 'assets', 'assets/index-AbCd_-12.js', 'assets/index-AbCd_-12.js.gz', 'index.html', 'index.html.gz'])
  assert.equal(gunzipSync(readFileSync(join(release, 'site/index.html.gz'))).toString(), GOOD['index.html'])
  const sums = readFileSync(join(release, 'SHA256SUMS'), 'utf8').trim().split('\n')
  assert.equal(sums.length, 6)
  for (const line of sums) {
    const [sum = '', name = ''] = line.split('  ')
    assert.equal(createHash('sha256').update(readFileSync(join(release, name))).digest('hex'), sum, name)
  }
  assert.equal(pack(place), release)
  assert.notEqual(pack(site({ ...GOOD, 'index.html': '<p>新首页</p>' })).split('/').at(-1), release.split('/').at(-1))
})

test('名字里没有内容哈希的文件会缓存错，停下来说明', () => {
  const { status, stderr } = spawnSync('node', [TOOL, ...Object.values(site({ ...GOOD, 'assets/logo.svg': '<svg/>' }))], { encoding: 'utf8' })
  assert.notEqual(status, 0)
  assert.match(stderr, /assets\/logo\.svg/)
})
