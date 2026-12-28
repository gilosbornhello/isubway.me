import type { TurnStepId } from '../core/turnback.ts'

// 按时刻表开、折返、接着开、回看的中文。

const two = (value: number): string => String(value).padStart(2, '0')
/** 几点几分几秒。过了半夜从零点数起 */
export function clockOf(seconds: number): string {
  const whole = Math.floor(seconds + 1e-6), day = ((whole % 86_400) + 86_400) % 86_400
  return `${two(Math.floor(day / 3600))}:${two(Math.floor(day / 60) % 60)}:${two(day % 60)}`
}
export const spanOf = (seconds: number): string => { const whole = Math.round(Math.abs(seconds)); return whole < 60 ? `${whole} 秒` : `${Math.floor(whole / 60)} 分 ${two(whole % 60)} 秒` }
/** 正为晚。不到半秒算正点 */
export const gapOf = (seconds: number): string => (Math.round(seconds) === 0 ? '正点' : `${seconds > 0 ? '晚' : '早'} ${spanOf(seconds)}`)

const STEPS: Readonly<Record<TurnStepId, { readonly does: string; readonly doing: string; readonly done: string }>> = {
  close: { does: '关门', doing: '正在关门', done: '车停稳，门关好' },
  neutral: { does: '手柄回零', doing: '手柄正在回零', done: '手柄在零位' },
  remove: { does: '取下操纵', doing: '正在关掉这一头的驾驶台', done: '这一头已经关掉' },
  walk: { does: '走到另一头', doing: '正从站台走到另一头，时间加快放', done: '走到了' },
  switch: { does: '让系统换端', doing: '系统正在换到另一头，人不用搬', done: '系统换好了方向' },
  activate: { does: '激活这一头', doing: '正在打开这一头的驾驶台', done: '这一头激活了，可以开门上客' },
}

export const dutyText = {
  stamped: (names: readonly string[]) => `${names.join('、')}全线开完，城市护照上盖了章。`,
  begin: '按时刻表开', leave: '发车时刻', leaveOf: (seconds: number) => clockOf(seconds).slice(0, 5),
  basis: '每站几点到、几点开是按限速推算的，不是真实时刻表。',
  strip: '时刻表（推定）', clock: '现在',
  arrive: (station: string, at: number) => `${station} ${clockOf(at)} 到`, depart: (at: number) => `${clockOf(at)} 发车`,
  wait: (seconds: number) => `还有 ${spanOf(Math.ceil(seconds))}`, go: '到点了，发车', late: (seconds: number) => gapOf(seconds),
  tooSoon: (seconds: number) => `没到点就走了，早 ${spanOf(seconds)}。`,
  saved: '已存好，下次从首页接着开。', unsaved: '本机存不下，离开后这一趟接不上。',
  paused: '这一趟已存在本机。离开后，钟也停在这里，不会变成晚点。',
  back: (station: string) => `接回来了：${station}。按「继续」往下开。`, stale: '线路或车辆资料更新过，上次那趟接不上了，从头开。',

  full: {
    why: '本机放满了，这一趟的录像还没存。以前的都在，没有动过。', none: '本机存不下，这一趟的录像没有留下。',
    trip: (from: string, to: string) => `${from} → ${to}`, drop: (trip: string) => `删掉最旧的录像（${trip}），存下这一趟`, done: (trip: string) => `存下了。${trip} 的录像删掉了，曲线还在。`,
  },

  title: '时刻表和运行图', sum: (onTime: number, called: number, mean: number | null) => `${called} 站里 ${onTime} 站准点${mean === null ? '' : `，到站平均差 ${mean.toFixed(1)} 秒`}`,
  rule: '到站和计划差 5 秒内算准点（游戏约定）。计划时刻是推定。',
  columns: { station: '车站', arrive: '计划到', arrived: '实际到', gap: '到站', depart: '计划开', departed: '实际开', error: '停准' },
  none: '—', skipped: '没停', plan: '计划', actual: '实际', diagram: '运行图：横着是时间，竖着是车站', early: (count: number) => `有 ${count} 站没到点就发车。`,
  legOf: (i: number) => `第 ${i + 1} 程`,

  turn: {
    offer: '折返，往回开', or: '「折返」是换一头，接着往回开。「反方向开」是从这一站另开一趟。', lap: '接着绕下一圈', title: (station: string) => `${station}折返`,
    steps: STEPS, note: '示意，实际折返位置未知。这里在站台上换端；走路和操作的用时是推定。',
    system: '这条线平时无人驾驶，由系统换端。', depart: (at: number, station: string) => `往回开的计划：${clockOf(at)} 从${station}发车`,
    go: '开始往回开', leave: '先到这里，返回首页',
  },
  replay: {
    open: '回看这一趟', title: '回看', missing: '这一趟没有留下录像，只能看曲线。', stale: '线路或车辆资料更新过，那时的录像对不上，不能回看。', failed: '录像没有读到。',
    play: '播放', pause: '停住', close: '关掉回看', time: '看到第几秒', rate: (rate: number) => `${rate} 倍`, rateLabel: '快慢',
    views: { cab: '驾驶室', outside: '车外', platform: '站台' }, viewLabel: '从哪里看', at: (now: string, end: string) => `${now} / ${end}`,
  },
  resume: { open: '接着开', note: (line: string, from: string, to: string, station: string, isAt: boolean, late: string) => `${line} ${from} → ${to}，${isAt ? '停在' : '正开往'}${station}，${late}` },
} as const
