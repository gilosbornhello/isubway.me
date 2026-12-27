import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import { fitWhole, type ScreenBox } from '../../src/world/city-frame.ts'
import { WHOLE_VIEW } from '../../src/world/zoom.ts'

// 看全城：六座城的线网都摆在左右正中；深圳、广州的海画到画面外，看不见直直的切口。

const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8')) as T
const box = (left: number, top: number, width: number, height: number): ScreenBox => ({ left, top, right: left + width, bottom: top + height })
const SCREENS = [
  { width: 1620, height: 949, blocked: [box(16, 18, 52, 274), box(991, 18, 613, 44), box(983, 927, 637, 22)] },
  { width: 1920, height: 980, blocked: [box(190, 18, 52, 274), box(258, 18, 216, 116), box(1500, 18, 404, 44), box(560, 892, 800, 58), box(1283, 958, 637, 22)] },
] as const
/** 线网左右两边留的空，最多差画面宽的这么多。驾驶时读数卡占着左上角四分之一宽，线网要往右让一点 */
const LEAN = 0.2

for (const city of ['shanghai', 'shenzhen', 'guangzhou', 'beijing', 'tokyo', 'newyork']) test(`${city}：全城图左右摆正`, () => {
  const points = read<ShanghaiNetwork>(`${city}/network.json`).tracks.flatMap(({ points: own }) => pathPoints(own)).filter((_, i) => i % 5 === 0)
  for (const { width, height, blocked } of SCREENS) {
    const { x, z, scale = 1 } = fitWhole(points, width, height, blocked), { pitchRad, distanceM, fovDeg } = WHOLE_VIEW, awayM = distanceM * scale
    const camera = new PerspectiveCamera(fovDeg, width / height, 100, 1e6)
    camera.position.set(x, Math.sin(pitchRad) * awayM, z + Math.cos(pitchRad) * awayM)
    camera.rotation.set(-pitchRad, 0, 0, 'YXZ')
    camera.updateMatrixWorld()
    const across = points.map((p) => (new Vector3(p.x, 0, p.z).project(camera).x + 1) / 2), left = across.reduce((a, b) => Math.min(a, b), 1), right = 1 - across.reduce((a, b) => Math.max(a, b), 0)
    assert.ok(Math.abs(left - right) < LEAN, `${width} 宽：左边空 ${left.toFixed(2)}，右边空 ${right.toFixed(2)}`)
    if (city !== 'shenzhen' && city !== 'guangzhou') continue
    // 取图范围的边是直的：沿着这几条边的海岸线，一处都不能落在画面里
    for (const { kind, outline } of read<{ lakes: readonly { kind: string; outline: number[] }[] }>(`${city}/city-sights.json`).lakes) {
      if (kind !== 'sea') continue
      const shore = pathPoints(outline), xs = shore.map((p) => p.x), zs = shore.map((p) => p.z), west = Math.min(...xs), east = Math.max(...xs), south = Math.max(...zs)
      let cuts = 0
      shore.forEach((a, i) => {
        const b = shore[(i + 1) % shore.length] ?? a, isCut = [[a.x, b.x, west], [a.x, b.x, east], [a.z, b.z, south]].some(([p = 0, q = 0, edge = 0]) => Math.abs(p - edge) < 3 && Math.abs(q - edge) < 3)
        if (!isCut) return
        cuts++
        for (let k = 0; k <= 20; k++) {
          const p = new Vector3(a.x + (b.x - a.x) * k / 20, 0, a.z + (b.z - a.z) * k / 20).project(camera)
          assert.ok(Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1, `${width} 宽：海的切口露在画面里，${p.x.toFixed(2)}, ${p.y.toFixed(2)}`)
        }
      })
      assert.ok(cuts > 0, '没有找到切口，这一条等于没查')
    }
  }
})
