import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import type { ShanghaiCity, ShanghaiCorridor, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { trainOf } from '../../src/line/metro-fleet.ts'
import { createOutdoors } from '../../src/world/city-view.ts'
import { countDraws, place, takeRoute, VIEWS } from './city-sight.shared.ts'

// 全网画面一帧的用量，不开浏览器也能数。门槛是 docs/05 第 5 节的：绘制 120 次、三角形 35 万；徐家汇跟车 70 次。
// 这里没有驾驶台和后期处理，它们另占十来次，由 tests/perf 在真浏览器里量。

const LIMIT = { calls: 120, chaseCalls: 70, triangles: 350_000 } as const
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T
const data = { network: read<ShanghaiNetwork>('network'), city: read<ShanghaiCity>('city'), corridor: read<ShanghaiCorridor>('corridor') }
const outdoors = createOutdoors({ data, vehicle: trainOf('1-xinzhuang-to-fujin-road').shape })
while (!outdoors.build(1000)) { /* 一口气搭完 */ }

for (const [name, view] of Object.entries(VIEWS)) test(`一帧的用量：${name}`, (t) => {
  takeRoute(outdoors, view)
  let most = { calls: 0, triangles: 0 }
  const renderer = { render: (scene: Scene, camera: PerspectiveCamera) => { const { calls, triangles } = countDraws(scene, camera); most = { calls: Math.max(most.calls, calls), triangles: Math.max(most.triangles, triangles) } } } as unknown as WebGLRenderer // 只用到 render
  const draw = (moreM: number) => { const { camera, origin, shot } = place(outdoors, view, moreM); outdoors.render(renderer, camera, origin, shot) }
  // 附近的街分很多帧摆，摆完再数
  for (let i = 0; i < 3000 && (i < 3 || !outdoors.city.streets()?.isSettled); i++) draw(0)
  most = { calls: 0, triangles: 0 }
  for (let moreM = 0; moreM <= 200; moreM += 10) draw(moreM)
  t.diagnostic(`${most.calls} 次，${Math.round(most.triangles / 1000)} 千个三角形`)
  assert.ok(most.triangles <= LIMIT.triangles, `${Math.round(most.triangles)} 个三角形`)
  assert.ok(most.calls <= (name.startsWith('跟车') ? LIMIT.chaseCalls : LIMIT.calls), `${most.calls} 次绘制`)
})
