import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createTrackGeometry } from '../../src/line/alignment.ts'
import { canonicalJson, contentHash } from '../../src/line/hash.ts'
import { loadLine, loadVehicle, toLineData, toVehicleData } from '../../src/line/load.ts'

const read = (path: string) => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const line = await loadLine(read('lines/cn-shanghai-1/line.json'))
const vehicle = await loadVehicle(read('vehicles/sh-01a06.json'))
const plain = toLineData(line)
const geometry = createTrackGeometry(line)
const near = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} 应为 ${expected} ±${tolerance}`)

test('种子里的值、等级、来源和未知项原样保留', () => {
  const { alignment: _alignment, curves: _curves, status: _status, ...lineSeed } = read('lines/cn-shanghai-1/line.seed.json')
  const { sources: _sources, ...vehicleSeed } = read('vehicles/sh-01a06.seed.json')
  assert.deepEqual({ ...line, ...lineSeed }, line)
  assert.deepEqual({ ...vehicle, ...vehicleSeed }, vehicle)
  assert.equal(line.grade, 'silver')
  assert.match(line.alignment.attribution, /OpenStreetMap/)
})

test('平顺线到原折线的横向偏差不超过 8 m（不用生成工具的算法，独立重算）', () => {
  const map: { x: number; y: number }[] = read('lines/cn-shanghai-1/alignment.seed.json').polyline
  const distances = line.samples.map(([x, y]) => Math.min(...map.slice(1).map((b, i) => {
    const a = map[i] ?? b
    const dx = b.x - a.x, dy = b.y - a.y
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)))
    return Math.hypot(x - a.x - t * dx, y - a.y - t * dy)
  })))
  const worst = Math.max(...distances)
  assert.ok(worst <= 8, `最大 ${worst} m`)
  near(worst, line.alignment.maxDeviationM, 0.05)
})

test('data:check 命令读入采样后重算的最大偏差与生成时一致', () => {
  // 直接跑命令：曲率单位换算写在工具里，只测库函数看不到换算错误
  const cwd = fileURLToPath(new URL('../../', import.meta.url))
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', 'tools/data-check.ts'], { cwd, encoding: 'utf8' })
  const printed = Number(/最大横向偏差 ([\d.]+) m/.exec(stdout)?.[1])
  near(printed, line.alignment.maxDeviationM, 0.002, '命令打印的偏差')
  assert.equal(status, 0, stderr)
})

test('采样每 1 m 一个，几何自洽，小数位符合约定', () => {
  assert.equal(line.samples.length, 13900 - 10700 + 1)
  line.samples.forEach((sample, i) => {
    sample.forEach((value, k) => assert.equal(value, Number(value.toFixed(k === 2 ? 6 : 3))))
    const next = line.samples[i + 1]
    if (!next) return
    const east = next[0] - sample[0], north = next[1] - sample[1], middle = (sample[2] + next[2]) / 2
    near(Math.hypot(east, north), 1, 0.002, `第 ${i} 点步长`)
    near(east * Math.cos(middle) - north * Math.sin(middle), 0, 0.002, `第 ${i} 点航向与坐标`)
    near(next[2] - sample[2], (sample[3] + next[3]) / 2000, 1e-5, `第 ${i} 点曲率与航向`)
  })
})

test('三座站台内曲率为 0，停车点间距与公开站距一致', () => {
  for (const station of plain.stations) {
    for (let m = station.platformFromM; m <= station.platformToM; m++) assert.equal(geometry.poseAt(m).curvature, 0)
  }
  const [a = NaN, b = NaN, c = NaN] = plain.stations.map((station) => station.stopM)
  near(b - a, 1473, 0.5)
  near(c - b, 1156, 0.5)
})

test('poseAt：采样点取原值，中间线性插值，换成三维坐标', () => {
  const [p, q] = line.samples.slice(2400)
  assert.ok(p && q)
  const at = geometry.poseAt(13100), middle = geometry.poseAt(13100.5)
  assert.deepEqual([at.x, at.y, at.z, at.heading], [p[0], p[4], -p[1], p[2]])
  near(at.curvature, p[3] / 1000, 1e-15, '数据里是每千米弧度，接口给 1/m')
  near(middle.x, (p[0] + q[0]) / 2, 1e-9)
  near(middle.z, -(p[1] + q[1]) / 2, 1e-9)
  near(geometry.poseAt(11400).grade, -3, 1e-9)
  near(geometry.poseAt(12200).grade, 3, 1e-9)
  assert.equal(geometry.poseAt(11000).grade, 0)
  assert.ok(geometry.poseAt(10700) && geometry.poseAt(13900))
  for (const outside of [10699.9, 13900.1, NaN]) assert.throws(() => geometry.poseAt(outside), RangeError)
})

test('侧倾按 11.8·V²/R 计算，封顶 120 mm，右弯为正', () => {
  const at = geometry.poseAt(13270)
  near(at.cant, Math.min(120, 11.8 * 65 * 65 * at.curvature) / 1500, 1e-9)
  assert.ok(at.cant > 0 && geometry.poseAt(12700).cant < 0)
  assert.equal(geometry.poseAt(11000).cant, 0)
})

test('给内核的是不带来源的纯数据，可 JSON 往返', () => {
  const train = toVehicleData(vehicle)
  assert.deepEqual(JSON.parse(JSON.stringify([plain, train])), [plain, train])
  assert.doesNotMatch(JSON.stringify([plain, train]), /"(level|source|note|samples)"/)
  assert.deepEqual([plain.hash, plain.blocks.length, plain.stations[0]?.depthM], [line.hash, 14, null])
  assert.deepEqual([train.formation.length, train.lengthM, train.massAw0T, train.jerkMs3], [8, 188.42, 290, 0.75])
})

test('哈希是去掉 hash 后规范 JSON 的 SHA-256', async () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: null, c: '站' }] }), '{"a":[2,{"c":"站","d":null}],"b":1}')
  assert.equal(await contentHash({ hash: '不计入', b: 1, a: 2.5 }), createHash('sha256').update('{"a":2.5,"b":1}').digest('hex'))
})
