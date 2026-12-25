import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MeshBasicMaterial, Vector3 } from 'three'
import { loadLine } from '../../src/line/load.ts'
import { createTrackFrame, type Range, type Vec3 } from '../../src/world/frame.ts'
import type { Finish } from '../../src/world/materials.ts'
import { hallsOf } from '../../src/world/station.ts'
import type { Corner, Pen } from '../../src/world/track-mesh.ts'

// 隧道测试共用：真实线路、分段，和一支只记不画的笔

export const line = await loadLine(JSON.parse(readFileSync(new URL('../../data/lines/cn-shanghai-1/line.json', import.meta.url), 'utf8')))
export const frame = createTrackFrame(line), halls = hallsOf(line)
const SEGMENT_M = 60
/** 与场景的分段相同 */
export const segments = Array.from({ length: Math.ceil((frame.toM - frame.fromM) / SEGMENT_M) }, (_, i): Range => ({
  fromM: frame.fromM + i * SEGMENT_M, toM: Math.min(frame.fromM + (i + 1) * SEGMENT_M, frame.toM),
}))
const plain = new MeshBasicMaterial()
/** 只看几何，不需要画布 */
export const plainMaterials = { ring: plain, bed: plain, parts: plain }

export const vector = ([x, y, z]: Vec3) => new Vector3(x, y, z)
export const near = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} 应为 ${expected} ±${tolerance}`)

export interface Drawn { readonly corners: readonly [Corner, Corner, Corner, Corner]; readonly finish: Finish }
export function record(draw: (pen: Pen) => void): Drawn[] {
  const quads: Drawn[] = []
  draw((a, b, c, d, finish) => { quads.push({ corners: [a, b, c, d], finish }) })
  return quads
}

/** 正面朝哪边由顶点次序定，要和法线一致，否则要么看不见，要么明暗反了 */
export function checkFacing(quads: readonly Drawn[], label: string): void {
  for (const { corners: [a, b, c, d] } of quads) {
    // 用两条对角线，一条边缩成一点时也有朝向
    const face = vector(c.at).sub(vector(a.at)).cross(vector(d.at).sub(vector(b.at))).normalize()
    for (const { normal } of [a, b, c, d]) {
      near(vector(normal).length(), 1, 1e-3, `${label} 法线长度`)
      assert.ok(face.dot(vector(normal)) > 0.6, `${label} 朝向和法线相反`)
    }
  }
}
