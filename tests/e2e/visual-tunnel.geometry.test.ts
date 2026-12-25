import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Matrix4, Mesh, Vector3, type BufferAttribute } from 'three'
import { without, type Range } from '../../src/world/frame.ts'
import { bakeBed, bakeGrain, bakeLight, bakeRing, bakeStain, CENTRE_HEIGHT_M, INNER_RADIUS_M, LAMP, lightRow, tubeRow, type Pixels } from '../../src/world/materials.ts'
import { drawBed, drawRails } from '../../src/world/track-mesh.ts'
import { createTunnelSegment, SKIRT_M } from '../../src/world/tunnel.ts'
import { checkFacing, frame, halls, near, plainMaterials, record, segments, vector } from './visual-tunnel.shared.ts'

// T09 第一步：管片、道床、钢轨和程序贴图。几何全部在 Node 里算，沿全线检查。

const openSegment = () => createTunnelSegment({ frame, halls, signMs: [], materials: plainMaterials })

test('管片：全线一环接一环，环宽 1 m，接缝被搭接挡住，站内没有', () => {
  const segment = openSegment()
  const matrix = new Matrix4()
  let last: { toM: number; far: Vector3[] } | undefined
  let rings = 0, worstGapM = 0
  const covered: Range[] = []
  for (const range of segments) {
    const origin = frame.at(range.fromM)
    segment.fill(range, origin)
    const mesh = segment.objects.find((object) => object instanceof InstancedMesh)
    assert.ok(mesh instanceof InstancedMesh)
    const position = mesh.geometry.getAttribute('position')
    const edge = (z: number) => Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position as BufferAttribute, i))
      .filter((p) => Math.abs(p.z - z) < 1e-6 && Math.hypot(p.x, p.y - CENTRE_HEIGHT_M) < INNER_RADIUS_M + 1e-5)
    let m = 0
    for (const part of without(range, halls)) {
      for (let fromM = part.fromM; fromM < part.toM; fromM += 1, m++) {
        mesh.getMatrixAt(m, matrix)
        assert.ok(matrix.determinant() > 0, '实例不能翻面，否则看到的是背面')
        const place = (p: Vector3) => p.applyMatrix4(matrix).add(new Vector3(origin.x, origin.y, origin.z))
        const nearEdge = edge(0).map(place), farEdge = edge(-1).map(place)
        const section = frame.at(fromM)
        for (const p of nearEdge) near(p.distanceTo(vector(section.place(0, CENTRE_HEIGHT_M))), INNER_RADIUS_M, 2e-3, `${fromM} 半径`)
        if (last && last.toM === fromM) {
          for (const [i, p] of nearEdge.entries()) worstGapM = Math.max(worstGapM, p.distanceTo(last.far[i] ?? new Vector3()))
        } else covered.push({ fromM, toM: fromM })
        last = { toM: fromM + 1, far: farEdge }
        covered[covered.length - 1] = { fromM: covered.at(-1)?.fromM ?? NaN, toM: fromM + 1 }
        rings++
      }
    }
    assert.equal(mesh.count, m, `${range.fromM} 段的环数`)
  }
  assert.deepEqual(covered, without(frame, halls), '隧道部分盖满，站内一环也没有')
  // 半径 323 m 的弯外侧，相邻两环张开约 8.5 mm
  assert.ok(worstGapM > 0.005 && worstGapM < SKIRT_M / 2, `最大接缝 ${worstGapM}`)
  assert.equal(rings, without(frame, halls).reduce((sum, { fromM, toM }) => sum + toM - fromM, 0))
  segment.dispose()
})

test('钢轨：轨距 1435 mm，跨分段首尾相接，全线不碰管片', () => {
  let last: Vector3[] = [], worstM = 0, gapM = Infinity
  for (const range of segments) {
    const quads = record((pen) => drawRails(pen, frame, range, halls))
    checkFacing(quads, `${range.fromM} 钢轨`)
    /** 正好落在 m 这个横截面上的顶点 */
    const cutAt = (m: number) => {
      const section = frame.at(m), centre = vector(section.placeOnTrack(0, 0)), right = vector(section.place(1, 0)).sub(vector(section.place(0, 0)))
      return quads.flatMap(({ corners }) => corners.map(({ at }) => vector(at))).filter((p) => p.distanceTo(centre) < 1 && Math.abs(p.clone().sub(centre).cross(right).y) < 1e-6)
    }
    const section = frame.at(range.fromM), centre = vector(section.placeOnTrack(0, 0)), start = cutAt(range.fromM)
    const right = vector(section.placeOnTrack(1, 0)).sub(centre), up = vector(section.placeOnTrack(0, 1)).sub(centre)
    // 轨距在轨头侧面量；轨底更宽，不算
    const laterals = start.map((p) => p.clone().sub(centre)).filter((p) => p.dot(up) > -0.045).map((p) => p.dot(right))
    near(Math.min(...laterals.filter((x) => x > 0)) - Math.max(...laterals.filter((x) => x < 0)), 1.435, 1e-4, `${range.fromM} 轨距`)
    for (const p of last) worstM = Math.max(worstM, Math.min(...start.map((q) => q.distanceTo(p))))
    last = cutAt(range.toM)
    assert.ok(last.length > 0, `${range.toM} 处没有钢轨`)
    for (let m = range.fromM; m < range.toM; m += 5) {
      const here = frame.at(m), middle = vector(here.place(0, CENTRE_HEIGHT_M))
      for (const side of [-1, 1]) for (const height of [0, -0.18]) {
        gapM = Math.min(gapM, INNER_RADIUS_M - vector(here.placeOnTrack(side * (1.435 / 2 + 0.11), height)).distanceTo(middle))
      }
    }
  }
  assert.ok(worstM < 1e-6, `分段处钢轨错开 ${worstM}`)
  assert.ok(gapM > 0.4, `钢轨离管片只剩 ${gapM}`)
})

test('道床：朝上可见，低于轨面，两侧伸到管片，跨分段相接', () => {
  let last: Vector3[] = []
  for (const range of segments) {
    const quads = record((pen) => drawBed(pen, frame, range, halls))
    checkFacing(quads, `${range.fromM} 道床`)
    const isTunnel = without(range, halls).some(({ fromM }) => fromM === range.fromM)
    const section = frame.at(range.fromM), origin = vector(section.place(0, 0)), right = vector(section.place(1, 0)).sub(origin)
    /** 正好落在 m 这个横截面上的顶点 */
    const cutAt = (m: number) => {
      const there = frame.at(m), centre = vector(there.place(0, 0)), across = vector(there.place(1, 0)).sub(centre)
      return quads.flatMap(({ corners }) => corners.map(({ at }) => vector(at))).filter((p) => p.distanceTo(centre) < 3 && Math.abs(p.clone().sub(centre).cross(across).y) < 1e-6)
    }
    const start = cutAt(range.fromM), cut = start.map((p) => p.clone().sub(origin))
    for (const p of last) assert.ok(Math.min(...start.map((q) => q.distanceTo(p))) < 1e-6, `${range.fromM} 道床错开`)
    last = cutAt(range.toM)
    assert.ok(last.length > 0, `${range.toM} 处没有道床`)
    assert.ok(cut.every(({ y }) => y < -0.05), `${range.fromM} 道床高过轨底`)
    if (!isTunnel) continue
    for (const side of [-1, 1]) {
      const edge = cut.reduce((far, p) => (side * p.dot(right) > side * far.dot(right) ? p : far))
      // 边缘要埋进管片，不然墙脚露缝
      assert.ok(Math.hypot(edge.dot(right), edge.y - CENTRE_HEIGHT_M) > INNER_RADIUS_M, `${range.fromM} 墙脚有缝`)
    }
  }
})

test('分段反复重填：缓冲区一直是同一块，不新建', () => {
  const segment = openSegment()
  const buffers = () => segment.objects.flatMap((object) => (object instanceof Mesh ? Object.values(object.geometry.attributes) : []))
  segment.fill(segments[3] ?? assert.fail(), frame.at(0))
  const before = buffers()
  for (const range of segments) segment.fill(range, frame.at(range.fromM))
  assert.deepEqual(buffers().map((buffer, i) => buffer === before[i]), before.map(() => true))
  assert.ok(before.length >= 3)
  segment.dispose()
})

/** 一张图里某个通道的最小、最大值 */
function spread({ data }: Pixels, channel: number): [number, number] {
  let low = 255, high = 0
  for (let i = channel; i < data.length; i += 4) {
    low = Math.min(low, data[i] ?? 0)
    high = Math.max(high, data[i] ?? 0)
  }
  return [low, high]
}

test('程序贴图：不超过 1024，可重复算出同样结果，左右上下能接上', () => {
  const { color, normal, surface } = bakeRing(), bed = bakeBed()
  const all = [color, normal, surface, bed.color, bed.normal, bed.surface, bakeGrain(), bakeStain(), bakeLight()]
  for (const { width, height, data } of all) {
    assert.ok(width <= 1024 && height <= 1024 && Number.isInteger(Math.log2(width)) && Number.isInteger(Math.log2(height)), `${width}×${height}`)
    assert.equal(data.length, width * height * 4)
  }
  assert.deepEqual(bakeStain().data, bakeStain().data)
  for (const picture of [color, bed.color, bakeStain()]) {
    const at = (x: number, y: number) => picture.data[(y * picture.width + x) * 4] ?? NaN
    const mean = (pair: (i: number) => number) => Array.from({ length: 128 }, (_, i) => Math.abs(pair(i))).reduce((a, b) => a + b) / 128
    // 参照取图中间 16 处相邻行列里变化最大的，单看一处可能恰好是空白
    const places = Array.from({ length: 16 }, (_, k) => 10 + k * 14)
    const usual = Math.max(...places.flatMap((k) => [mean((i) => at(k, i) - at(k + 1, i)), mean((i) => at(i, k) - at(i, k + 1))]))
    assert.ok(mean((i) => at(0, i) - at(picture.width - 1, i)) <= usual * 1.5, '左右接不上')
    assert.ok(mean((i) => at(i, 0) - at(i, picture.height - 1)) <= usual * 1.5, '上下接不上')
  }
})

test('管片贴图看得出环缝和螺栓孔，道床有干有湿', () => {
  const { normal, color } = bakeRing(), { width, height } = normal
  const tilt = (x: number, y: number) => Math.hypot((normal.data[(y * width + x) * 4] ?? 0) - 127.5, (normal.data[(y * width + x) * 4 + 1] ?? 0) - 127.5)
  const rowTilt = (fromY: number, toY: number) => {
    let sum = 0
    for (let y = fromY; y < toY; y++) for (let x = 0; x < width; x++) sum += tilt(x, y)
    return sum / (width * (toY - fromY))
  }
  assert.ok(rowTilt(0, 6) > 4 * rowTilt(Math.round(height * 0.3), Math.round(height * 0.4)), '环缝不明显')
  assert.ok(spread(color, 0)[1] - spread(color, 0)[0] > 80, '螺栓孔和墙面分不开')
  const [wet, dry] = spread(bakeBed().surface, 1)
  assert.ok(wet < 40 && dry > 180, `粗糙度 ${wet} 至 ${dry}`)
})

test('灯影：左上灯位最亮，两灯之间最暗，每 10 m 一轮，站内是均匀的亮', () => {
  const { data, width, height } = bakeLight()
  const at = (phase: number, row: number) => data[(Math.min(height - 1, Math.floor(row * height)) * width + Math.floor(((phase % 1) + 1) % 1 * width)) * 4] ?? NaN
  // 拱顶正中是一圈的首尾。缩小几级后，相邻行会混在一起，所以首尾和站内那一行都要隔开
  const top = [tubeRow(0), tubeRow(1)], hallRow = lightRow(0, 0, true)
  for (const row of top) assert.ok(row > 0.03 && hallRow - row > 0.12, `拱顶离站内一行太近：${row}`)
  near(at(0.3, tubeRow(0)), at(0.3, tubeRow(1)), 3, '拱顶首尾')
  const lampRow = lightRow(LAMP.lateral, LAMP.height), floorRow = lightRow(0, -0.2)
  assert.ok(LAMP.lateral < -1 && LAMP.height > 3, '灯在左上方')
  assert.ok(at(0, lampRow) > 2 * at(0.5, lampRow), '灯下和灯间反差不够')
  assert.ok(at(0, floorRow) > 1.6 * at(0.5, floorRow), '道床上看不出一明一暗')
  near(at(0.02, lampRow), at(0.98, lampRow), 12, '首尾')
  const hall = [0, 0.25, 0.5, 0.75].map((phase) => at(phase, lightRow(0, 0, true)))
  assert.ok(new Set(hall).size === 1 && (hall[0] ?? 0) > at(0.5, floorRow))
})
