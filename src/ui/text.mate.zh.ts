import { spanOf } from './text.duty.zh.ts'

// 和自己最好那遍比。只说这一趟在哪儿快、在哪儿慢，不评价人。

const gap = (seconds: number, late: string, early: string): string => (Math.round(seconds) === 0 ? '一样' : `${seconds > 0 ? late : early} ${spanOf(seconds)}`)
const nameOf = (score: number | null): string => (score === null ? '上一遍' : '最好那遍')
export const mateText = {
  name: nameOf, choose: '和自己比',
  note: (scores: readonly (number | null)[]) => (scores.some((score) => score !== null) ? '到站告诉你比最好那遍早还是晚' : '到站告诉你比上一遍早还是晚'),
  live: (score: number | null, gapS: number) => `比${nameOf(score)}：${gap(gapS, '晚', '早')}`, lateBy: (gapS: number) => gap(gapS, '晚', '早'),
  title: (score: number | null, day: string) => `和${nameOf(score)}比（${day}${score === null ? '' : `，${Math.round(score)} 分`}）`,
  whole: (gapS: number) => `全程${gap(gapS, '慢', '快')}。`, most: (from: string, to: string, gapS: number) => `差得最多的是 ${from} — ${to}，${gap(gapS, '慢', '快')}。`,
  station: '站', arrive: '到站', stop: '停准', closer: (m: number) => (Math.abs(m) < 0.005 ? '一样' : `${m < 0 ? '近' : '远'} ${Math.abs(m * 100).toFixed(0)} cm`), none: '—',
  better: '这一遍更好，下次就和它比。', kept: '最好那遍还留着，下次还和它比。', first: '这一遍记下了，下次可以和它比。',
  stale: '线路或车辆资料更新过，以前那遍不能比了。这一遍重新记下。',
  full: '记录存满了，这一遍没有记下。以前的成绩、存档和章都在。', swap: (from: string, to: string) => `删掉最久以前的「${from} → ${to}」，记下这一遍`, swapped: '记下了，下次可以和它比。',
} as const
