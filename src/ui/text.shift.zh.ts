import { gapOf, spanOf } from './text.duty.zh.ts'

// 「一个班」的文字。

const NAMES: Readonly<Record<number, string>> = { 1: '短班', 2: '半班', 4: '整班' }
const longOf = (seconds: number): string => { const minutes = Math.round(seconds / 300) * 5, hours = Math.floor(minutes / 60); return `${hours > 0 ? `${hours} 小时` : ''}${minutes % 60 > 0 || hours === 0 ? `${hours > 0 ? ' ' : ''}${minutes % 60} 分` : ''}` }
export const shiftText = {
  begin: '开始上班', length: '这个班多长', leave: '几点上班', replace: '上次没开完的会换掉，再按一次就开始',
  note: '几趟车连着开，中间折返、休息，都按限速开、有得分。间隔照资料里的行车间隔，趟数、休息和时刻都是推定。随时能走，下次接着开。',
  option: (rounds: number, isLoop: boolean, seconds: number | null) => `${NAMES[rounds] ?? ''}：${rounds} ${isLoop ? '圈' : '个来回'}，${seconds === null ? '太晚了，排不下' : `约 ${longOf(seconds)}`}`,
  line: (line: string, at: number, of: number) => `一个班第 ${at}/${of} 趟，${line}`,
  byHand: '这一趟改由你手动开。', nextByHand: '下一趟由你手动开。',
  next: '换端，接下一趟', lap: '接着绕下一圈',
  title: '这个班的成绩单', total: (score: number) => `总分 ${score}`, sofar: (done: number, of: number) => `开到第 ${done} 趟，一共 ${of} 趟`, unscored: '有一趟没有得分，不算总分',
  columns: ['这一趟', '得分', '准点', '平均停准', '折返'], none: '—',
  score: (score: number, isAuto: boolean) => `${isAuto ? '值守 ' : ''}${score} 分`, onTime: (on: number, called: number, isAuto: boolean) => `${isAuto ? '系统开，' : ''}${on}/${called} 站`, mean: (m: number) => `${(m * 100).toFixed(0)} 厘米`,
  turn: (tookS: number, planS: number) => `${spanOf(tookS)}（${tookS > planS ? gapOf(tookS - planS) : '按时'}）`,
  best: (station: string, m: number) => `停得最准的是${station}，差 ${(Math.abs(m) * 100).toFixed(0)} 厘米。`,
  rule: '各趟按站数加权占八成，折返占两成。系统开的一趟，早到晚到不算你的，只看值守：按键慢一次扣 4 分，没事接手一次扣 10 分。自动停车每趟有一站短四五米。都是游戏安排，次数和距离是推定，不是哪条线的故障率。',
} as const
