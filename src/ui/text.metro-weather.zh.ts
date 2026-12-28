import type { Hour, Weather } from '../line/metro-weather.ts'
import { cityName } from '../line/city-facts.ts'

// 天气的文字，写法见 text.zh.ts。

export const weatherText = {
  label: '天气',
  names: { clear: '晴', cloudy: '阴', rain: '雨' } satisfies Record<Weather, string>,
  hour: '时段', hours: { day: '白天', night: '夜里' } satisfies Record<Hour, string>,
  /** 刚开进露天段时说一次 */
  wetAhead: '下雨了，露天这段轨道滑。早点刹车，手柄别拉满。',
  slip: {
    spin: '车轮打滑了。牵引收到一半左右，车反而走得快。',
    slide: '车轮打滑了，防滑在动作。制动收到八成左右，停得更短。',
  },
  get basis() { return `雨天露天段变滑。黏着系数 0.09、防滑装置留住九成都是推定，按公开资料折算，不是${cityName()}地铁的实测。洞里不受影响。` },
  /** 磁浮不靠黏着，雨天只有画面变 */
  glideBasis: '磁浮车没有轮子，雨天不打滑，只是看得没那么远。',
} as const
