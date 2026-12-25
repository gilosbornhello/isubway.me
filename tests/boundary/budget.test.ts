import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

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

// 随机字节几乎压不小，可以准确逼近上限
test('预算内通过，并打印体积', () => {
  const { status, output } = runBudget({ 'index.html': '<p>', 'assets/a.js': randomBytes(340_000) })
  assert.equal(status, 0, output)
  assert.match(output, /脚本.*\/ 350 KB/)
})

test('脚本合计超过 350 KB 失败，不论分几个文件', () => {
  const { status, output } = runBudget({ 'a.js': randomBytes(180_000), 'deep/b.mjs': randomBytes(180_000) })
  assert.equal(status, 1)
  assert.match(output, /脚本超出预算/)
})

test('全部文件超过 8 MB 失败', () => {
  const { status, output } = runBudget({ 'a.js': 'x', 'b.bin': randomBytes(8_010_000) })
  assert.equal(status, 1)
  assert.match(output, /首次下载超出预算/)
})

test('按压缩后计算', () => {
  assert.equal(runBudget({ 'a.js': 'x'.repeat(2_000_000) }).status, 0)
})

test('没有脚本视为构建有误', () => {
  const { status, output } = runBudget({ 'index.html': '<p>' })
  assert.equal(status, 1)
  assert.match(output, /没有找到脚本/)
})
