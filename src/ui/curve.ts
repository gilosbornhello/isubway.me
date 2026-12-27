// 速度曲线的计算部分：不碰页面，方便单独测。样本按行程先后排列，停站时同一里程会有很多个。

/** m 是沿行程的米数。limitKmh 为 null 表示限速未知，不是不限速。handle 为 -1000..1000 */
export interface CurveSample { readonly m: number; readonly speedKmh: number; readonly limitKmh: number | null; readonly handle: number; readonly atS: number }
/** errorM 正为冲过；为 null 表示没有停准结果：起点，或者没停 */
export interface CurveStop { readonly m: number; readonly station: string; readonly name: string; readonly errorM: number | null }
export interface Range { readonly fromM: number; readonly toM: number }

/**
 * 抽稀到最多 buckets 格，每格留首、末、最快、最慢四点，尖峰不会丢。
 * 40 站的长行程有几万个样本，屏幕上只有几百个像素。
 */
export function thin(samples: readonly CurveSample[], buckets: number): CurveSample[] {
  const first = samples[0], last = samples.at(-1)
  if (!first || !last || samples.length <= buckets * 4) return [...samples]
  const widthM = Math.max(1e-6, (last.m - first.m) / buckets), kept: CurveSample[] = []
  let from = 0
  while (from < samples.length) {
    const bucket = bucketOf(samples[from], first.m, widthM)
    let to = from, slow = from, fast = from
    for (; to < samples.length && bucketOf(samples[to], first.m, widthM) === bucket; to++) {
      if (speedAt(samples, to) < speedAt(samples, slow)) slow = to
      if (speedAt(samples, to) > speedAt(samples, fast)) fast = to
    }
    for (const index of [...new Set([from, slow, fast, to - 1])].sort((a, b) => a - b)) { const sample = samples[index]; if (sample) kept.push(sample) }
    from = to
  }
  return kept
}
const bucketOf = (sample: CurveSample | undefined, firstM: number, widthM: number): number => Math.floor(((sample?.m ?? firstM) - firstM) / widthM)
const speedAt = (samples: readonly CurveSample[], index: number): number => samples[index]?.speedKmh ?? 0

/** 第一个走到 m 的样本。对位时会往回挪一点，差几十厘米，看图不受影响 */
export function indexAt(samples: readonly CurveSample[], m: number): number {
  let low = 0, high = samples.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((samples[middle]?.m ?? Infinity) < m) low = middle + 1
    else high = middle
  }
  return low
}

/** 这个里程上的读数，车速在两点之间插值，限速和手柄取前一点的。没开到的地方为 null */
export function readAt(samples: readonly CurveSample[], m: number): CurveSample | null {
  const index = indexAt(samples, m), after = samples[index], before = samples[index - 1]
  // 存下的里程只到 0.1 米，停车点会比最后一格多出几厘米
  if (!after) return before && m - before.m < 1 ? before : null
  if (!before) return after.m - m < 1 ? after : null
  const share = after.m > before.m ? (m - before.m) / (after.m - before.m) : 1, mix = (a: number, b: number): number => a + (b - a) * share
  return { m, speedKmh: mix(before.speedKmh, after.speedKmh), limitKmh: share === 1 ? after.limitKmh : before.limitKmh, handle: share === 1 ? after.handle : before.handle, atS: mix(before.atS, after.atS) }
}

/** 范围内的样本，两头各多带一个，线才画得到边上 */
export const within = (samples: readonly CurveSample[], { fromM, toM }: Range): readonly CurveSample[] => {
  const from = indexAt(samples, fromM), to = indexAt(samples, toM + 1e-6)
  return samples.slice(Math.max(0, from - 1), to + 1)
}

/** 折线。坐标由调用方换算 */
export const speedPath = (samples: readonly CurveSample[], x: (m: number) => number, y: (kmh: number) => number): string =>
  samples.map(({ m, speedKmh }, i) => `${i ? 'L' : 'M'}${x(m).toFixed(2)} ${y(speedKmh).toFixed(2)}`).join('')

/** 限速是台阶，到哪里变就在哪里竖着变。未知的地方断开，不连过去。0 是停着时没有码，也不画 */
export function limitPath(samples: readonly CurveSample[], x: (m: number) => number, y: (kmh: number) => number): string {
  let path = '', now: number | null = null, lastM = 0
  for (const { m, limitKmh } of samples) {
    const limit = limitKmh === 0 ? null : limitKmh
    if (limit !== now) {
      if (now !== null) path += `H${x(m).toFixed(2)}`
      if (limit !== null) path += now === null ? `M${x(m).toFixed(2)} ${y(limit).toFixed(2)}` : `V${y(limit).toFixed(2)}`
      now = limit
    }
    lastM = m
  }
  return now === null ? path : `${path}H${x(lastM).toFixed(2)}`
}

export type LimitKnown = 'all' | 'some' | 'none'
export function limitKnown(samples: readonly CurveSample[]): LimitKnown {
  const known = samples.filter(({ limitKmh }) => limitKmh !== null).length
  return known === 0 ? 'none' : known === samples.length ? 'all' : 'some'
}

/** 纵轴最高的整 20 */
export const topOf = (...curves: readonly (readonly CurveSample[])[]): number =>
  curves.reduce((top, samples) => samples.reduce((most, { speedKmh, limitKmh }) => Math.max(most, Math.ceil(Math.max(speedKmh, limitKmh ?? 0) / 20) * 20), top), 40)

/** 横轴下写哪几个站名：两头优先，中间挤不下的不写。at 是 0..1，widths 是同单位的字宽 */
export function pickLabels(at: readonly number[], widths: readonly number[]): number[] {
  const left = (i: number): number => { const half = (widths[i] ?? 0) / 2, centre = at[i] ?? 0; return Math.max(0, Math.min(1 - half * 2, centre - half)) }
  const right = (i: number): number => left(i) + (widths[i] ?? 0), last = at.length - 1, picked: number[] = []
  for (const i of [...new Set([0, last, ...at.keys()])]) {
    if (i < 0 || i > last || picked.some((other) => left(i) < right(other) && left(other) < right(i))) continue
    picked.push(i)
  }
  return picked.sort((a, b) => a - b)
}

/** 里程 m 前面最近的站；都过了就取最后一站 */
export const stopAhead = (stops: readonly CurveStop[], m: number): CurveStop | undefined => stops.find((stop) => stop.m >= m - 0.5) ?? stops.at(-1)
