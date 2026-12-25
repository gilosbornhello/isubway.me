import rawLine from '../../data/lines/cn-shanghai-1/line.json'
import { loadLine, toLineData } from '../../src/line/load.ts'
import type { CurveSample, CurveStop } from '../../src/ui/curve.ts'
import { openMetroEnd } from '../../src/ui/metro.ts'
import { curveOf, describeJourney, openResult, type JourneyCard, type ResultData } from '../../src/ui/result.ts'

// 只在测试里用：单独打开结算页和全网到站页。

const line = toLineData(await loadLine(rawLine))
let close: (() => void) | undefined, calls: string[] = []
const note = (name: string) => (): void => { calls.push(name) }
export const takeCalls = (): string[] => calls.splice(0)

/** 上一趟用同一条曲线，慢一成 */
export function result(data: Omit<ResultData, 'line' | 'previous'>, { isStale = false, hasBefore = true, dropped = 2 } = {}): void {
  close?.()
  const previous = hasBefore ? { samples: curveOf(data.samples).map((sample) => ({ ...sample, speedKmh: sample.speedKmh * 0.9 })), isStale } : null
  close = openResult(document.body, { ...data, line, previous }, {
    onRestartSection: () => true, onRestartTrip: note('trip'), onExit: note('exit'), onStation: (station) => { calls.push(`station ${station}`) },
    onMakeRoom: () => { calls.push('room'); return { isSaved: dropped > 0, dropped } },
  })
}

const NAMES = ['富锦路', '友谊西路', '宝安公路', '共富新村', '呼兰路', '通河新村', '共康路', '彭浦新村', '汶水路', '上海马戏城', '延长路', '中山北路', '上海火车站', '汉中路', '新闸路', '人民广场', '一大会址·黄陂南路', '陕西南路', '常熟路', '衡山路', '徐家汇', '上海体育馆']
/** 人造的长行程：每站约 1.5 km，每 0.1 秒一个样本。只用来看排版和快慢 */
export function journey(count: number, limitKmh: number | null, card: JourneyCard | null = null): number {
  close?.()
  const samples: CurveSample[] = [], stops: CurveStop[] = [{ m: 0, station: '0', name: NAMES[0] ?? '', errorM: null }]
  let m = 0, atS = 0
  for (let i = 1; i < count; i++) {
    const fromM = m, lengthM = 1500 + (i % 5) * 100
    for (let v = 0.5; m < fromM + lengthM; atS += 0.1, m += v * 0.1) {
      v = Math.max(0.5, Math.min(21 + Math.sin(m / 90) * 0.6, Math.sqrt(2 * 0.9 * (m - fromM + 0.2)), Math.sqrt(2 * 0.9 * Math.max(0.1, fromM + lengthM - m))))
      samples.push({ m, speedKmh: v * 3.6, limitKmh, handle: 300, atS })
    }
    m = fromM + lengthM
    stops.push({ m, station: String(i), name: NAMES[i % NAMES.length] ?? '', errorM: i % 7 === 3 ? null : (i % 5 - 2) * 0.09 })
  }
  const startMs = performance.now()
  const review = describeJourney({ samples, stops, previous: { samples, isStale: false }, card, isLimitInferred: true })
  const quiet = () => undefined
  close = openMetroEnd(document.body, {
    review, station: '上海体育馆', isLap: false, stops: count - 1, km: m / 1000, time: '1:32:10', skipped: [],
    transfers: ['4', '9', '11'].map((id) => ({ line: id, label: id, name: `${id} 号线`, colour: '#446688' })),
  }, { onTrip: quiet, onChoose: quiet, onExit: quiet, onOnward: quiet, onReverse: quiet, onLine: quiet })
  void review.getBoundingClientRect() // 连排版一起算
  return performance.now() - startMs
}
export function slide(times: number): number {
  const plot = document.querySelector('.chart-plot'), startMs = performance.now()
  for (let i = 0; i < times; i++) plot?.dispatchEvent(new KeyboardEvent('keydown', { code: i % 40 < 20 ? 'ArrowLeft' : 'ArrowRight' }))
  return (performance.now() - startMs) / times
}
export const closeAll = (): void => { close?.() }
