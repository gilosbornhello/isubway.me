// 离线拟合平顺线形（docs/02 第 5.1 节）。只给 tools/ 用，运行时读生成好的采样。
// 平面坐标 x 东、y 北；航向为弧度，从正北顺时针，所以右转为正。

export interface MapPoint { m: number; x: number; y: number }
export interface PathPoint { x: number; y: number; heading: number; curvature: number }
export interface StartPose { x: number; y: number; heading: number }
export interface CurveShape { fromM: number; radiusM: number; turnRad: number }
export interface Deviation { maxM: number; atM: number; rmsM: number }

export interface FitInput {
  map: readonly MapPoint[]; fromM: number; toM: number
  start: StartPose; curves: readonly CurveShape[]
  fixedRadius: readonly boolean[]; minRadiusM: number
  /** 每个弯（含缓和段）只能落在这个里程区间内，用来保证站台是直线 */
  windows: readonly (readonly [number, number])[]
}
export interface FitResult { start: StartPose; curves: CurveShape[]; deviation: Deviation }

export const TRANSITION_M = 60
export const MAX_DEVIATION_M = 8
const FIT_SPACING_M = 10
const SEARCH_M = 25
// 参数最后要取整，边界先收紧一点，取整后才不会越界
const ROUNDING_MARGIN_M = 0.1
const DERIVATIVE_STEPS = { position: 0.1, heading: 1e-5, length: 0.5, turn: 1e-4 }

/** 总转角 =（圆弧长 + 一段缓和段长）/ 半径，由此得终点 */
export const endM = (curve: CurveShape) => curve.fromM + curve.radiusM * Math.abs(curve.turnRad) + TRANSITION_M

/** 梯形 = 进弯时升到 1 的斜坡，减去出弯时同样的斜坡。rampArea 是斜坡的积分，有解析式就不会累积误差 */
const ramp = (u: number) => Math.max(0, Math.min(1, u / TRANSITION_M))
const rampArea = (u: number) => ramp(u) * ramp(u) * TRANSITION_M / 2 + Math.max(0, u - TRANSITION_M)
const sumCurves = (curves: readonly CurveShape[], m: number, shape: (u: number) => number) => curves.reduce((sum, curve) =>
  sum + Math.sign(curve.turnRad) / curve.radiusM * (shape(m - curve.fromM) - shape(m - endM(curve) + TRANSITION_M)), 0)
const curvatureAt = (curves: readonly CurveShape[], m: number) => sumCurves(curves, m, ramp)
export const headingAt = (startHeading: number, curves: readonly CurveShape[], m: number) => startHeading + sumCurves(curves, m, rampArea)

/** 从 fromM 起每 1 m 一点，坐标用辛普森公式积分 */
export function tracePath(start: StartPose, curves: readonly CurveShape[], fromM: number, toM: number): PathPoint[] {
  let { x, y } = start
  let heading = headingAt(start.heading, curves, fromM)
  const path: PathPoint[] = [{ x, y, heading, curvature: curvatureAt(curves, fromM) }]
  for (let m = fromM + 1; m <= toM; m++) {
    const middle = headingAt(start.heading, curves, m - 0.5)
    const next = headingAt(start.heading, curves, m)
    x += (Math.sin(heading) + 4 * Math.sin(middle) + Math.sin(next)) / 6
    y += (Math.cos(heading) + 4 * Math.cos(middle) + Math.cos(next)) / 6
    heading = next
    path.push({ x, y, heading, curvature: curvatureAt(curves, m) })
  }
  return path
}

function mapPoints(map: readonly MapPoint[], fromM: number, toM: number, spacingM: number): MapPoint[] {
  const points: MapPoint[] = []
  let i = 1
  for (let m = fromM; m <= toM; m += spacingM) {
    while (i < map.length - 1 && (map[i]?.m ?? Infinity) < m) i++
    const a = map[i - 1], b = map[i]
    if (!a || !b || m < a.m || m > b.m) throw new Error(`地图折线没有盖到里程 ${m}`)
    const t = (m - a.m) / (b.m - a.m)
    points.push({ m, x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
  }
  return points
}

/** 地图点到平顺线的垂直距离，点在右侧为正。只在里程附近找最近点，两者里程最多错开十几米 */
function lateralM(point: MapPoint, path: readonly PathPoint[], fromM: number): number {
  const guess = Math.round(point.m - fromM)
  let best = path[0]
  let bestSquared = Infinity
  for (let i = Math.max(0, guess - SEARCH_M); i <= Math.min(path.length - 1, guess + SEARCH_M); i++) {
    const candidate = path[i]
    if (!candidate) continue
    const squared = (candidate.x - point.x) ** 2 + (candidate.y - point.y) ** 2
    if (squared < bestSquared) [best, bestSquared] = [candidate, squared]
  }
  if (!best) throw new Error('平顺线没有点')
  const east = point.x - best.x, north = point.y - best.y
  const sin = Math.sin(best.heading), cos = Math.cos(best.heading)
  const along = east * sin + north * cos
  // 减去切线与弯道的差，否则最近点跳一格时残差会跳，求导不准
  return east * cos - north * sin - best.curvature * along * along / 2
}

/** 沿折线每 1 m 量一次，弦中间的偏差也算在内，比只量折点严格 */
export function deviation(map: readonly MapPoint[], path: readonly PathPoint[], fromM: number): Deviation {
  let maxM = 0, atM = fromM, sum = 0
  const points = mapPoints(map, fromM, fromM + path.length - 1, 1)
  for (const point of points) {
    const offset = Math.abs(lateralM(point, path, fromM))
    if (offset > maxM) [maxM, atM] = [offset, point.m]
    sum += offset * offset
  }
  return { maxM, atM, rmsM: Math.sqrt(sum / points.length) }
}

type Shape = Pick<FitResult, 'start' | 'curves'>
interface Variable { first: number; step: number; low: number; high: number }

/**
 * 每个弯以起点、转角、终点为变量，半径由三者推出（半径固定的弯没有终点变量）。
 * 这样「不进站台」就是变量的上下限，不需要会拖慢收敛的惩罚项。
 */
export function fitAlignment(input: FitInput): FitResult {
  const targets = mapPoints(input.map, input.fromM, input.toM, FIT_SPACING_M)
  const free = (first: number, step: number): Variable => ({ first, step, low: -Infinity, high: Infinity })
  const { position, heading, length, turn } = DERIVATIVE_STEPS
  const variables = [free(input.start.x, position), free(input.start.y, position), free(input.start.heading, heading)]
  input.curves.forEach((curve, k) => {
    const [low, high] = input.windows[k] ?? [-Infinity, Infinity]
    const within = (first: number): Variable => ({ first, step: length, low: low + ROUNDING_MARGIN_M, high: high - ROUNDING_MARGIN_M })
    variables.push(within(curve.fromM), free(curve.turnRad, turn), ...(input.fixedRadius[k] ? [] : [within(endM(curve))]))
  })
  const unpack = (q: readonly number[]): Shape => {
    let i = 0
    const take = () => q[i++] ?? NaN
    return {
      start: { x: take(), y: take(), heading: take() },
      curves: input.curves.map((curve, k) => {
        const fromM = take(), turnRad = take()
        return { fromM, turnRad, radiusM: input.fixedRadius[k] ? curve.radiusM : (take() - fromM - TRANSITION_M) / Math.abs(turnRad) }
      }),
    }
  }
  const residuals = (q: readonly number[]): number[] => {
    const { start, curves } = unpack(q)
    const path = tracePath(start, curves, input.fromM, input.toM)
    return targets.map((point) => lateralM(point, path, input.fromM))
  }
  const { start, curves } = roundShape(unpack(leastSquares(residuals, variables)))
  checkLimits(input, curves)
  return { start, curves, deviation: deviation(input.map, tracePath(start, curves, input.fromM, input.toM), input.fromM) }
}

function checkLimits(input: FitInput, curves: readonly CurveShape[]): void {
  curves.forEach((curve, k) => {
    const [low, high] = input.windows[k] ?? [-Infinity, Infinity]
    const previous = curves[k - 1]
    if (curve.fromM < low || endM(curve) > high) throw new Error(`弯道 ${k + 1} 伸进站台`)
    if (previous && curve.fromM < endM(previous)) throw new Error(`弯道 ${k + 1} 与前一个弯重叠`)
    if (curve.radiusM < input.minRadiusM) throw new Error(`弯道 ${k + 1} 半径 ${curve.radiusM} m 低于下限`)
  })
}

/** 先把参数取整再算采样，末位的浮点差别就进不了数据文件 */
function roundShape({ start, curves }: Shape): Shape {
  const round = (value: number, digits: number) => Number(value.toFixed(digits))
  return {
    start: { x: round(start.x, 3), y: round(start.y, 3), heading: round(start.heading, 6) },
    curves: curves.map((c) => ({ fromM: round(c.fromM, 2), radiusM: round(c.radiusM, 1), turnRad: round(c.turnRad * 180 / Math.PI, 3) * Math.PI / 180 })),
  }
}

/** 高斯-牛顿加阻尼。贴住上下限又想往外走的变量，这一轮先不动 */
function leastSquares(residuals: (q: readonly number[]) => number[], variables: readonly Variable[]): number[] {
  const dot = (a: readonly number[], b: readonly number[]) => a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0)
  const cost = (r: readonly number[]) => dot(r, r)
  const clamp = (v: number, { low, high }: Variable) => Math.max(low, Math.min(high, v))
  let q = variables.map((variable) => clamp(variable.first, variable))
  let r = residuals(q)
  let damping = 1e-3
  for (let round = 0; round < 200; round++) {
    const slopes = variables.map(({ step, low, high }, j) => {
      const shifted = (by: number) => residuals(q.map((v, k) => (k === j ? v + by : v)))
      const ahead = shifted(step), behind = shifted(-step)
      const column = ahead.map((v, i) => (v - (behind[i] ?? 0)) / (2 * step))
      const downhill = -dot(column, r), value = q[j] ?? NaN
      return { j, column, downhill, isStuck: (value <= low && downhill < 0) || (value >= high && downhill > 0) }
    }).filter(({ isStuck }) => !isStuck)
    const normal = slopes.map((a) => slopes.map((b) => dot(a.column, b.column)))
    let gain = 0
    for (let attempt = 0; attempt < 15 && gain <= 0; attempt++) {
      const move = solve(normal.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damping) : v))), slopes.map((s) => s.downhill))
      const next = [...q]
      slopes.forEach(({ j }, i) => {
        const variable = variables[j]
        if (variable) next[j] = clamp((q[j] ?? 0) + (move[i] ?? 0), variable)
      })
      const nextR = residuals(next)
      gain = cost(r) - cost(nextR)
      if (gain > 0) [q, r, damping] = [next, nextR, Math.max(damping / 5, 1e-12)]
      else damping *= 5
    }
    if (gain < 1e-9) break
  }
  return q
}

/** 高斯-若尔当消去。加了阻尼的法方程对称正定，不用选主元 */
function solve(matrix: readonly (readonly number[])[], right: readonly number[]): number[] {
  let rows = matrix.map((row, i) => [...row, right[i] ?? 0])
  for (let i = 0; i < matrix.length; i++) {
    const pivot = (rows[i] ?? []).map((v) => v / (rows[i]?.[i] ?? NaN))
    rows = rows.map((row, k) => (k === i ? pivot : row.map((v, j) => v - (row[i] ?? 0) * (pivot[j] ?? 0))))
  }
  return rows.map((row) => row.at(-1) ?? NaN)
}
