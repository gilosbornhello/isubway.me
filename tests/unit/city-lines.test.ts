import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Mesh, PerspectiveCamera, Vector3 } from 'three'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { chooseLabels, type LabelSpot } from '../../src/world/city-labels.ts'
import { createNetworkLines, LINE_COLOURS, LINE_LEVELS_M, stationSpots } from '../../src/world/city-lines.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createSpots } from '../../src/world/city-spots.ts'
import { WHOLE } from '../../src/world/city-view.ts'
import { readRise } from '../../tools/city-rise.ts'

const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), heights = createTrackHeights(network, readRise('shanghai'))

test('每条线都有自己的颜色，互相分得开，不照抄资料里的运营色', () => {
  const colours = network.lines.map(({ id }) => LINE_COLOURS[id] ?? assert.fail(`${id} 没有颜色`))
  assert.equal(new Set(colours).size, 19)
  network.lines.forEach(({ id, colour }) => assert.notEqual(`#${(LINE_COLOURS[id] ?? 0).toString(16).padStart(6, '0')}`, colour.value.toLowerCase()))
})

test('车站都落在自己线路的轨道上，每线每站一处', () => {
  const spots = stationSpots(network, routes, heights)
  assert.equal(spots.length, network.lines.reduce((sum, { stations }) => sum + stations.length, 0))
  for (const { id, line, x, z } of spots.filter((_, i) => i % 17 === 0)) {
    const route = network.routes.find((r) => r.line === line && r.stops.some((s) => s.station === id)) ?? assert.fail(id)
    assert.ok(routes.route(route.id).project(x, z).offsetM < 1, id)
  }
})

test('全网线路合成很少几次绘制；单独突出一条不重建', () => {
  const lines = createNetworkLines({ network, routes, heights, uniforms: createCityUniforms() }), before = lines.group.children.length
  assert.ok(before <= 4, `${before} 次绘制`)
  lines.highlight('11')
  lines.setPresence(0.5)
  assert.equal(lines.group.children.length, before)
  lines.highlight(null)
  let freed = 0
  lines.group.traverse((o) => { if ('geometry' in o) (o.geometry as EventTarget & { addEventListener(type: 'dispose', f: () => void): void }).addEventListener('dispose', () => freed++) })
  lines.dispose()
  assert.equal(freed, before)
})

/** 与正式页面看全城时相同：从南面高处往下看 */
function wholeCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera(40, 1920 / 980, 400, 700_000)
  camera.position.set(WHOLE.x, 80_000, WHOLE.z + 45_000)
  camera.lookAt(WHOLE.x, 0, WHOLE.z)
  camera.updateMatrixWorld()
  return camera
}
test('看全城时只标主要的几处：正在跑的、换乘多的、各头最远的终点；标签躲开线路', () => {
  const lines = createNetworkLines({ network, routes, heights, uniforms: createCityUniforms() }), spots = createSpots({ stations: lines.spots, places: [] })
  const view = { distanceM: 92_000, focus: WHOLE, train: { x: 0, y: -10, z: 0, text: '你的列车' }, own: ['1/changshu-road'], line: null }
  const picked = spots.pick(view), camera = wholeCamera(), shown = chooseLabels(picked, camera, 1920, 980, 12, lines.samples)
  assert.ok(picked.length < 60, `${picked.length} 个候选`)
  assert.ok(shown.length >= 8 && shown.length <= 12, `${shown.length}`)
  assert.ok(shown.some(({ kind }) => kind === 'train') && shown.some(({ text }) => text === '常熟路'))
  // 最远的两头一定标出来；这一趟别的站离得太近，不标
  for (const text of ['西岑', '滴水湖']) assert.ok(shown.some((label) => label.text === text), text)
  assert.equal(spots.pick({ ...view, own: ['1/hengshan-road', '1/changshu-road'] }).filter(({ kind }) => kind === 'own').length, 1)
  // 四面八方都有，不全挤在市中心
  assert.ok(Math.max(...shown.map(({ x }) => x)) - Math.min(...shown.map(({ x }) => x)) > 700)
  const at = lines.samples.map(({ x, y, z }) => { const p = new Vector3(x, y, z).project(camera); return { x: (p.x + 1) / 2 * 1920, y: (1 - p.y) / 2 * 980 } })
  const covered = (label: { x: number; y: number; widthPx: number; heightPx: number }) => at.filter((p) => Math.abs(p.x - label.x) < label.widthPx / 2 && Math.abs(p.y - label.y) < label.heightPx / 2).length
  for (const label of shown.filter(({ kind }) => kind === 'station')) assert.ok(covered(label) <= 2, `${label.text} 盖住 ${covered(label)} 处线路`)
  lines.dispose()
})

test('磁浮画在图上就标明单列，位置在它自己的线上；只看某条线时不标，也不混进站名', () => {
  const lines = createNetworkLines({ network, routes, heights, uniforms: createCityUniforms() }), spots = createSpots({ stations: lines.spots, places: [], asides: lines.asides })
  const view = { distanceM: 92_000, focus: WHOLE, train: { x: 0, y: -10, z: 0, text: '你的列车' }, own: ['1/changshu-road'], line: null, asideText: (name: string) => `${name}（单列）` }
  const shown = chooseLabels(spots.pick(view), wholeCamera(), 1920, 980, 13, lines.samples)
  assert.equal(shown.filter(({ kind, text }) => kind === 'aside' && text === '磁浮线（单列）').length, 1, shown.map(({ text }) => text).join())
  const [spot] = lines.asides
  assert.ok(spot && lines.asides.length === 1 && routes.route('maglev-longyang-road-to-pudong-airport-terminal-1-and-2').project(spot.x, spot.z).offsetM < 1)
  assert.ok(lines.spots.every(({ line }) => line !== 'maglev'))
  assert.ok(!spots.pick({ ...view, line: '2' }).some(({ kind }) => kind === 'aside'))
  lines.dispose()
})

test('标签：不出画面、不在背后、互不相压，要紧的先占位', () => {
  const camera = new PerspectiveCamera(40, 1920 / 1080, 1, 100_000)
  camera.position.set(0, 1000, 1000)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  const spots: LabelSpot[] = [
    { id: 'behind', text: '背后', x: 0, y: 0, z: 5000, weight: 9 },
    { id: 'minor', text: '次要', x: 4, y: 0, z: 0, weight: 1 },
    { id: 'major', text: '当前站', x: 0, y: 0, z: 0, weight: 5 },
    { id: 'aside', text: '旁边', x: 300, y: 0, z: 0, weight: 1 },
    ...Array.from({ length: 400 }, (_, i) => ({ id: `s${i}`, text: '人民广场', x: (i % 20) * 60 - 600, y: 0, z: Math.floor(i / 20) * 60 - 600, weight: 0.1 })),
  ]
  const shown = chooseLabels(spots, camera, 1920, 1080, 24)
  const ids = shown.map(({ id }) => id)
  assert.ok(ids.includes('major') && ids.includes('aside') && !ids.includes('minor') && !ids.includes('behind'), ids.join())
  assert.ok(shown.length <= 24)
  for (const a of shown) for (const b of shown) if (a !== b) assert.ok(Math.abs(a.x - b.x) >= (a.widthPx + b.widthPx) / 2 || Math.abs(a.y - b.y) >= (a.heightPx + b.heightPx) / 2, `${a.id} 压住 ${b.id}`)
})

test('镜头越高线画得越简，偏差不到三分之一个像素；降下来换回原样', () => {
  const lines = createNetworkLines({ network, routes, heights, uniforms: createCityUniforms() }), drawn = () => lines.group.children.slice(0, 2).map((child) => (child instanceof Mesh ? child.geometry : assert.fail('不是网格')))
  const sizes = () => drawn().reduce((sum, { index }) => sum + index.count / 3, 0), at = (geometry: Mesh['geometry']) => { const own = geometry.getAttribute('position'); return Array.from({ length: own.count / 2 }, (_, i) => ({ x: own.getX(i * 2), y: own.getY(i * 2), z: own.getZ(i * 2) })) }
  lines.setPresence(1, 0)
  const near = drawn(), full = near.map(at), counts = [sizes()]
  for (const eyeM of LINE_LEVELS_M) {
    lines.setPresence(1, eyeM)
    counts.push(sizes())
    drawn().forEach((geometry, part) => {
      // 留下的点都是原来的点，次序不变；去掉的每一点离留下的那一段都很近
      const kept = at(geometry), all = full[part] ?? []
      let next = 0
      const spots = kept.map((p) => { while (next < all.length && (all[next]?.x !== p.x || all[next]?.y !== p.y || all[next]?.z !== p.z)) next++; assert.ok(next < all.length); return next++ })
      spots.forEach((to, i) => {
        const from = spots[i - 1] ?? to, a = all[from], b = all[to]
        for (let k = from + 1; k < to; k++) {
          const p = all[k]
          if (!a || !b || !p) return assert.fail()
          const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy + (p.z - a.z) * dz) / (dx * dx + dy * dy + dz * dz || 1)))
          assert.ok(Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t, p.z - a.z - dz * t) <= eyeM / 4000 + 0.02, `${eyeM} 米高`) // 顶点存成单精度，几十公里外差到厘米
        }
      })
    })
  }
  counts.forEach((count, i) => { if (i > 0) assert.ok(count < (counts[i - 1] ?? 0), counts.join(' ')) })
  assert.ok((counts.at(-1) ?? Infinity) < 20_000, counts.join(' '))
  lines.setPresence(1, 0)
  assert.deepEqual(drawn(), near)
  lines.dispose()
})
