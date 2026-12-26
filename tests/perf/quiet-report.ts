import type { Spread } from './meter.ts'

// 安静时段那一次跑完以后怎么下结论。只看记录，不碰浏览器，好单独测。

export interface Timed { readonly name: string; readonly workMs: Spread; readonly gapMs: Spread; readonly draws: number; readonly triangles: number }
/** 三个用例各写各的记录，这里只取都有的几样 */
export interface Round { readonly file: string; readonly isCalm: boolean; readonly rows: readonly Timed[]; readonly operable: readonly { readonly line: string; readonly ms: number }[]; readonly gpuBefore: number | null; readonly gpuAfter: number | null }
export interface Outcome { readonly isTrial: boolean; /** 从头到尾都是安静时段 */ readonly isQuiet: boolean; readonly codes: readonly number[]; readonly expectedRounds: number; readonly rounds: readonly Round[] }

/** 帧时间能不能当结论，能的话过没过。机况不合格时一律作废，数字再好看也不写通过 */
export function verdictOf({ isTrial, isQuiet, codes, expectedRounds, rounds }: Outcome): string {
  if (isTrial) return '试跑，不是结论'
  if (!isQuiet) return '作废：不是全程都在安静时段'
  if (rounds.length !== expectedRounds) return `未完成：该有 ${expectedRounds} 轮，只有 ${rounds.length} 轮`
  const busy = rounds.filter(({ isCalm }) => !isCalm)
  if (busy.length > 0) return `作废：${busy.map(({ file }) => file).join('、')} 前后显卡有别的重活`
  return codes.length > 0 && codes.every((code) => code === 0) ? 'M5 Pro 通过，M4 未测' : '没过，见各用例日志'
}

const show = ({ p50, p95, p99, max }: Spread) => [p50, p95, p99, max].map((ms) => ms.toFixed(2)).join('/')
export function reportOf(outcome: Outcome): string {
  const { rounds } = outcome
  return [
    `# ${verdictOf(outcome)}`, '',
    '| 记录 | 片段 | 整帧 50/95/99/最大 ms | 间隔 50/95/99/最大 ms | 绘制 | 三角形 | 显卡占用 前→后 |', '|---|---|---|---|---|---|---|',
    ...rounds.flatMap(({ file, rows, gpuBefore, gpuAfter }) => rows.map((row) => `| ${file} | ${row.name} | ${show(row.workMs)} | ${show(row.gapMs)} | ${row.draws} | ${row.triangles} | ${gpuBefore ?? '?'}%→${gpuAfter ?? '?'}% |`)), '',
    '| 记录 | 线 | 点一下到能操作 ms | 显卡占用 前→后 |', '|---|---|---|---|',
    ...rounds.flatMap(({ file, operable, gpuBefore, gpuAfter }) => operable.map(({ line, ms }) => `| ${file} | ${line} | ${ms.toFixed(0)} | ${gpuBefore ?? '?'}%→${gpuAfter ?? '?'}% |`)), '',
  ].join('\n')
}
