import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// 有构建清单时：首次下载的脚本和点开才载入的分开计，各有上限。

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

function runBudget(files: Record<string, Buffer | string>, manifest: unknown) {
  const dir = mkdtempSync(join(tmpdir(), 'itrain-budget-'))
  try {
    for (const [name, content] of Object.entries({ ...files, '.vite/manifest.json': JSON.stringify(manifest) })) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), content)
    }
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'tools/budget.ts', dir], { cwd: repoRoot, encoding: 'utf8' })
    return { status: run.status, output: run.stdout + run.stderr }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const MANIFEST = {
  'index.html': { file: 'a/index.js', isEntry: true, imports: ['_shared.js'], dynamicImports: ['src/cab.ts'] },
  '_shared.js': { file: 'a/shared.js' },
  'src/cab.ts': { file: 'a/cab.js', isDynamicEntry: true, imports: ['_shared.js'] },
}

test('点开才载入的不占首次的 350 KB，两样都打印', () => {
  const { status, output } = runBudget({ 'a/index.js': randomBytes(100_000), 'a/shared.js': randomBytes(100_000), 'a/cab.js': randomBytes(300_000) }, MANIFEST)
  assert.equal(status, 0, output)
  assert.match(output, /首次脚本 200\.\d \/ 350 KB/)
  assert.match(output, /按需脚本 300\.\d KB，全部脚本合计 500\.\d \/ 700 KB/)
  assert.match(output, /按需 +300\.\d KB +a\/cab\.js/)
})

test('入口直接引用的共用块算首次，加起来超了就失败', () => {
  const { status, output } = runBudget({ 'a/index.js': randomBytes(180_000), 'a/shared.js': randomBytes(180_000), 'a/cab.js': 'x' }, MANIFEST)
  assert.equal(status, 1)
  assert.match(output, /^脚本超出预算$/m)
})

test('全部脚本合计超过 700 KB 失败', () => {
  const { status, output } = runBudget({ 'a/index.js': randomBytes(100_000), 'a/shared.js': 'x', 'a/cab.js': randomBytes(620_000) }, MANIFEST)
  assert.equal(status, 1)
  assert.match(output, /全部脚本合计超出预算/)
  assert.doesNotMatch(output, /^脚本超出预算$/m)
})

test('清单里没有的脚本按首次计；清单没有入口或缺块就失败，不能当成 0', () => {
  const stray = runBudget({ 'a/index.js': 'x', 'a/shared.js': 'x', 'a/cab.js': 'x', 'stray.js': randomBytes(360_000) }, MANIFEST)
  assert.equal(stray.status, 1)
  assert.match(stray.output, /^脚本超出预算$/m)
  const empty = runBudget({ 'a/index.js': 'x' }, {})
  assert.equal(empty.status, 1)
  assert.match(empty.output, /没有入口/)
  const broken = runBudget({ 'a/index.js': 'x' }, { 'index.html': { file: 'a/index.js', isEntry: true, imports: ['_gone.js'] } })
  assert.equal(broken.status, 1)
  assert.match(broken.output, /缺少 _gone\.js/)
})

test('多一座城：它的入口和资料都是点开才载入，首次一个字节不多', () => {
  const files = { 'a/index.js': randomBytes(100_000), 'a/shared.js': randomBytes(100_000), 'a/cab.js': randomBytes(300_000) }
  const city = { 'assets/shenzhen.js': randomBytes(2_000), 'assets/city/shenzhen/network.json': randomBytes(90_000) }
  const manifest = { ...MANIFEST, 'index.html': { ...MANIFEST['index.html'], dynamicImports: ['src/cab.ts', 'src/line/cities/shenzhen.ts'] }, 'src/line/cities/shenzhen.ts': { file: 'assets/shenzhen.js', isDynamicEntry: true, imports: ['_shared.js'] } }
  const { status, output } = runBudget({ ...files, ...city }, manifest)
  assert.equal(status, 0, output)
  assert.match(output, /首次脚本 200\.\d \/ 350 KB/)
  assert.match(output, /按需脚本 302\.\d KB，全部脚本合计 502\.\d \/ 700 KB/)
  assert.match(output, /城市 shenzhen 90\.\d \/ 5500 KB/)
})
