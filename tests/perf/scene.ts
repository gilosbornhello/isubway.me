import { CROWD_SIZES, planCrowd } from '../../src/world/crowd.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { plans } from '../e2e/visual-station.shared.ts'
import { line, vehicle } from '../helpers/autodriver.ts'

// 采到的三段是不是真的那三段：车速、位置、乘客、车门和时长都从页面上看，对不上就写出哪里不对。

export const CLIPS = { tunnel: '满速隧道', platform: '衡山路站台有乘客时', curve: '进常熟路的弯道' } as const
export type ClipName = typeof CLIPS[keyof typeof CLIPS]

/** 采样前后和当中从仪表上看到的 */
export interface Scene {
  readonly name: string
  readonly fromM: number
  readonly toM: number
  /** 采样期间每次看到的车速，km/h，至少有头尾两次 */
  readonly speedsKmh: readonly number[]
  readonly stations: readonly [before: string, after: string]
  readonly areDoorsOpen: readonly [before: boolean, after: boolean]
  /** 采样前后各数一帧，画了几个乘客。只有站台那段数 */
  readonly people: readonly [before: number, after: number] | null
}

const [first, second, third] = plans, curve = line.curves.at(-1)
if (!first || !second || !third || !curve) throw new Error('线路上应有三座站和弯道')
const NAMES = [first.name.zh, second.name.zh, third.name.zh] as const, CURVE_M = curve
/** 徐家汇站台尾到衡山路站台头 */
const OPEN_M = { fromM: first.platform.toM, toM: second.platform.fromM }
const { people, riders } = planCrowd(second, { doors: layoutTrain(vehicle).doors, total: CROWD_SIZES.normal })
/** 中档在衡山路画的人：候车的和下车的 */
export const PEOPLE = people.length + riders.length
/** 满速区间限 80，自动司机稳在 76 上下；弯道那段限 65，稳在 61 上下 */
const SPEED_KMH = { tunnel: [72, 80], curve: [56, 65] } as const
/** 采样由定时器收尾，最多多这么久，s */
const MOST_OVER_S = 2

export function faultsOf(scene: Scene, atMs: readonly number[], sampleS: number): string[] {
  const { name, fromM, toM, speedsKmh, stations, areDoorsOpen } = scene, faults: string[] = [], expect = (isRight: boolean, what: string) => { if (!isRight) faults.push(`${name}：${what}`) }
  const seconds = ((atMs.at(-1) ?? NaN) - (atMs[0] ?? NaN)) / 1000, slowest = Math.min(...speedsKmh), fastest = Math.max(...speedsKmh), movedM = toM - fromM
  expect(seconds >= sampleS - 0.2 && seconds <= sampleS + MOST_OVER_S, `采了 ${seconds.toFixed(2)} 秒，应为 ${sampleS} 秒`)
  expect(speedsKmh.length >= 2, '没有看车速')
  const isAt = (station: string) => stations.every((seen) => seen.includes(station))
  if (name === CLIPS.platform) {
    expect(isAt(NAMES[1]), `站名是 ${stations.join('、')}`)
    expect(slowest === 0 && fastest === 0, `车在动，${slowest} 到 ${fastest} km/h`)
    expect(areDoorsOpen.every(Boolean), '车门没有一直开着')
    expect(scene.people !== null && scene.people.every((count) => count === PEOPLE), `画了 ${scene.people?.join('、') ?? '没有数'} 个乘客，应为 ${PEOPLE}`)
    return faults
  }
  const isTunnel = name === CLIPS.tunnel, [least, most] = isTunnel ? SPEED_KMH.tunnel : SPEED_KMH.curve
  expect(isTunnel || name === CLIPS.curve, '不认识的片段')
  expect(slowest >= least && fastest <= most, `车速 ${slowest} 到 ${fastest} km/h，应在 ${least} 到 ${most}`)
  expect(areDoorsOpen.every((isOpen) => !isOpen), '车门开着')
  // 仪表上的车速和里程各走各的，对得上才是真的开过去了
  expect(movedM >= least / 3.6 * sampleS * 0.97 && movedM <= most / 3.6 * (sampleS + MOST_OVER_S), `走了 ${movedM.toFixed(0)} m`)
  if (isTunnel) {
    expect(isAt(NAMES[1]), `下一站是 ${stations.join('、')}`)
    expect(fromM > OPEN_M.fromM && toM < OPEN_M.toM, `里程 ${fromM.toFixed(0)} 到 ${toM.toFixed(0)}，碰到了站台`)
  } else {
    expect(isAt(NAMES[2]), `下一站是 ${stations.join('、')}`)
    expect(fromM >= CURVE_M.fromM && toM <= CURVE_M.toM, `里程 ${fromM.toFixed(0)} 到 ${toM.toFixed(0)}，不全在弯道里`)
  }
  return faults
}
