import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Calm } from './weather.ts'
import { reportOf, verdictOf, type Outcome, type Round, type Timed } from './quiet-report.ts'

// 安静时段一次测完所有要看时间的：点一条线到能操作、三站三段、全网六段，各三遍。在工作树根目录里：
// 先把环境变量 ITRAIN_SCRATCH 设成放锁和记录的目录。
//   node --import tsx tests/perf/quiet.ts          要先有 locks/quiet，由监督者建；没有就不跑
//   node --import tsx tests/perf/quiet.ts --try    只试脚本：每个用例跑头一遍，全网只跑全城一段
// 自己先构建，再按文件交给 browser-run 排队。记录和汇总.md 写到 evidence/quiet/<时刻>/，不覆盖以前的。

const ROOT = process.env['ITRAIN_SCRATCH'] ?? 'scratch', QUIET = `${ROOT}/locks/quiet`
const FILES = ['net-load', 'budget', 'net-budget'].map((name) => `tests/perf/${name}.test.ts`)
/** 开线三遍、三站三趟、全网六段三趟 */
const FULL_ROUNDS = 3 + 3 + 18, TRIAL_ROUNDS = 3
const isTrial = process.argv.includes('--try'), out = `${ROOT}/evidence/quiet/${new Date().toISOString().replace(/[:.]/g, '-')}${isTrial ? '-试跑' : ''}`

interface Saved { readonly isCalm: boolean; readonly weatherBefore: Calm; readonly weatherAfter: Calm; readonly run: number; readonly start?: { readonly operableMs: number }; readonly rows: readonly (Partial<Timed> & { readonly line?: string; readonly operableMs?: number })[] }
const isTimed = (row: Partial<Timed>): row is Timed => row.workMs !== undefined
function roundsIn(folder: string): Round[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder).filter((file) => file.endsWith('.json') && !file.includes('samples')).sort().map((file) => {
    const { isCalm, weatherBefore, weatherAfter, start, rows } = JSON.parse(readFileSync(`${folder}/${file}`, 'utf8')) as Saved
    const lines = rows.flatMap(({ line, operableMs }) => line !== undefined && operableMs !== undefined ? [{ line, ms: operableMs }] : [])
    return { file: file.replace('.json', ''), isCalm, rows: rows.filter(isTimed), operable: start ? [{ line: '三站', ms: start.operableMs }] : lines, gpuBefore: weatherBefore.gpuMedian, gpuAfter: weatherAfter.gpuMedian }
  })
}

if (!isTrial && !existsSync(QUIET)) { console.error('现在不是安静时段，没有跑。只试脚本用 --try。'); process.exit(2) }
mkdirSync(out, { recursive: true })
const build = spawnSync('npm', ['run', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] })
if (build.status !== 0) { console.error('构建没过，没有跑。'); process.exit(1) }

// 中途撤掉安静时段，后面的数就不算
let isQuiet = existsSync(QUIET)
const watch = setInterval(() => { isQuiet &&= existsSync(QUIET) }, 1000), codes: number[] = []
for (const file of FILES) {
  const only = isTrial ? ['--pattern', '^第 1 (遍|趟：|趟 全城)'] : []
  codes.push(await new Promise<number>((resolve) => {
    spawn(`${ROOT}/bin/browser-run`, ['--minutes', '40', file, ...only], { stdio: 'inherit', env: { ...process.env, OSSTACK_SCRATCH_ROOT: out } }).on('close', (code) => { resolve(code ?? 1) })
  }))
}
clearInterval(watch)
const outcome: Outcome = { isTrial, isQuiet, codes, expectedRounds: isTrial ? TRIAL_ROUNDS : FULL_ROUNDS, rounds: [...roundsIn(`${out}/net`), ...roundsIn(`${out}/perf`)] }
writeFileSync(`${out}/汇总.md`, reportOf(outcome))
console.log(`${verdictOf(outcome)}。${outcome.rounds.length} 轮，汇总在 ${out}/汇总.md`)
process.exit(codes.every((code) => code === 0) ? 0 : 1)
