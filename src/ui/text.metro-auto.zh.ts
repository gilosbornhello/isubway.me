import type { AutoAsk } from '../core/metro-auto.ts'

// 各线怎么开、驾驶室和自动运行的界面文字。

const spanOf = (seconds: number): string => { const whole = Math.max(1, Math.round(seconds)); return whole < 60 ? `${whole} 秒` : `${Math.floor(whole / 60)} 分${whole % 60 ? ` ${whole % 60} 秒` : ''}` }

export const autoText = {
  title: '平时怎么开', mode: '你来怎么开', manual: '手动驾驶', usual: '照平时的方式开',
  /** 平时就是司机自己开的线，自动开不是平时的样子 */
  standIn: '请系统代开',
  manualNote: '手柄、开关门都由你来。默认就是这样。',
  trains: '开哪种车', basis: '开法和驾驶室依据',
  cab: (cab: string, front: string) => `驾驶室：${cab}。车头：${front}`,
  tagged: (value: string, level: string) => `${value}（${level}）`,
  top: (kmh: number) => `最高 ${kmh} km/h`, topNow: (kmh: number) => `现在最高 ${kmh} km/h`,
  way: (name: string, id: string) => `平时${name} ${id}`,
  /** 车辆资料里只分公开和推定 */
  fleetLevels: { public: '公开', inferred: '推定' },
  screen: { targetSpeed: '目标速度', targetDistance: '目标距离', auto: '自动运行' },

  desk: '自动运行', isAuto: '系统在开', isManual: '你在开', kmh: (kmh: number) => `${kmh} km/h`,
  /** 手柄控制器上的叫法 */
  padKeys: { confirm: '手柄 A', toggle: '手柄 Back' },
  takeOver: '接手', handBack: '交还系统',
  press: { align: '接手', open: '开门', close: '关门', confirm: '确认', depart: '发车', check: '确认', resume: '继续开' } satisfies Record<AutoAsk, string>,
  ask: {
    align: '这次停短了一点。按“接手”，再按住慢速对位挪过去，停准了可以交还。',
    open: '停准了。按“开门”。', close: '上下客好了。按“关门”。', confirm: '门关好了。看一眼，按“确认”。', depart: '都好了。按“发车”，列车自己开。',
    check: '有一扇门提示再看一眼。没事就按“确认”，列车接着走。', resume: '紧急制动停下来了。看清没事，按“继续开”。',
  } satisfies Record<AutoAsk, string>,
  going: (station: string) => `列车自己在开，下一站${station}。想自己开，按“接手”或推一下手柄。`,
  /** 磁浮离站还远时，一步一步说 */
  glide: {
    gaining: (kmh: number) => `列车自己加速，最高开到 ${kmh}。`,
    bend: (kmh: number) => `正在过弯道，这里限速 ${kmh}。`,
    keep: (kmh: number, km: number) => `到 ${kmh} 了，约 ${km} 公里后开始减速。`,
    meeting: '对面来车，走另一条梁。',
    slowing: (station: string, km: number) => `开始减速了，离${station}还有 ${km.toFixed(1)} 公里。`,
  },
  braking: (station: string) => `快到${station}了，列车自己刹车、对准。`,
  opening: '正在开门。', closing: '正在关门。', boarding: '乘客上下车。',
  closesIn: (seconds: number) => `乘客上下车，还停 ${seconds} 秒。`,
  canClose: (seconds: number) => `停站还剩 ${seconds} 秒。想早点走，现在就可以按“关门”。`,
  leaving: '门关好了，马上发车。', aligning: '列车自己慢慢对准。', stopping: '列车正在停下。', recovering: '刚才紧急制动了，过几秒自己接着开。',
  tookOver: '接手了，手柄从现在的位置接着走。', handedBack: '交还系统了。',

  /** 暂停页和到站页最下面那句 */
  noScore: '系统开过的一趟没有手动驾驶成绩，也不动三站任务的记录。',

  /** 到终点时说明谁开的 */
  result: {
    all: {
      GoA2: '这一趟是自动运行：你管车门和发车，中间是系统开的。没有手动驾驶成绩，也不改你上次的曲线。',
      GoA3: '这一趟是自动运行：你管车门，加速和刹车都是系统做的。没有手动驾驶成绩，也不改你上次的曲线。',
      GoA4: '这一趟全程是自动运行，都是系统开的。没有手动驾驶成绩，也不改你上次的曲线。',
    },
    shared: (autoS: number, manualS: number) => `这一趟系统开了 ${spanOf(autoS)}，你开了 ${spanOf(manualS)}。下面的曲线和停准里有系统开的部分，不算手动驾驶成绩，也不改你上次的曲线。`,
  },

  basisTitle: (line: string) => `${line}：怎么开，驾驶室什么样`,
  caveat: '驾驶室和车头都是示意：只照资料分大类，没有描任何一种真车，也没有用标志和涂装。查不到的写推定或未知。',
  rows: { way: '平时', later: '变化', signal: '信号', topKmh: '最高速度', cab: '驾驶室', front: '车头', steps: '你要做的', manual: '手动开', byHand: '真线路上', stand: '短车停靠', dwell: '停站', model: '代表车', cars: '节数', lengthM: '全长', doorsPerCar: '车门' },
  dwell: (ordinary: number, transfer: number, hub: number) => (ordinary === hub ? `每站 ${ordinary} 秒` : transfer === hub ? `普通站 ${ordinary} 秒，换乘站 ${transfer} 秒` : `普通站 ${ordinary} 秒，两条线的换乘站 ${transfer} 秒，更大的站 ${hub} 秒`),
  steps: (steps: readonly string[]) => steps.join('；'),
  value: (key: string, value: string | number): string => (key === 'topKmh' ? `${value} km/h` : key === 'lengthM' ? `${value} m` : key === 'cars' ? `${value} 节` : key === 'doorsPerCar' ? `每节每侧 ${value} 个` : String(value)),
  cite: (note: string, numbers: readonly number[]) => `${note}${note && !/[。；]$/.test(note) ? '。' : ''}来源 ${numbers.join('、')}`,
  others: (name: string) => `也能选：${name}`, sources: '来源', scope: (scope: string) => `适用范围：${scope}`, close: '关闭',
} as const
