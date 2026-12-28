import type { AdviceCode, DrillId, Miss } from '../core/metro-drill.ts'
import { isShanghai } from '../line/city-facts.ts'
import type { WayId } from '../line/metro-cabs.ts'

// 练习和值守的文字，写法见 text.zh.ts。

const signed = (m: number): string => (Math.abs(m) < 0.005 ? '正好' : `${m > 0 ? '过了' : '差'} ${Math.abs(m).toFixed(Math.abs(m) < 10 ? 2 : 0)} m`)
const units: Readonly<Record<DrillId, (score: number) => string>> = {
  align: (m) => `平均差 ${m.toFixed(2)} m`, blind: (m) => `平均差 ${m.toFixed(2)} m`, eco: (kwh) => `${kwh.toFixed(2)} 度`, smooth: (rough) => `颠簸 ${rough.toFixed(2)}`, ontime: (s) => `差 ${s.toFixed(1)} 秒`,
}

export const practiceText = {
  title: '练习和值守', note: '短短一段，专练一样；或者看着自动开的车跑一趟。', exit: '回首页', shift: '上一个班',
  drills: '专项练习', duty: '值守', where: '在哪条线', minutes: (from: number, to: number) => `约 ${from === to ? from : `${from}–${to}`} 分钟`,
  leg: (line: string, from: string, to: string, km: number) => `${line}：${from} → ${to}，${km} 公里`,
  go: (name: string) => `开始：${name}`,
  best: (words: string) => `最好：${words}`, noBest: '还没有成绩',
  names: { align: '连续对标十次', blind: '不看距离对标', eco: '最省电', smooth: '最平稳', ontime: '按时到站' } satisfies Record<DrillId, string>,
  about: {
    align: '从站前两百米左右开进来，停准。连着十次，看平均差多少。',
    blind: '离站多远不显示，只看站台。连着五次。',
    eco: '开完一段，看用了几度电。到得太晚不算。',
    smooth: '开完一段，加速、刹车变得越少越稳。到得太晚不算。',
    ontime: '按给的时间到站，差几秒算几秒。前后 5 秒内算准。',
  } satisfies Record<DrillId, string>,
  time: { align: [4, 5], blind: [2, 3], eco: [2, 3], smooth: [2, 3], ontime: [2, 3] } satisfies Record<DrillId, readonly [number, number]>,
  score: units,

  /** 开着的时候，限速牌下面的小牌子 */
  card: {
    tries: (now: number, all: number) => `第 ${now} 次，共 ${all} 次`, last: (m: number | null) => (m === null ? '上次停偏太多' : `上次${signed(m)}`), first: '稳稳停准',
    eco: (kwh: number) => `已用 ${kwh.toFixed(2)} 度`, smooth: (rough: number) => `颠簸 ${rough.toFixed(2)}`, ontime: (s: number) => (s >= 0 ? `还剩 ${Math.ceil(s)} 秒` : `晚了 ${Math.ceil(-s)} 秒`),
    /** 照现在的车速一直开，到站早几秒 */
    ahead: (s: number) => `，照这样开${Math.abs(s) < 3 ? '正好' : `约${s > 0 ? '早' : '晚'} ${Math.abs(s)} 秒`}`,
    limit: (runS: number, mostS: number) => `走了 ${Math.floor(runS)} 秒，最多 ${Math.floor(mostS)} 秒`, plan: (s: number) => `计划 ${s} 秒`,
  },
  say: {
    align: (tries: string) => `${tries}。${isShanghai() ? '按住 S 轻轻刹，快到时慢慢松' : '看着站台收制动'}，一次停准。`,
    blind: (tries: string) => `${tries}。距离不显示，看着站台头刹车。`,
    stopped: (m: number | null) => (m === null ? '停偏太多了。马上再来。' : `${signed(m)}。马上再来。`),
    begin: { eco: '按住 W 起步。推到差不多就松手，让车滑。', smooth: '轻轻推，慢慢收，别来回换。', ontime: '起步就开始计时。看着小牌子上的时间开。' },
    /** 磁浮阻力大，一早松手滑不到站，一路上另有提示说推多少、开多快。开头和路上的要对得上 */
    beginGlide: { eco: '按住 W 推满。先开到提示的车速，叫松手时再滑。', smooth: '按住 W，轻轻推到约 +60%，稳住。手柄少动。', ontime: '起步就开始计时。按住 W 推满，再照提示的车速开。' },
  },

  result: {
    again: '再来一次', back: '换一种练习', home: '回首页',
    newBest: '这是最好的一次', first: '第一次，记下了。', best: (words: string) => `最好：${words}`, unsaved: '这台设备现在存不下成绩。',
    miss: { overrun: '停过了站，这次不算。', slow: '到得太晚，这次不算。' } satisfies Record<Miss, string>,
    late: (s: number) => `比最多的时间晚了 ${s.toFixed(0)} 秒。`,
    took: (runS: number, plannedS: number) => `走了 ${runS.toFixed(0)} 秒，参考 ${plannedS} 秒。`,
    each: '每一次', error: (m: number | null) => (m === null ? '偏太多' : signed(m)),
    advice: '一条建议',
    /** 上海这几条换个说法，别的城市照下面的。不写成 getter：那样整份文字压不小 */
    advicesHere: { late: '晚了。早点推满，一次停准。', early: '早了。中间开慢一点。', slow: '开得太慢。前半段再开快一点。' } as Partial<Record<AdviceCode, string>>,
    advices: {
      over: '多半停过了。早一秒开始刹车。', short: '多半停早了。最后十米把制动松一点。', spread: '有时过、有时差。每次在同一个地方开始刹车，再微调。', fine: '很准了。试试不看距离。',
      coast: '到了够用的车速就松手柄，让车自己滑，少推少刹最省电。', slower: '到得比计划早。最高车速低一点，更省电。', ecoFine: '滑得很好。下次再早一点松手柄试试。',
      stop: '停下前的最后一点，把制动松到两成左右，停得就不冲。', changes: '推和刹来回换了好几次。一次推够，一次刹好。', smoothFine: '很稳了。换一条线试试。',
      late: '晚了。前半段早一点推满，别离限速太远。', early: '早了。中间多滑一会儿。', onTime: '很准。换一条线试试。',
      overrun: '停过了站。早一点开始刹车，宁可先慢下来。', slow: '开得太慢。先推到离限速不远，再滑。',
    } satisfies Record<AdviceCode, string>,
    basis: {
      align: '练习规则是游戏约定。', blind: '练习规则是游戏约定。',
      eco: '用电是推定：只算牵引，按车长折算重量，没有扣掉电制动送回去的，也没算空调。只和自己比。',
      smooth: '颠簸是游戏约定：加速度变了多少加起来，再加停下那一刻减速度的两倍。', ontime: '计划时间按理想驾驶推算，是推定，不是时刻表。',
    } satisfies Record<DrillId, string>,
  },

  watch: {
    about: '列车自己开。你看着车门和站台，没有人赶车了再关门；自动运行退出时，接手开到下一站。',
    none: '这座城没有查到平时全自动开的线，先没有值守。',
    basis: '哪些线平时自动开，照资料里的自动化等级。值守的做法是游戏约定，不是哪条线的规定。',
    way: { GoA3: '平时自动开，车上有人', GoA4: '平时自动开，车上不用有人' } satisfies Partial<Record<WayId, string>>,
    tag: (way: string, level: string) => `${way}（${level}）`,
    best: (total: number) => `最好 ${total} 分`,
    platform: { boarding: '乘客正在上下车。', late: '还有人赶着上车，等一等。', clear: '没有人赶车了，可以关门。按 R。' },
    needless: '现在没有事，不用接手。按“交还系统”，让列车自己开。',
    result: {
      title: '值守', total: (total: number) => `${total} 分`, best: (total: number) => `最好 ${total} 分`,
      close: (s: number) => `看清以后平均 ${s.toFixed(1)} 秒关门。`, take: (s: number) => `自动运行退出，停稳后 ${s.toFixed(0)} 秒接手。`,
      slow: (n: number) => `关门慢了 ${n} 次`, hasty: (n: number) => `还有人上车就关门 ${n} 次`, needless: (n: number) => `没有事也接手 ${n} 次`, late: '接手慢了', faults: (n: number) => `路上的事做错 ${n} 次`, perfect: '一次都没有做错。',
      rule: '游戏约定：100 分起，看清后 5 秒内关门、停稳后 10 秒内接手都不扣分。',
    },
  },
} as const
