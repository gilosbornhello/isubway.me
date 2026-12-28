import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { HEIGHT_M, createTrackHeights } from '../../src/world/city-heights.ts'
import { Pen } from '../../src/world/city-landmarks-pen.ts'
import { drawBridges, spanParts } from '../../src/world/city-sights-bridges.ts'
import { isOnOwnBridge, SIGHT_DATA, sightShapes, spotOf } from '../../src/world/city-sights-data.ts'
import { bridgeRuns, levelled, openTracks, piersAlong } from '../../src/world/city-viaducts.ts'
import { Parts } from '../../src/world/sight-parts.ts'
import { unpackMoves, type PierPack } from '../../src/line/pier-plan.ts'
import { openNetwork } from '../../tools/open-network.ts'

// 轨道从中间穿过去的两处：凯旋路轨道桥和磁浮龙阳路站。车和接触网走得过，最高处对得上，桥底下没有多余的示意桥墩。

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../../data/shanghai/${name}.json`, import.meta.url), 'utf8')) as T // 各份资料有自己的格式检查
const network = read<ShanghaiNetwork>('network'), { spans = {}, colors } = sightShapes(), kits = SIGHT_DATA.bridges.filter(({ kind }) => kind === 'kit')
/** 车体半宽加一点余量；从轨面到接触网的导线，m */
const BODY_M = 1.75, ROOM_M = [-0.4, 5.6] as const
const tracks = network.tracks.filter(({ structure }) => structure === 'elevated').map(({ points }) => pathPoints(points))
const toLineM = (p: Flat, line: readonly Flat[]): number => line.slice(1).reduce((least, b, i) => { const a = line[i] ?? b, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.min(least, Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t)) }, Infinity)

test('每处有等级和理由，编号和资料对得上', () => {
  assert.deepEqual(kits.map(({ id }) => id).sort(), Object.keys(spans).sort())
  for (const [id, { level, why, items }] of Object.entries(spans)) assert.ok(level === 'inferred' && why.length > 10 && items.length > 0, id)
  assert.ok(Object.keys(colors).length > 0)
})

test('最高处等于登记的高度，车走的地方是空的', () => {
  const pen = new Pen(), parts = new Parts()
  drawBridges(pen); spanParts(parts)
  for (const { id, at, topM } of kits) {
    const own = spotOf(at), lines = tracks.filter((line) => toLineM(own, line) < 200), low = HEIGHT_M.elevated + ROOM_M[0], high = HEIGHT_M.elevated + ROOM_M[1]
    assert.ok(lines.length >= 2, id)
    const check = (x: number, y: number, z: number) => { if (y > low && y < high) for (const line of lines) assert.ok(toLineM({ x, z }, line) > BODY_M, `${id} 挡着车 ${x} ${y} ${z}`) }
    let top = 0
    for (let i = 0; i < pen.index.length; i += 3) {
      const [a = [0, 0, 0], b = a, c = a] = [0, 1, 2].map((k) => { const v = (pen.index[i + k] ?? 0) * 3; return [0, 1, 2].map((j) => pen.position[v + j] ?? 0) }), at0 = { x: a[0] ?? 0, z: a[2] ?? 0 }
      if (Math.hypot(at0.x - own.x, at0.z - own.z) > 140) continue
      for (let u = 0; u <= 16; u++) for (let w = 0; w <= 16 - u; w++) { const [x = 0, y = 0, z = 0] = [0, 1, 2].map((j) => ((a[j] ?? 0) * (16 - u - w) + (b[j] ?? 0) * u + (c[j] ?? 0) * w) / 16); top = Math.max(top, y); check(x, y, z) }
    }
    assert.ok(Math.abs(top - topM.value) < 1.2, `${id} 画到 ${top}，登记 ${topM.value}`)
    for (const { list } of parts.all()) for (let i = 0; i < list.length; i += 16) { const [x = 0, y = 0, z = 0, , dx = 0, dy = 0, dz = 0] = list.slice(i, i + 7); for (let k = 0; k <= 20; k++) check(x + dx * k / 20, y + dy * k / 20, z + dz * k / 20) }
  }
})

test('凯旋路轨道桥自己托着的一段，示意的桥墩都不立', async () => {
  const { network: full, rise } = await openNetwork('shanghai'), held = kits.filter(({ selfHeldM }) => selfHeldM), far = unpackMoves(read<PierPack>('piers').far), heights = createTrackHeights(full, rise)
  assert.equal(held.length, 1)
  assert.ok(held.every(({ at }) => isOnOwnBridge(spotOf(at))))
  let count = 0
  piersAlong(bridgeRuns(levelled(openTracks(full, heights))), { topM: 2, wideM: 2.4, thickM: 1.8, isEach: true }).forEach((pier, i) => { if (isOnOwnBridge(pier)) { count++; assert.equal(far.get(i), null) } })
  assert.ok(count > 0)
})
