import type { Blocking, Busy, EventKind, EventMoment, EventOutcome } from '../core/metro-events.ts'

// 路上的事：选线页的「忙不忙」、开车时的提示、到终点的那几行。写法见 text.zh.ts。
// 键名照台面上的写，改了键位由界面换掉。

const metres = (m: number): string => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`)
type Phase<K extends EventKind> = Extract<EventMoment, { kind: K }>['phase']

export const eventText = {
  busy: {
    label: '路上',
    names: { calm: '平常', some: '有点忙', peak: '高峰' } satisfies Record<Busy, string>,
    notes: {
      calm: '一路顺当，没有别的事。',
      some: '路上会遇到一件事。总是按限速开。',
      peak: '路上会遇到两件事。总是按限速开。',
    } satisfies Record<Busy, string>,
    press: (label: string, now: string) => `${label}：${now}。按一下换`,
  },
  names: { ahead: '前车没走远', slow: '临时限速', hold: '扣车', obstruct: '车门夹住东西', crowd: '客流多', fault: '自动运行退出' } satisfies Record<EventKind, string>,
  /** 小牌子上，这条线靠什么知道前车在哪 */
  signal: (name: string, level: string) => `${name}（${level}）`,
  blocking: {
    fixed: '前面空几个分区，就给几档速度。',
    quasi: '只能开到前车所在分区的外面。',
    moving: '跟着前车算，前车走，能开的地方也跟着往前。',
  } satisfies Record<Blocking, string>,
  rule: '游戏约定',
  say: {
    ahead: {
      waiting: (m: number, isStill: boolean) => (isStill && m < 100 ? '前车还没走，停着等一等。它一走，允许速度就会升。' : `前车没走远。允许速度会一级一级降，${metres(m)}内要停得下来。`),
      clearing: () => '前车走了。允许速度升了，就可以跟上去。',
    } satisfies Record<Phase<'ahead'>, (m: number, isStill: boolean) => string>,
    slow: {
      coming: (m: number, kmh: number) => `前方 ${metres(m)} 有一段临时限速 ${kmh}，到之前先减速。`,
      inside: (_: number, kmh: number) => `正在过临时限速 ${kmh}。整列车都出来了再加速。`,
    } satisfies Record<Phase<'slow'>, (m: number, kmh: number) => string>,
    hold: { held: '调度叫这趟车等一下。可以先关门，不要推手柄。', released: '可以发车了。' } satisfies Record<Phase<'hold'>, string>,
    obstruct: { stuck: '车门夹住东西了，门自己又打开。先等乘客拿开，别急着关。', free: '东西拿开了，按 R 再关一次门。' } satisfies Record<Phase<'obstruct'>, string>,
    crowd: { boarding: '这一站人多，要多等几秒。上完了再关门。' } satisfies Record<Phase<'crowd'>, string>,
    fault: { stopping: '自动运行退出了，列车正在停下。', stopped: '自动运行退出了。按“接手”，把车开到下一站。', byHand: '你在开。开到下一站停准、开门，再交还系统。' } satisfies Record<Phase<'fault'>, string>,
  },
  /** 小牌子上的一行 */
  state: {
    ahead: (m: number) => (m > 5 ? `${metres(m)} 内停得住` : '停住，等它走'),
    clearing: '前车走了',
    slow: { coming: (m: number) => `还有 ${metres(m)}`, inside: '正在过' },
    hold: { held: '等命令', released: '可以发车' },
    obstruct: { stuck: '等人拿开', free: '可以关门' },
    crowd: '还在上下客',
    fault: { stopping: '正在停下', stopped: '等你接手', byHand: '你在开' },
  },

  result: {
    title: '路上的事', kept: '重开这一趟，还会在同一处遇到同样的事。',
    where: { station: (name: string) => name, section: (from: string, to: string) => `${from} → ${to}` },
    notMet: '这一趟没有走到。',
    right: '做对了', wrong: (times: number) => `做错 ${times} 次`,
    took: (s: number) => `前后 ${Math.round(s)} 秒`,
    /** 该怎么做 */
    advice: {
      ahead: '跟着允许速度一级一级降，停在前车后面等，升了再走。',
      slow: '到之前就降到限速以下，整列车出来了再加速。',
      hold: '关好门等着，听到可以发车再推手柄。',
      obstruct: '等人把东西拿开，再关一次门。',
      crowd: '等人上完再关门。',
      fault: '接手，看着限速开到下一站，停准后开门。',
    } satisfies Record<EventKind, string>,
    /** 做错了会怎样，也就是这里数的次数 */
    missed: {
      ahead: '超过允许速度，被自动制动拉住。', slow: '超过允许速度，被自动制动拉住。', hold: '没放行就推了手柄。牵引出不来，车不会动。',
      obstruct: '东西还没拿开就关门，门又弹开，或者推了手柄。', crowd: '人没上完就关门，门关不上。', fault: '',
    } satisfies Record<EventKind, string>,
    /** 读屏念的一行 */
    line: (name: string, where: string, how: string) => `${name}，${where}，${how}`,
  } satisfies Record<string, unknown> & { readonly missed: Record<EventOutcome['kind'], string> },
} as const
