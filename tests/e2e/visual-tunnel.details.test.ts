import assert from 'node:assert/strict'
import { test } from 'node:test'
import { InstancedMesh, Mesh } from 'three'
import { contains, ticks, without, type Range } from '../../src/world/frame.ts'
import { CENTRE_HEIGHT_M, INNER_RADIUS_M, LAMP } from '../../src/world/materials.ts'
import type { Pen } from '../../src/world/track-mesh.ts'
import { createTunnelSegment, drawCables, drawCatenary, drawLamps, drawSignMounts, drawWalkway } from '../../src/world/tunnel.ts'
import { checkFacing, frame, halls, line, near, plainMaterials, record, segments, vector, type Drawn } from './visual-tunnel.shared.ts'

// T09 第二步：灯、疏散平台、电缆架、接触网和标牌支架。几何在 Node 里算，沿全线检查。

const stops = line.stations.map(({ stopM }) => stopM.value)
const signMs = [
  ...stops.flatMap((stopM) => line.stationMarkersM.value.map((marker) => stopM - marker)),
  ...line.blocks.value.flatMap(({ fromM, clearCodeKmh }, i, blocks) => (clearCodeKmh < (blocks[i - 1]?.clearCodeKmh ?? 0) ? [fromM] : [])),
].filter((m) => m >= frame.fromM)

type Draw = (pen: Pen, range: Range) => void
const DETAILS: Record<string, Draw> = {
  灯: (pen, range) => drawLamps(pen, frame, range, halls),
  疏散平台: (pen, range) => drawWalkway(pen, frame, range, halls),
  电缆架: (pen, range) => drawCables(pen, frame, range, halls),
  接触网: (pen, range) => drawCatenary(pen, frame, range, halls),
  标牌支架: (pen, range) => drawSignMounts(pen, frame, range, halls, signMs),
}
const drawn = Object.fromEntries(Object.entries(DETAILS).map(([name, draw]) => [name, segments.map((range) => ({ range, quads: record((pen) => draw(pen, range)) }))]))
const of = (name: string) => drawn[name] ?? assert.fail(name)

interface Spot { readonly m: number; readonly lateral: number; readonly height: number; readonly trackLateral: number; readonly trackHeight: number }
/** 顶点回到断面坐标。里程记在灯影坐标里，每 120 m 一轮，取离这一段最近的 */
function spotsOf(quad: Drawn, range: Range): Spot[] {
  const spots = knownSpots.get(quad) ?? locate(quad, range)
  knownSpots.set(quad, spots)
  return spots
}
// 几项检查看的是同一批顶点，断面又算得慢，都只算一次
const knownSpots = new WeakMap<Drawn, Spot[]>()
const sections = new Map<number, ReturnType<typeof frame.at>>()
function sectionAt(m: number): ReturnType<typeof frame.at> {
  const section = sections.get(m) ?? frame.at(m)
  sections.set(m, section)
  return section
}
function locate({ corners }: Drawn, { fromM, toM }: Range): Spot[] {
  const middleM = (fromM + toM) / 2
  return corners.map(({ at, light: [u] }) => {
    const phase = u * LAMP.everyM, m = phase + 120 * Math.round((middleM - phase) / 120)
    const section = sectionAt(m), offset = vector(at).sub(vector(section.place(0, 0)))
    const along = (place: typeof section.place, x: number, y: number) => offset.dot(vector(place(x, y)).sub(vector(place(0, 0))))
    return {
      m, lateral: along(section.place, 1, 0), height: along(section.place, 0, 1),
      trackLateral: along(section.placeOnTrack, 1, 0), trackHeight: along(section.placeOnTrack, 0, 1),
    }
  })
}
const spotsIn = (name: string) => of(name).flatMap(({ range, quads }) => quads.flatMap((quad) => spotsOf(quad, range)))
const isInHall = (m: number) => halls.some(({ fromM, toM }) => m > fromM + 0.01 && m < toM - 0.01)

test('全部构件：正面朝外，都在管片以内，全线不侵入车体和受电弓以外的空间', () => {
  for (const name of Object.keys(DETAILS)) {
    for (const { range, quads } of of(name)) checkFacing(quads, `${name} ${range.fromM}`)
    for (const { m, lateral, height, trackLateral, trackHeight } of spotsIn(name)) {
      if (!isInHall(m)) assert.ok(Math.hypot(lateral, height - CENTRE_HEIGHT_M) < INNER_RADIUS_M + 0.12, `${name} ${m} 穿出管片`)
      // A 型车宽 3.0 m、高 3.8 m，两侧和顶上各留 0.1 m；尺寸为推定
      assert.ok(Math.abs(trackLateral) > 1.6 || trackHeight > 3.9 || trackHeight < 0, `${name} ${m} 侵入限界：${trackLateral}, ${trackHeight}`)
    }
  }
})

test('灯：隧道里每 10 m 一盏，在左上方，会发光；站内没有', () => {
  const lampMs = new Set<number>()
  for (const { range, quads } of of('灯')) {
    for (const quad of quads.filter(({ finish }) => finish.glow > 0)) {
      for (const { m, lateral, height } of spotsOf(quad, range)) {
        assert.ok(lateral < -1.5 && height > 3, `${m} 灯不在左上方`)
        near(m, Math.round(m / LAMP.everyM) * LAMP.everyM, 0.61, '灯位')
        lampMs.add(Math.round(m / LAMP.everyM) * LAMP.everyM)
      }
    }
  }
  const expected = without(frame, halls).flatMap((part) => ticks(part, LAMP.everyM)).filter((m) => !isInHall(m) && m - 0.6 >= frame.fromM && !halls.some((hall) => contains(hall, m - 0.6) || contains(hall, m + 0.6)))
  assert.deepEqual([...lampMs].sort((a, b) => a - b), expected)
})

test('左边是电缆架，右边是疏散平台，站内都断开；接触网全线不断', () => {
  assert.ok(spotsIn('电缆架').every(({ lateral, m }) => lateral < -1.6 && !isInHall(m)))
  assert.ok(spotsIn('疏散平台').every(({ lateral, m }) => lateral > 1.6 && !isInHall(m)))
  for (const range of segments) {
    const { quads } = of('接触网').find((item) => item.range === range) ?? assert.fail()
    const ms = quads.flatMap((quad) => spotsOf(quad, range)).map(({ m }) => m)
    assert.ok(Math.min(...ms) <= range.fromM + 1e-6 && Math.max(...ms) >= range.toM - 1e-6, `${range.fromM} 接触网断了`)
  }
  assert.ok(spotsIn('接触网').every(({ trackHeight }) => trackHeight > 4))
})

test('跨分段时沿线构件首尾对齐', () => {
  for (const name of ['疏散平台', '电缆架', '接触网']) {
    let worstM = 0, worstStartM = 0
    for (const [i, { range, quads }] of of(name).entries()) {
      const next = of(name)[i + 1]
      if (!next || isInHall(range.toM) || halls.some(({ fromM, toM }) => fromM === range.toM || toM === range.toM)) continue
      /** 沿线拉通的面，端点在分界 withinM 以内的；短构件不算 */
      const cut = (part: typeof next, withinM: number) => part.quads.flatMap((quad) => {
        const spots = spotsOf(quad, part.range), ms = spots.map(({ m }) => m)
        return Math.max(...ms) - Math.min(...ms) < 1 ? [] : ms.flatMap((m, k) => (Math.abs(m - range.toM) < withinM ? [vector(quad.corners[k]?.at ?? [0, 0, 0])] : []))
      })
      const here = cut({ range, quads }, 1e-6), there = cut(next, 1e-6), nearby = cut({ range, quads }, 0.03)
      assert.ok(here.length > 0 && there.length >= here.length, `${name} ${range.toM}`)
      for (const p of here) worstM = Math.max(worstM, Math.min(...there.map((q) => q.distanceTo(p))))
      for (const p of there) worstStartM = Math.max(worstStartM, Math.min(...nearby.map((q) => q.distanceTo(p))))
    }
    assert.ok(worstM < 1e-6, `${name} 错开 ${worstM}`)
    // 平台板之间本来就有 25 mm 的缝，别的必须严丝合缝
    assert.ok(worstStartM < (name === '疏散平台' ? 0.026 : 1e-6), `${name} 新的一段凭空开始 ${worstStartM}`)
  }
})

test('每块右侧标牌都有支架，从牌后伸到墙里', () => {
  const spots = spotsIn('标牌支架')
  for (const signM of signMs) {
    const mine = spots.filter(({ m }) => Math.abs(m - signM) < 0.1)
    assert.ok(mine.length > 0, `${signM} 没有支架`)
    assert.ok(mine.every(({ m, height }) => m > signM && Math.abs(height - 2.55) < 0.2), `${signM} 支架挡在牌前`)
    const reach = Math.max(...mine.map(({ lateral }) => lateral))
    assert.ok(reach > (isInHall(signM) ? 2.9 : Math.sqrt(INNER_RADIUS_M ** 2 - (2.55 - CENTRE_HEIGHT_M) ** 2)), `${signM} 没有碰到墙`)
  }
})

test('全线任何一段都装得下，8 段合计远低于 20 万个三角形', () => {
  const segment = createTunnelSegment({ frame, halls, signMs, materials: plainMaterials })
  const counts = segments.map((range) => {
    segment.fill(range, frame.at(range.fromM))
    return segment.objects.reduce((sum, object) => {
      if (!(object instanceof Mesh) || !object.visible) return sum
      const { index, drawRange } = object.geometry
      const triangles = Math.min(index?.count ?? 0, drawRange.count) / 3
      return sum + (object instanceof InstancedMesh ? triangles * object.count : triangles)
    }, 0)
  })
  const worst = Math.max(...counts.map((_, i) => counts.slice(i, i + 8).reduce((sum, count) => sum + count, 0)))
  console.log(`  每段最多 ${Math.max(...counts)} 个三角形，8 段最多 ${worst}`)
  assert.ok(worst < 160_000, `${worst}`)
  segment.dispose()
})
