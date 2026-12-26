import { rides } from '../../src/line/metro-rides.ts'
import type { Pick } from '../e2e/metro.app.ts'
import type { NetClip } from './net-ride.ts'

const RIDES = rides()

// docs/05 第 5.1 节的六个片段在哪里、怎么认得采到的真是那一段。站名、车速、车门和结构都从界面上读，画了什么从显卡那边点名。

export const NET = { tunnel: '地下满速', elevated: '高架街景', bridge: '过江大桥', stop: '大站停车', stopOutside: '大站停车，车外看', chase: '漫游跟车', whole: '全城' } as const
export type NetName = typeof NET[keyof typeof NET]

/** 开哪一段。都用手动、轻松开，稳在 76 km/h */
export const TRIPS = {
  /** 市中心最长的一段地下，约 3 km */
  tunnel: { line: '14 号线', route: '封浜 → 桂桥路', from: '静安寺', to: '一大会址·黄陂南路' },
  /** 内环高架上最长的一段，和 4 号线共用轨道 */
  elevated: { line: '3 号线', route: '上海南站 → 江杨北路', from: '中山公园', to: '金沙江路' },
  bridge: { line: '5 号线', route: '莘庄 → 奉贤新城', from: '江川路', to: '西渡' },
  /** 在人民广场停下，前后各带一站，才有人下车 */
  stop: { line: '2 号线', route: '浦东1号2号航站楼 → 蟠祥路·国家会计学院', from: '南京东路', to: '南京西路' },
} as const satisfies Record<string, Pick>
export const HUB = '人民广场', ROAM = { line: '1 号线', route: '莘庄 → 富锦路', station: '徐家汇' } as const
/** 主桥离西渡站多远：两站相距 1996 m，桥从江川路算 752 m 起、长 436.65 m。见 data/shanghai/minpu-bridge.json */
export const BRIDGE_LEFT_M = { fromM: 1244, toM: 807 } as const

/** 05 第 5.1 节：漫游跟车的绘制上限用漫游用例里原有的数，见 tests/e2e/city.test.ts */
export const ROAM_DRAWS = 70
export const NET_LIMIT = { p95Ms: 16.7, p99Ms: 25, maxMs: 100, draws: 120, triangles: 350_000, textureMB: 96, operableMs: 3000 } as const
export const drawsFor = (name: string): number => (name === NET.chase ? ROAM_DRAWS : NET_LIMIT.draws)

const MOST_OVER_S = 2, CRUISE = [70, 80] as const
/** 只有乘客逐个带步态 */
export const peopleIn = (drawn: NetClip['drawn'][number]): number => drawn.filter(({ takes }) => takes.split('|')[0]?.includes('stance')).reduce((sum, { times }) => sum + times, 0)
/** 街上的路灯、树和车逐个带颜色 */
export const propsIn = (drawn: NetClip['drawn'][number]): number => drawn.filter(({ takes }) => takes.split('|')[0]?.includes('dye')).reduce((sum, { times }) => sum + times, 0)
/** 站台上至少该有这么多人，不然不算「有乘客」 */
export const FEWEST_PEOPLE = 20

export function netFaultsOf({ name, seen, drawn, frames }: Sampled, sampleS: number): string[] {
  const faults: string[] = [], expect = (isRight: boolean, what: string) => { if (!isRight) faults.push(`${name}：${what}`) }
  const seconds = ((frames.at(-1)?.atMs ?? NaN) - (frames[0]?.atMs ?? NaN)) / 1000, speeds = seen.map(({ kmh }) => kmh), slowest = Math.min(...speeds), fastest = Math.max(...speeds)
  const isAll = (check: (one: NetClip['seen'][number]) => boolean) => seen.length >= 2 && seen.every(check), first = seen[0], last = seen.at(-1)
  expect(seconds >= sampleS - 0.2 && seconds <= sampleS + MOST_OVER_S, `采了 ${seconds.toFixed(2)} 秒，应为 ${sampleS} 秒`)
  const cruises = () => expect(slowest >= CRUISE[0] && fastest <= CRUISE[1], `车速 ${slowest} 到 ${fastest} km/h`)
  const isIn = (words: string) => expect(isAll(({ structure }) => structure.includes(words)), `不全在${words}：${seen.map(({ structure }) => structure).join('、')}`)
  const heads = (station: string) => expect(isAll((one) => one.station.includes(station)), `站名是 ${seen.map((one) => one.station).join('、')}`)
  const isInCab = () => expect(isAll(({ zoom }) => zoom === 0), '不在驾驶室里')
  /** 仪表上的车速和里程各走各的，对得上才是真的开过去了。一千米以外只写到百米 */
  const moves = () => {
    const movedM = (first?.distanceM ?? NaN) - (last?.distanceM ?? NaN)
    expect(movedM >= slowest / 3.6 * sampleS - 100 && movedM <= fastest / 3.6 * (sampleS + MOST_OVER_S) + 100, `走了 ${movedM.toFixed(0)} m`)
    expect(isAll(({ areDoorsOpen }) => !areDoorsOpen), '车门开着')
  }
  switch (name) {
    case NET.tunnel: heads(TRIPS.tunnel.to); isInCab(); cruises(); isIn('地下'); moves(); break
    case NET.elevated:
      heads(TRIPS.elevated.to); isInCab(); cruises(); isIn('高架'); moves()
      expect(drawn.every((frame) => propsIn(frame) > 0), '没有画街上的东西')
      break
    case NET.bridge: {
      heads(TRIPS.bridge.to); isInCab(); cruises(); isIn('高架'); moves()
      const endM = last?.distanceM ?? NaN, startM = endM + speeds.reduce((sum, kmh) => sum + kmh, 0) / speeds.length / 3.6 * seconds
      expect(startM <= BRIDGE_LEFT_M.fromM + 10 && endM >= BRIDGE_LEFT_M.toM - 10, `离西渡 ${startM.toFixed(0)} 到 ${endM.toFixed(0)} m，主桥在 ${BRIDGE_LEFT_M.fromM} 到 ${BRIDGE_LEFT_M.toM}`)
      break
    }
    case NET.stop: case NET.stopOutside:
      heads(HUB)
      expect(slowest === 0 && fastest === 0, `车在动，${slowest} 到 ${fastest} km/h`)
      expect(isAll(({ areDoorsOpen }) => areDoorsOpen), '车门没有一直开着')
      expect(drawn.every((frame) => peopleIn(frame) >= FEWEST_PEOPLE), `画了 ${drawn.map(peopleIn).join('、')} 个乘客`)
      if (name === NET.stop) isInCab()
      else expect(isAll(({ zoom }) => zoom > 0 && zoom < 30), '不是跟车视角')
      break
    case NET.chase:
      expect(first?.station.includes(ROAM.station) === true || first?.station.includes('衡山路') === true, `从 ${first?.station} 开始`)
      isIn('地下')
      expect(isAll(({ zoom }) => zoom > 0 && zoom < 30), '不是跟车视角')
      expect(fastest > 60, `车没有走起来，最快 ${fastest}`)
      break
    case NET.whole:
      expect(isAll(({ zoom }) => zoom === 100), `镜头在 ${seen.map(({ zoom }) => zoom).join('、')}`)
      expect(fastest > 0, '车没有走')
      break
    default: faults.push(`${name}：不认识的片段`)
  }
  return faults
}
type Sampled = Omit<NetClip, 'peakBytes'>

/** 点一条线到能操作：首页上 19 条线各一趟 */
export const LAUNCHES = RIDES
