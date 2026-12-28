import type { MetroAtcState } from '../core/metro-atc.ts'
import { isShanghai } from '../line/city-facts.ts'
import { lineCount } from '../line/metro-rides.ts'

// 全网限速的文字，写法见 text.zh.ts。

const metres = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`)

export const limitText = {
  choose: '手动时怎么开',
  /** 照平时的方式开时，上面两种不能选的原因 */
  autoOnly: () => (isShanghai() ? '选“手动驾驶”才能改。系统总是守限速。' : '只有“手动驾驶”能选。现在是照平时的方式开，系统总是守限速，不评分。'),
  /** 照平时的方式开时，限速牌最下面那行 */
  autoModes: { auto: '系统守着限速', taken: '你在开，超速会自动制动' },
  modes: {
    easy: { name: '轻松开', note: '只显示限速，超了也不管，不评分。' },
    limits: { name: '按限速开', note: '超速会自动制动，到终点有成绩。' },
  },
  get source() { return `限速按弯道推定，不是各线真实限速。超速防护 ${lineCount()}用同一套游戏规则，不代表各线真实的信号制式。` },
  /** 磁浮的限速有公开的，不能说全是推定 */
  glideSource: (openKmh: number, bendKmh: number) => `限速 ${openKmh} 是公开的，出自运营方时刻表；弯道 ${bendKmh} 按半径推定。超速防护是各线同一套游戏规则，不代表真实的信号制式。`,
  /** 市域机场线：哪几个数是一手、二手、推定，照资料分开写 */
  mixedSource: (first: string, second: string, bend: string) => `限速 ${first} 是公开的，出自运营方；站台区和侧线 ${second} 是二手资料；弯道 ${bend} 按半径推定。超速防护是各线同一套游戏规则，不代表真实的信号制式。`,
  label: '限速', inferred: '推定', cited: '公开资料', secondary: '二手资料', unknown: '未知',
  sign: (kmh: string, level: string) => `当前限速 ${kmh}，${level}`,
  drop: (m: number, kmh: number) => `前方 ${metres(m)} 降到 ${kmh}`,
  rise: (m: number, kmh: number) => `再走 ${metres(m)} 升到 ${kmh}`,
  steady: '前方 2 km 内不变', stopHere: '前面还不能走', toEnd: '到这趟终点不变', arrived: '已到终点',
  /** 开进一段比别处慢的路，说明为什么 */
  why: (kmh: number, reason: string, isSecondary: boolean) => `这一段限速 ${kmh}：${reason}。${isSecondary ? '速度是二手资料，两头位置是推定。' : ''}`,
  say: {
    service: (kmh: number) => `超过 ${kmh} km/h，正在自动制动。按 X 回零。`,
    emergency: '速度没降下来，紧急制动，等车停稳。',
    neutral: '降到限速以下了。先按 X 回零，再按住 W 牵引。',
    brake: (m: number, kmh: number, percent: number) => `前方 ${metres(m)} 限速 ${kmh}。按住 S，拉到约 −${percent}%。`,
    ahead: (m: number, kmh: number) => `前方 ${metres(m)} 限速 ${kmh}，到之前先减速。`,
    hold: (kmh: number) => `正在为前方限速 ${kmh} 减速，稳住。`,
    over: (kmh: number) => `超过限速 ${kmh} 了，接着减速。`,
    near: (kmh: number) => `快到限速 ${kmh} 了。按 X 收回牵引。`,
  } satisfies Record<Exclude<MetroAtcState['intervention'], 'none'> | 'neutral' | 'brake' | 'ahead' | 'hold' | 'over' | 'near', unknown>,
  /** 暂停页和到站页最下面那一行。轻松开仍说不计成绩 */
  scoredNote: '「按限速开」的成绩只留最好的一遍，和自己比用，不动三站任务的记录。准点按理想驾驶推算的参考时分算，是推定，不是时刻表。',
} as const
