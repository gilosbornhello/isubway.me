import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { deviation, endM, fitAlignment, headingAt, tracePath, type CurveShape } from '../../src/line/fit.ts'

const near = (actual: number | undefined, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs((actual ?? NaN) - expected) <= tolerance, `${message} ${actual} 应为 ${expected} ±${tolerance}`)

test('直线段按航向前进，航向从正北顺时针', () => {
  const path = tracePath({ x: 5, y: 7, heading: Math.PI / 2 }, [], 0, 10)
  assert.equal(path.length, 11)
  near(path[10]?.x, 15, 1e-9)
  near(path[10]?.y, 7, 1e-9)
})

test('梯形曲率：总转角等于设定值，圆弧段曲率为 1/R，两端为 0', () => {
  const right90: CurveShape = { fromM: 100, radiusM: 300, turnRad: Math.PI / 2 }
  const end = endM(right90)
  near(end, 100 + 300 * Math.PI / 2 + 60, 1e-9)
  near(headingAt(0, [right90], end), Math.PI / 2, 1e-12)
  const path = tracePath({ x: 0, y: 0, heading: 0 }, [right90], 0, 700)
  assert.equal(path[100]?.curvature, 0)
  near(path[130]?.curvature, 1 / 600, 1e-12, '缓和段中点')
  near(path[300]?.curvature, 1 / 300, 1e-12)
  assert.equal(path[Math.ceil(end)]?.curvature, 0)
  assert.ok((path[700]?.x ?? 0) > 0, '右转应向东')
})

test('偏差按垂直距离量，不受里程错位影响', () => {
  const path = tracePath({ x: 0, y: 0, heading: 0 }, [], 0, 100)
  const result = deviation([{ m: 0, x: 3, y: 8 }, { m: 100, x: 3, y: 95 }], path, 0)
  near(result.maxM, 3, 1e-9)
  near(result.rmsM, 3, 1e-9)
})

test('拟合能找回已知线形', () => {
  const truth: CurveShape[] = [{ fromM: 210, radiusM: 400, turnRad: 0.4 }, { fromM: 700, radiusM: 350, turnRad: -0.9 }]
  const map = tracePath({ x: 10, y: -20, heading: 0.3 }, truth, 0, 1300).map(({ x, y }, m) => ({ m, x, y })).filter(({ m }) => m % 5 === 0)
  const fitted = fitAlignment({
    map, fromM: 0, toM: 1300, start: { x: 12, y: -18, heading: 0.29 },
    curves: [{ fromM: 230, radiusM: 400, turnRad: 0.35 }, { fromM: 680, radiusM: 420, turnRad: -0.8 }],
    fixedRadius: [true, false], windows: [[200, 600], [600, 1200]], minRadiusM: 300,
  })
  near(fitted.deviation.maxM, 0, 0.1)
  near(fitted.curves[1]?.radiusM, 350, 2)
  assert.equal(fitted.curves[0]?.radiusM, 400)
})

test('正式数据的拟合已收敛：初值不同，结果相同，且不进站台', () => {
  const { polyline: map } = JSON.parse(readFileSync(new URL('../../data/lines/cn-shanghai-1/alignment.seed.json', import.meta.url), 'utf8'))
  const [first, second] = [0, 1].map((k) => fitAlignment({
    map, fromM: 10700, toM: 13900, start: { x: -826.1 + 3 * k, y: -1511.4 - 2 * k, heading: 0.24 + 0.01 * k },
    curves: [
      { fromM: 11050 + 20 * k, radiusM: 500, turnRad: 0.342 - 0.05 * k },
      { fromM: 12529 + 15 * k, radiusM: 515 - 60 * k, turnRad: -0.709 + 0.08 * k },
      { fromM: 13011 + 20 * k, radiusM: 355 - 30 * k, turnRad: 1.246 - 0.08 * k },
    ],
    fixedRadius: [true, false, false], windows: [[11050, 12337], [12523, 13493], [12523, 13493]], minRadiusM: 300,
  }))
  assert.ok(first && second)
  near(first.deviation.maxM, second.deviation.maxM, 0.01, '最大偏差')
  first.curves.forEach((curve, i) => {
    near(curve.fromM, second.curves[i]?.fromM ?? NaN, 0.1, '起点')
    near(curve.radiusM, second.curves[i]?.radiusM ?? NaN, 0.2, '半径')
    assert.ok(curve.fromM >= (i === 0 ? 11050 : 12523) && endM(curve) <= (i === 0 ? 12337 : 13493))
  })
})
