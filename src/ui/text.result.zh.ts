import type { Tip } from './advice.ts'
import type { LimitKnown } from './curve.ts'

// 结算、速度曲线和挑错的中文。总分、奖章、失分原因仍在 text.zh.ts。

const signed = (value: number): string => (value === 0 ? '0' : `${value < 0 ? '−' : '+'}${Math.abs(value)}`)
const metres = (m: number): number => Math.max(1, Math.round(m))
const far = (m: number): string => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2)} km`)
/** 停车误差。不到半厘米写 0.00，不带正负号 */
const errorOf = (m: number): string => { const size = Math.abs(m).toFixed(2); return `${Number(size) === 0 ? '' : m < 0 ? '−' : '+'}${size} m` }

const LEVEL_NAMES = { measured: '实测', public: '公开', inferred: '推定', unknown: '未知' } as const
export type LevelName = keyof typeof LEVEL_NAMES
const CATEGORY_NAMES = { speedLimit: '限速', grade: '坡度', curve: '弯道', signal: '信号', station: '车站', vehicle: '车辆', sound: '声音', other: '其他' } as const
export type CategoryName = keyof typeof CATEGORY_NAMES

export const resultText = {
  /** 七类建议，对应 docs/01 第 5.2 节 */
  tip: (tip: Tip): string => {
    switch (tip.code) {
      case 'over': return `${tip.lateM === null ? `在${tip.station}制动开始得够早，但力度不够。` : `在${tip.station}晚了约 ${metres(tip.lateM)} 米开始制动。`}下次过 350 米标就拉到约 −${tip.percent}%。`
      case 'short': return `${tip.lastM === null ? '最后一段' : `最后 ${metres(tip.lastM)} 米`}制动太多。速度低于 15 km/h 后，松到 −30% 左右。`
      case 'harsh': {
        const where = tip.lastM === null ? '最后几米' : `最后 ${metres(tip.lastM)} 米`
        return tip.percent < -25 ? `${where}把手柄从 ${signed(tip.percent)}% 松到 −25%。` : `${where}把手柄放在 −25% 左右，不要再加。`
      }
      case 'rebraking': return '先定在一个位置，再小幅修正。' // 几次已经写在失分原因里
      case 'overspeed':
        if (tip.station === null) return '前方限速要降时，提前收回牵引。'
        return tip.isDrop
          ? `离${tip.station} ${far(tip.aheadM)} 处限速降到 ${tip.limitKmh}，提前约 ${tip.earlierM} 米收回牵引。`
          : `离${tip.station} ${far(tip.aheadM)} 处限速 ${tip.limitKmh}，车速快到时就收回牵引。`
      case 'late': return tip.seconds === null
        ? `区间最高 ${Math.round(tip.topKmh)} km/h，已经不慢。制动再晚一点、一次停准，就能省下时间。`
        : `区间最高只到 ${Math.round(tip.topKmh)} km/h，还可以多牵引约 ${tip.seconds} 秒。`
      case 'doors': return { early: '等「关门」亮了再关门。', side: '等「停准」绿灯亮了，看清站台在哪边再开门。', moving: '车停稳、「停准」绿灯亮了，再开门。' }[tip.mistake]
    }
  },

  chart: {
    title: '速度曲线',
    now: '本次', before: '上次', limit: '允许速度', limitInferred: '允许速度（推定）', limitPartly: '允许速度（部分推定）',
    /** 画不出红线时要说明 */
    limitMissing: { all: '', some: '有几段限速未知，那里不画红线。', none: '限速未知，不画红线。' } satisfies Record<LimitKnown, string>,
    noBefore: '还没有上一趟的曲线。',
    staleBefore: '线路资料已更新，上次的虚线只供参考。',
    help: '左右键移动游标，Page Up、Page Down 走得快些，Home、End 到两头',
    whole: '整趟', part: '看哪一段', earlier: '前一段', later: '后一段',
    leg: (from: string, to: string) => `${from} → ${to}`,
    /** 游标读数，一格一格显示 */
    reading: {
      place: (fromStartM: number, station: string, aheadM: number) => `${far(fromStartM)} · ${Math.abs(aheadM) < 1 ? `在${station}` : aheadM > 0 ? `离${station} ${far(aheadM)}` : `过${station} ${far(-aheadM)}`}`,
      speed: (kmh: number) => `${Math.round(kmh)} km/h`,
      before: (name: string, kmh: number) => `${name} ${Math.round(kmh)}`,
      limit: (kmh: number | null) => (kmh === null ? '限速未知' : kmh === 0 ? '停车' : `允许 ${kmh}`),
      handle: (handle: number) => `手柄 ${signed(Math.round(handle / 10))}%`,
      missing: '没有开到这里',
    },
    unit: 'km/h',
  },

  stops: {
    title: '停站',
    start: '起点', missed: '没有停准记录',
    error: errorOf,
    summary: (stopped: number, all: number, within: number) => `停了 ${stopped} / ${all} 站，${within} 站误差在 0.25 m 以内`,
    unscored: '这种开法没有评分，只列停准和曲线。',
    legend: '+ 是停过了，− 是没到',
  },

  room: {
    why: (runs: number) => `本机存储已满，这一趟的成绩还没存下。已有的 ${runs} 趟都在。`,
    make: '删掉最旧的，存下这一趟',
    done: (dropped: number) => (dropped > 0 ? `存下了，删掉了最旧的 ${dropped} 趟。` : '存下了。'),
    failed: '还是放不下，已有成绩没有动。可以先导出挑错记录，再删掉几条。',
  },
  station: '车站介绍',

  report: {
    title: '挑错',
    lead: '看到哪里不对，记在这里。只存在这台电脑，不会上传。',
    kind: '哪里不对',
    categories: CATEGORY_NAMES,
    note: '写一句话（可以不写）',
    notePlaceholder: '比如：这里应该是上坡',
    privacy: '不要写名字、学校和电话。',
    levels: LEVEL_NAMES,
    evidence: (category: CategoryName, value: string | undefined, level: LevelName) => `${CATEGORY_NAMES[category]}${value === undefined ? '' : ` ${value}`} · ${LEVEL_NAMES[level]}`,
    /** 选了类别就说清这项资料可不可信 */
    trust: (category: CategoryName, level: LevelName | null): string => {
      if (level === null) return '写下你看到的和你觉得应该是什么样。'
      const name = CATEGORY_NAMES[category]
      return { measured: `这里的${name}有实测资料。`, public: `这里的${name}有公开资料，不等于运营方确认。`, inferred: `这里的${name}是推定的，还没有查到资料。`, unknown: `这里的${name}还没有资料。` }[level]
    },
    where: (line: string, route: string | null) => (route ? `${line} ${route}` : line),
    at: (time: string, station: string, aheadM: number, kmh: number) => `行车 ${time} · ${Math.abs(aheadM) < 1 ? `在${station}` : aheadM > 0 ? `离${station} ${far(aheadM)}` : `过${station} ${far(-aheadM)}`} · ${Math.round(kmh)} km/h`,
    mileage: (x: number) => `里程 ${Math.round(x)} m`,
    shot: '画面截图', noShot: '这次没有截到画面',
    save: '记下来', cancel: '不记了',
    full: '本机存储已满，这一条还没存下，已有的成绩和记录都在。可以不带截图再存，或者先导出、删掉几条旧的。',
    unavailable: '浏览器不让本页存数据，这一条没有存下。',
    withoutShot: '不带截图再存',
    see: (count: number) => `已记的 ${count} 条`,

    listTitle: '挑错记录',
    empty: '还没有记过。开车时按 M 或点旗子。',
    export: '导出 JSON', fileName: 'itrain-reports.json',
    remove: '删除', removeAll: '全部删除', confirm: '再按一次就删掉',
    removed: '删掉了。', notRemoved: '没有删成，浏览器不让本页存数据。',
    close: '关闭',
    noNote: '没有写说明',
  },
} as const
