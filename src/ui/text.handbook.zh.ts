import type { WayId } from '../line/metro-cabs.ts'
import { gapOf, spanOf } from './text.duty.zh.ts'

// 司机手册里的中文。成绩只存在这台电脑上，不和别人比。

export const handbookText = {
  title: '司机手册', loading: '正在读线网', failed: '线网没有读到，图先看不了。', retry: '再试一次', back: '返回首页',
  tabs: { map: '点亮全网', stamps: '城市护照', lines: '各线成绩', trips: '最近十趟', trains: '开过的车' }, tabLabel: '手册的几页',
  sum: (km: number, stations: number, all: number, trips: number) => `自己开了 ${km.toFixed(1)} km，到过 ${stations}/${all} 站，开完 ${trips} 趟。`,
  auto: (km: number) => `系统替你开的 ${km.toFixed(1)} km 另算。`,
  lit: (own: number, all: number) => `点亮 ${own}/${all} 段`,
  rule: '自己开的路程过半，这一段就亮。系统全程开的算看过，不点亮；漫游不算。（游戏约定）',
  map: { label: '全网图，点一段去开', nearer: '放大', farther: '缩小', whole: '看全图', hint: '拖动能挪，滚轮能放大。点一段，或者在旁边挑一条线。' },
  line: { all: '全部线路', count: (own: number, all: number) => `${own}/${all}`, label: (name: string, own: number, all: number) => `${name}，点亮 ${own} 段，一共 ${all} 段`, sections: (name: string) => `${name}的各段` },
  section: { name: (a: string, b: string) => `${a} — ${b}`, driven: (times: number) => `开过 ${times} 次`, unsure: '。几条线共用这一段，有的旧记录没写是哪条线开的，每条线都先算上。', watched: '看着系统开过，自己还没开', never: '还没开过', toward: (station: string) => `开往${station}`, state: { lit: '亮', watched: '看过', dark: '暗' } },
  stamps: {
    sum: (city: string, own: number, all: number) => `${city} ${own}/${all}`, total: (own: number) => `各城一共盖了 ${own} 个章。`, whole: (city: string) => `${city}能开的线都开完了。`,
    kind: { own: '亲手开完', watch: '值守走完' }, none: '还没盖章', on: (day: string, stations: number) => `${day}，盖章时 ${stations} 站`, grown: (stations: number) => `现在有 ${stations} 站，章照样算`,
    left: (sections: number) => `还差 ${sections} 段`, see: '看差哪几段', seeLine: (line: string) => `${line}，看差哪几段`, others: '别的城', never: (city: string) => `${city}，还没去过`,
    rule: '一条线的每一段都开过，就盖一个章，分多少趟开都行。自动驾驶的线，看着系统开过的段也算；司机自己开的线要亲手开。只能看的线不算。章只存在这台电脑上。（游戏约定）',
  },
  best: { line: '线路', lit: '点亮', stop: '最好的停准', gap: '最准的到站', trip: '最准的一趟', none: '—', stopAt: (errorM: number, station: string) => `差 ${Math.abs(errorM * 100).toFixed(0)} cm，${station}`, gapAt: (gapS: number, station: string) => `${gapOf(gapS)}，${station}`, tripOf: (from: string, to: string, onTime: number, called: number) => `${from} → ${to}，${called} 站准点 ${onTime} 站` },
  trips: {
    none: '还没有开完的一趟。开到终点，这里就记一条。', route: (from: string, to: string) => `${from} → ${to}`, facts: (km: number, seconds: number, stops: number) => `${km.toFixed(1)} km · ${spanOf(seconds)} · 停 ${stops} 站`,
    timed: (onTime: number, called: number) => `${called} 站准点 ${onTime} 站`, auto: '有一段是系统开的', replay: '回看这一趟', again: '再开这一趟', open: '看曲线', close: '收起', noTape: '这一趟没有录像，曲线还在。', stale: '线路或车辆资料更新过，那时的录像对不上了，曲线还在。',
  },
  trains: { sum: (own: number, all: number) => `开过 ${own}/${all} 种车`, note: '自己开到下一站，就算开过这种车。看漫游不算。', driven: (times: number) => `开到 ${times} 站`, never: '还没开过', way: { GoA1: '司机自己开', GoA2: '司机值守', GoA3: '全自动，车上有人', GoA4: '无人驾驶', unknown: '等级没有查到' } satisfies Record<WayId, string> },
  data: { export: '导出 JSON', drop: '删掉手册', confirm: '再点一次就删', dropped: '这座城的手册、章、存档和录像都删掉了，三站的成绩还在。', failed: '没有删掉，浏览器不让动本机存储。', note: '手册只存在这台电脑的浏览器里。' },
} as const
