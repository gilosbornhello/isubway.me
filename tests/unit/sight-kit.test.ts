import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pathPoints } from '../../src/line/shanghai-city.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { Flat } from '../../src/world/city-geometry.ts'
import { HEIGHT_M } from '../../src/world/city-heights.ts'
import { Pen } from '../../src/world/city-landmarks-pen.ts'
import { radOf, spotOf, type Sight } from '../../src/world/city-sights-data.ts'
import { plotOf } from '../../src/world/city-sights.ts'
import { layItems, type Item, type Shapes } from '../../src/world/sight-kit.ts'
import { Parts } from '../../src/world/sight-parts.ts'
import { KIND } from '../../src/world/sight-skin.ts'

// 照资料搭的地标：每座城的 sight-shapes.json 逐项查，最高处对得上，不碰车和接触网。

const file = (city: string, name: string) => new URL(`../../data/${city}/${name}.json`, import.meta.url)
const read = <T>(city: string, name: string): T => JSON.parse(readFileSync(file(city, name), 'utf8')) as T // 各份资料有自己的格式检查
const CITIES = ['shanghai', 'shenzhen', 'guangzhou', 'beijing', 'tokyo', 'newyork', 'moscow'].filter((city) => existsSync(file(city, 'sight-shapes')))
/** 离轨道中线这么近、从地面到高架接触网顶上不许有东西。地面段也按高架那么高查，只严不松 */
const CLEAR_M = 1.6, WIRE_M = 7.5 + HEIGHT_M.elevated

/** 三座大站里的国铁股道：在站房自己的坐标里，x 处切一刀，各股道中线的 z。取自 OpenStreetMap（ODbL）2026-12-24 的 railway=rail。railM 是轨面离地，广州南站股道在高架层上，照站台层推 */
const RAILS: Record<string, { railM: number; cuts: [xM: number, zM: number[]][] }> = {
  'shenzhen-north': { railM: 0, cuts: [[-218, [-67.6, -61.0, -46.3, -40.1, -25.3, -17.8, -3.5, 3.0, 18.6, 26.6, 36.8, 44.4, 58.0, 65.2, 78.7, 86.4, 102.5, 108.9, 123.2, 130.0]], [-168, [-68.3, -61.4, -47.1, -40.7, -25.9, -18.4, -4.2, 2.5, 17.8, 25.9, 36.5, 44.1, 57.7, 64.9, 78.4, 86.2, 101.4, 108.6, 122.6, 129.8]], [-118, [-69.0, -61.8, -48.0, -41.3, -26.5, -19.0, -4.9, 2.0, 17.1, 25.1, 36.1, 43.9, 57.5, 64.5, 78.2, 86.0, 100.4, 108.2, 121.9, 129.7]], [-90, [-69.4, -62.0, -48.4, -41.6, -26.9, -19.3, -5.3, 1.8, 16.7, 24.7, 35.9, 43.8, 57.4, 64.3, 78.1, 85.9, 99.8, 108.0, 121.6, 129.6]], [-45, [-70.1, -62.4, -49.2, -42.2, -27.5, -19.9, -5.9, 1.3, 16.0, 24.1, 35.6, 43.6, 57.1, 63.9, 77.8, 85.7, 98.9, 107.7, 120.9, 129.5]], [0, [-70.7, -62.8, -49.9, -42.7, -28.0, -20.4, -6.5, 0.9, 15.3, 23.4, 35.3, 43.4, 56.9, 63.6, 77.6, 85.5, 98.0, 107.4, 120.3, 129.3]], [45, [-70.2, -62.6, -49.3, -42.3, -27.7, -20.2, -6.1, 1.1, 15.6, 23.4, 35.9, 43.6, 57.4, 64.0, 78.4, 85.8, 98.7, 107.6, 120.7, 129.2]], [90, [-69.6, -62.3, -48.5, -41.8, -27.1, -19.9, -5.4, 1.4, 16.0, 23.5, 36.6, 43.8, 58.0, 64.5, 79.3, 86.2, 99.7, 108.0, 121.2, 129.0]], [118, [-69.2, -62.2, -48.0, -41.5, -26.8, -19.7, -5.0, 1.6, 16.3, 23.6, 37.1, 43.9, 58.4, 64.9, 79.9, 86.4, 100.4, 108.3, 121.6, 128.9]], [168, [-68.5, -61.9, -47.1, -40.9, -26.2, -19.4, -4.3, 2.0, 16.8, 23.7, 38.0, 44.1, 59.0, 65.5, 80.9, 86.9, 101.6, 108.7, 122.2, 128.7]], [218, [-67.8, -61.6, -46.2, -40.3, -25.7, -19.1, -3.6, 2.3, 17.2, 23.8, 38.9, 44.3, 59.7, 66.1, 81.9, 87.3, 102.8, 109.1, 122.8, 128.5]]] },
  'guangzhou-south': { railM: 9, cuts: [[-280, [-145.2, -135.0, -124.7, -116.6, -104.2, -97.1, -83.6, -70.4, -57.2, -50.6, -40.5, -31.2, -18.4, -5.6, 8.0, 14.8, 27.4, 34.9, 46.5, 62.7, 75.7, 83.0, 98.0, 104.3, 118.9, 127.3, 141.4, 147.8]], [-210, [-150.1, -141.1, -127.6, -118.8, -105.7, -97.7, -84.0, -73.7, -57.4, -51.0, -40.3, -31.2, -16.2, -4.7, 8.7, 15.6, 30.6, 36.8, 50.9, 62.5, 75.9, 83.1, 98.1, 104.4, 120.8, 130.5, 144.8, 152.9]], [-140, [-150.4, -141.1, -127.7, -119.2, -105.7, -98.1, -83.8, -73.9, -57.6, -51.3, -40.1, -31.3, -16.3, -4.9, 8.7, 15.6, 30.7, 36.9, 50.7, 62.2, 76.1, 83.2, 98.2, 104.5, 120.9, 130.8, 145.0, 152.9]], [-70, [-150.6, -141.0, -127.7, -119.6, -105.8, -98.5, -83.7, -74.2, -57.9, -51.7, -39.9, -31.3, -16.3, -5.2, 8.8, 15.5, 30.7, 36.9, 50.6, 62.0, 76.3, 83.2, 98.3, 104.5, 120.9, 131.1, 145.2, 152.8]], [70, [-151.2, -140.9, -127.9, -120.2, -105.9, -99.3, -83.5, -74.6, -58.5, -52.4, -39.5, -31.3, -16.4, -5.6, 8.8, 15.5, 30.5, 37.1, 50.4, 61.5, 76.7, 83.4, 98.6, 104.7, 121.1, 131.9, 145.6, 152.8]], [140, [-151.4, -140.9, -127.9, -120.6, -105.9, -99.7, -83.4, -74.9, -58.8, -52.9, -39.3, -31.3, -16.5, -5.8, 8.8, 15.4, 30.2, 37.2, 50.3, 61.2, 76.9, 83.4, 98.8, 104.8, 121.1, 132.3, 145.9, 152.8]], [210, [-151.7, -140.8, -128.0, -120.9, -106.0, -100.1, -83.2, -75.1, -59.1, -53.3, -39.1, -31.3, -16.5, -6.0, 8.8, 15.4, 29.9, 37.3, 50.1, 61.0, 77.1, 83.5, 99.0, 104.9, 121.2, 132.8, 146.1, 152.8]], [280, [-146.0, -135.8, -124.2, -117.3, -104.7, -98.4, -83.1, -75.4, -59.4, -53.7, -38.8, -31.3, -17.5, -8.2, 6.7, 13.9, 27.4, 34.7, 45.9, 60.2, 60.9, 77.3, 83.6, 99.2, 105.0, 119.6, 129.6, 143.4, 150.8]]] },
  'beijing-south': { railM: 0, cuts: [[-190, [-126.8, -121.7, -106.4, -101.3, -84.8, -78.9, -64.4, -59.1, -43.3, -38.5, -23.4, -17.7, -2.7, 2.3, 18.3, 23.5, 39.6, 46.2, 61.5, 66.4, 82.2, 87.4, 103.5, 108.7]], [-175, [-125.3, -120.3, -105.0, -99.9, -83.5, -77.5, -63.0, -57.7, -41.9, -37.1, -21.8, -16.1, -1.2, 3.8, 19.7, 24.9, 41.0, 47.6, 62.9, 67.8, 83.6, 88.8, 104.9, 110.1]], [-95, [-117.7, -112.5, -97.4, -92.3, -76.1, -70.1, -55.4, -50.1, -34.4, -29.4, -13.0, -7.9, 6.5, 11.6, 27.4, 32.5, 48.5, 55.2, 70.4, 75.3, 91.0, 96.4, 112.6, 117.8]], [0, [-108.5, -103.3, -88.3, -83.3, -67.4, -61.3, -46.4, -41.1, -25.4, -20.3, -2.8, 1.8, 15.7, 20.8, 36.5, 41.6, 57.3, 64.3, 79.3, 84.3, 99.8, 105.4, 121.6, 126.8]], [95, [-99.4, -94.0, -79.2, -74.3, -58.6, -52.5, -37.4, -32.2, -16.5, -11.2, 5.6, 10.4, 24.8, 30.0, 45.7, 50.7, 66.2, 73.1, 88.2, 93.2, 108.6, 114.3, 130.4, 135.8]], [175, [-91.8, -86.2, -71.6, -66.8, -51.3, -45.1, -29.9, -24.6, -9.1, -3.5, 12.7, 17.6, 32.5, 37.8, 53.4, 58.3, 73.7, 80.6, 95.7, 100.7, 116.0, 121.9, 137.8, 143.3]], [190, [-90.3, -84.8, -70.2, -65.4, -49.9, -43.7, -28.5, -23.2, -7.7, -2.1, 14.0, 18.9, 33.9, 39.2, 54.8, 59.8, 75.1, 82.0, 97.1, 102.1, 117.4, 123.3, 139.2, 144.7]]] },
}

const flat = (items: readonly Item[]): Item[] => items.flatMap((item) => (item.is === 'group' ? [item, ...flat(item.items)] : [item]))
/** 一处地标的全部顶点和小件的两头 */
function built({ sights, colors }: Shapes, sight: Sight, isHigh = false) {
  const pen = new Pen(), parts = new Parts()
  sight.parts.forEach((own, index) => {
    const { x, z } = spotOf(own.at), items = sights[sight.id]?.parts[index] ?? [], { outline } = plotOf(own)
    pen.within(x, z, radOf(own.turnDeg), () => { layItems({ pen }, items, colors, outline, isHigh) })
    parts.within(x, z, radOf(own.turnDeg), () => { layItems({ parts }, items, colors, outline) })
  })
  return { pen, parts }
}
function* triangles({ position: p, index }: Pen): Generator<[number, number, number][]> {
  for (let i = 0; i < index.length; i += 3) yield [0, 1, 2].map((k) => { const v = (index[i + k] ?? 0) * 3; return [p[v] ?? 0, p[v + 1] ?? 0, p[v + 2] ?? 0] })
}
const toSegmentM = (p: Flat, a: Flat, b: Flat): number => { const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t) }

for (const city of CITIES) {
  const shapes = read<Shapes>(city, 'sight-shapes'), { sights } = read<{ sights: Sight[] }>(city, 'city-sights'), drawn = sights.filter(({ id }) => shapes.sights[id])

  test(`${city}：每处有等级和理由，外框块数对得上，颜色和面都认得`, () => {
    assert.equal(drawn.length, Object.keys(shapes.sights).length, '有一处不在 city-sights.json 里')
    for (const { id, parts } of drawn) {
      const own = shapes.sights[id] ?? assert.fail()
      assert.ok(own.level === 'inferred' && own.why.length > 10, id)
      assert.ok(own.parts.length <= parts.length, id)
      for (const item of flat(own.parts.flat())) {
        if (item.is === 'group') continue
        assert.ok(shapes.colors[item.color ?? ''], `${id} 没有颜色 ${item.color}`)
        if (item.skin) assert.ok(item.skin[0] in KIND, `${id} ${item.skin[0]}`)
        if (item.near) assert.ok(['box', 'post', 'bar'].includes(item.is) && item.near <= 1500, `${id} ${item.is} 不能当小件`)
      }
    }
  })

  test(`${city}：最高处等于登记的高度，高空那份只少不多，不插进地里`, () => {
    for (const sight of drawn) {
      const near = built(shapes, sight).pen, high = built(shapes, sight, true).pen, ys = near.position.filter((_, i) => i % 3 === 1), topM = shapes.sights[sight.id]?.drawnTopM ?? Math.max(...sight.parts.map((part) => part.topM.value))
      assert.ok(near.position.every(Number.isFinite), sight.id)
      assert.ok(Math.abs(ys.reduce((a, b) => Math.max(a, b), 0) - topM) < 1.2, `${sight.id} 画到 ${ys.reduce((a, b) => Math.max(a, b), 0)}，登记 ${topM}`)
      assert.ok(ys.every((y) => y > -0.01), `${sight.id} 插进地里`)
      assert.ok(high.index.length > 0 && high.index.length <= near.index.length, sight.id)
    }
  })

  test(`${city}：露天轨道中线 ${CLEAR_M} m 以内，接触网以下没有东西`, () => {
    const tracks = read<ShanghaiNetwork>(city, 'network').tracks.filter(({ structure }) => structure !== 'underground').map(({ points }) => pathPoints(points))
    for (const sight of drawn) {
      const at = spotOf(sight.parts[0]?.at ?? []), lines = tracks.flatMap((line) => line.slice(1).flatMap((b, i) => { const a = line[i] ?? b; return toSegmentM(at, a, b) < 900 ? [[a, b] as const] : [] }))
      if (lines.length === 0) continue
      const hits = (p: Flat, highM: number) => highM < WIRE_M && lines.some(([a, b]) => toSegmentM(p, a, b) < CLEAR_M)
      const { pen, parts } = built(shapes, sight)
      for (const [a = [0, 0, 0], b = a, c = a] of triangles(pen)) if (Math.min(a[1], b[1], c[1]) < WIRE_M) {
        const steps = Math.max(1, Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[2] - a[2]), Math.hypot(c[0] - a[0], c[2] - a[2])) / 1.5))
        for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) { const u = i / steps, v = j / steps, at3 = [0, 1, 2].map((k) => (a[k] ?? 0) * (1 - u - v) + (b[k] ?? 0) * u + (c[k] ?? 0) * v); assert.ok(!hits({ x: at3[0] ?? 0, z: at3[2] ?? 0 }, at3[1] ?? 0), `${sight.id} 碰到轨道 ${at3.map(Math.round).join()}`) }
      }
      for (const { list } of parts.all()) for (let i = 0; i < list.length; i += 16) {
        const [x = 0, y = 0, z = 0, , dx = 0, dy = 0, dz = 0, , wide = 0, high = 0] = list.slice(i, i + 16), steps = Math.max(1, Math.ceil(Math.hypot(dx, dz)))
        for (let k = 0; k <= steps; k++) for (const s of [-0.5, 0, 0.5]) for (const t of [-0.5, 0, 0.5]) assert.ok(!hits({ x: x + dx * k / steps + wide * s, z: z + dz * k / steps + high * t }, y + dy * k / steps), `${sight.id} 有小件碰到轨道`)
      }
    }
  })

  for (const sight of drawn.filter(({ id }) => RAILS[id])) test(`${city}：${sight.id} 的柱子和墙让开国铁股道`, () => {
    const { railM, cuts } = RAILS[sight.id] ?? assert.fail(), own = sight.parts[0] ?? assert.fail(), items = shapes.sights[sight.id]?.parts[0] ?? [], pen = new Pen(), parts = new Parts(), { outline } = plotOf(own)
    layItems({ pen }, items, shapes.colors, outline); layItems({ parts }, items, shapes.colors, outline)
    const check = (x: number, y: number, z: number, reachM = 0) => { if (y > railM + 0.1 && y < railM + 7.5) for (const [at, rails] of cuts) if (Math.abs(x - at) < 3) for (const rail of rails) assert.ok(Math.abs(z - rail) > CLEAR_M + reachM, `${sight.id} 压着股道：x ${x.toFixed(1)} y ${y.toFixed(1)} z ${z.toFixed(1)}`) }
    for (const [a = [0, 0, 0], b = a, c = a] of triangles(pen)) if (Math.min(a[1], b[1], c[1]) < railM + 7.5) {
      const steps = Math.max(1, Math.ceil(Math.max(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2])) / 1.5))
      for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) { const u = i / steps, v = j / steps, [x = 0, y = 0, z = 0] = [0, 1, 2].map((k) => (a[k] ?? 0) * (1 - u - v) + (b[k] ?? 0) * u + (c[k] ?? 0) * v); check(x, y, z) }
    }
    let posts = 0
    for (const { list } of parts.all()) for (let i = 0; i < list.length; i += 16) { const [x = 0, y = 0, z = 0, , dx = 0, dy = 0, dz = 0, , wide = 0] = list.slice(i, i + 16); posts++; for (let k = 0; k <= 20; k++) check(x + dx * k / 20, y + dy * k / 20, z + dz * k / 20, wide / 2) }
    assert.ok(posts > 10, `${sight.id} 没有柱子`)
  })
}
