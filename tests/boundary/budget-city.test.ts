import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

// 下载大小按城市分开算：每座城 ≤5.5 MB，公共部分加任意一座城 ≤8 MB。

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

function runBudget(files: Record<string, Buffer | string>) {
  const dir = mkdtempSync(join(tmpdir(), 'itrain-budget-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), content)
    }
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'tools/budget.ts', dir], { cwd: repoRoot, encoding: 'utf8' })
    return { status: run.status, output: run.stdout + run.stderr }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('两座城加起来超过 8 MB 没关系，玩家一次只开一座', () => {
  const { status, output } = runBudget({ 'assets/a.js': 'x', 'assets/b.bin': randomBytes(2_000_000), 'assets/city/shanghai/streets/a.bin': randomBytes(5_000_000), 'assets/city/shenzhen/streets/a.bin': randomBytes(5_000_000) })
  assert.equal(status, 0, output)
  assert.match(output, /城市 shanghai 500\d\.\d \/ 5500 KB，连公共部分 700\d\.\d \/ 8000 KB/)
  assert.match(output, /城市 shenzhen 500\d\.\d \/ 5500 KB/)
})

test('一座城 5.6 MB 失败，说出是哪一座；分成几个文件也一样', () => {
  const { status, output } = runBudget({ 'a.js': 'x', 'assets/city/shanghai/streets/a.bin': 'x', 'assets/city/shenzhen/streets/a.bin': randomBytes(2_800_000), 'assets/city/shenzhen/streets/tiles/b.bin': randomBytes(2_800_000) })
  assert.equal(status, 1)
  assert.match(output, /^城市 shenzhen 超出 5500 KB$/m)
  assert.doesNotMatch(output, /城市 shanghai 超出/)
  assert.doesNotMatch(output, /首次下载超出预算/)
})

test('公共部分加一座城超过 8 MB 失败', () => {
  const { status, output } = runBudget({ 'a.js': 'x', 'assets/b.bin': randomBytes(3_000_000), 'assets/city/shanghai/streets/a.bin': randomBytes(5_100_000), 'assets/city/shenzhen/streets/a.bin': 'x' })
  assert.equal(status, 1)
  assert.match(output, /^首次下载超出预算（城市 shanghai）$/m)
  assert.doesNotMatch(output, /城市 shenzhen）/)
})

test('认不出是哪座城的算公共部分，不漏算', () => {
  const strays = { 'assets/city/loose.bin': randomBytes(1_700_000), 'assets/shenzhen/a.bin': randomBytes(1_700_000), 'city/shenzhen/a.bin': randomBytes(1_700_000) }
  const { status, output } = runBudget({ 'a.js': 'x', ...strays, 'assets/city/shanghai/streets/a.bin': randomBytes(3_000_000) })
  assert.equal(status, 1)
  assert.match(output, /^首次下载超出预算（城市 shanghai）$/m)
})

test('脚本放进城市目录也照样算脚本', () => {
  const { status, output } = runBudget({ 'a.js': 'x', 'assets/city/shanghai/b.js': randomBytes(360_000) })
  assert.equal(status, 1)
  assert.match(output, /^脚本超出预算$/m)
})

test('一座城的线网、开门这些资料和街道算在一起', () => {
  const { status, output } = runBudget({ 'a.js': 'x', 'assets/city/shenzhen/network-a.json': randomBytes(2_800_000), 'assets/city/shenzhen/streets/a.bin': randomBytes(2_800_000) })
  assert.equal(status, 1)
  assert.match(output, /^城市 shenzhen 超出 5500 KB$/m)
})
