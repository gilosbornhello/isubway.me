import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { openCity, resetCity } from '../../src/line/city-facts.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { text } from '../../src/ui/text.zh.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { createRoutePath, isRoofed, mouthAt, type ExteriorPath } from '../../src/world/exterior-path.ts'
import { readRise } from '../../tools/city-rise.ts'

// 资料写地下、画面里头上却敞着的一截，顶上写“进洞口”。由画面有没有洞顶来定，不认哪座城。

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
afterEach(() => { resetCity() })
test('文字：两处顶栏都写“进洞口”，资料页说明洞口位置和深浅是推定', () => {
  assert.deepEqual([text.atlas.structure.mouth, text.metro.structure.mouth, text.atlas.structure.underground, text.metro.structure.underground], ['进洞口', '进洞口', '地下', '地下'])
  assert.match(text.zoom.mouth, /进洞口.*地下.*洞口在哪里、有多深.*推定/)
})
/** 一条直线，每米下降 0.05：20 m 处埋 1 m，100 m 处埋 5 m */
const slope = (lids: ExteriorPath['lids'] = []): ExteriorPath => {
  const at = (m: number) => ({ x: 0, y: -0.05 * m, z: -m, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, headingRad: 0, pitchRad: 0 })
  return { frame: { fromM: -400, toM: 1000, at }, groundY: 0, halls: [], stopsM: [], drawn: null, lids } as unknown as ExteriorPath // 只问高低和平桥，用得到这几格
}
test('敞口的引道没有洞顶，埋到 5 m 才进洞；平桥盖着的一截有顶', () => {
  const plain = slope(), lidded = slope([{ fromM: 40, toM: 60 }])
  assert.deepEqual([-40, 0, 50, 90, 110, 400].map((m) => isRoofed(plain, m)), [false, false, false, false, true, true])
  assert.deepEqual([39, 50, 61].map((m) => isRoofed(lidded, m)), [false, true, false])
})
test('山坡盖住的算有顶：麻雀山洞口以里高出街面，也不写“进洞口”', () => {
  const network = read('moscow/network.json') as ShanghaiNetwork, heights = createTrackHeights(network, readRise('moscow')), routes = createShanghaiRoutes(network)
  const info = network.routes.find(({ stops }) => stops.some(({ station }) => station.endsWith('/vorobyovy-gory'))) ?? assert.fail('没有麻雀山'), path = createRoutePath(routes.route(info.id), heights.along(info.id))
  const spots = Array.from({ length: Math.floor(info.lengthM / 5) }, (_, i) => i * 5).filter((m) => routes.route(info.id).poseAt(m).structure === 'underground'), open = () => spots.filter((m) => !isRoofed(path, m))
  resetCity(); const bare = open()
  resetCity(); openCity({ id: 'moscow', files: { 'span-bridges': read('moscow/span-bridges.json') } }); const hilly = open()
  assert.ok(hilly.length > 0 && hilly.length < bare.length, `${hilly.length} ${bare.length}`)
})

test('出洞写“出洞口”，两处顶栏和资料页都有', () => {
  assert.deepEqual([text.atlas.structure.exit, text.metro.structure.exit], ['出洞口', '出洞口'])
  assert.match(text.zoom.mouth, /出洞口/)
})
test('往下走是进，往上走是出；平桥不算洞口', () => {
  const down = slope([{ fromM: 40, toM: 60 }]), up: ExteriorPath = { ...down, frame: { ...down.frame, at: (m: number) => down.frame.at(200 - m) } }
  assert.deepEqual([10, 39, 61, 90].map((m) => mouthAt(down, m)), ['mouth', 'mouth', 'mouth', 'mouth'])
  assert.deepEqual([110, 139, 161, 190].map((m) => mouthAt(up, m)), ['exit', 'exit', 'exit', 'exit'])
})
test('上海每个洞口，进、出两个方向都写对', (t) => {
  const network = read('shanghai/network.json') as ShanghaiNetwork, heights = createTrackHeights(network, readRise('shanghai')), routes = createShanghaiRoutes(network), names = new Map(network.stations.map(({ id, name }) => [id, name.zh]))
  const counts = new Map<string, { mouth: number; exit: number }>(), wrong: string[] = [], odd: string[] = []
  for (const { id, line, lengthM, stops } of network.routes) {
    const route = routes.route(id), path = createRoutePath(route, heights.along(id)), isUnder = (m: number) => m >= 0 && m <= lengthM && route.poseAt(m).structure === 'underground', isOpen = (m: number) => isUnder(m) && !isRoofed(path, m), own = { mouth: 0, exit: 0 }
    for (let m = 0; m <= lengthM; m += 2) {
      if (!isOpen(m) || isOpen(m - 2)) continue
      let toM = m
      while (isOpen(toM + 2)) toM += 2
      // 这一截前后，哪一头接着洞
      const isRoofBefore = isUnder(m - 2), isRoofAfter = isUnder(toM + 2), said = `${id} ${names.get(stops.filter((stop) => stop.m <= m).at(-1)?.station ?? '')}后 ${Math.round(m)}–${toM} m`
      if (isRoofBefore === isRoofAfter) { odd.push(said); continue }
      const wanted = isRoofAfter ? 'mouth' : 'exit'
      own[wanted]++
      for (let at = m; at <= toM; at += 2) if (mouthAt(path, at) !== wanted) { wrong.push(`${said} 该写 ${wanted}`); break }
      m = toM
    }
    const sum = counts.get(line) ?? { mouth: 0, exit: 0 }
    counts.set(line, { mouth: sum.mouth + own.mouth, exit: sum.exit + own.exit })
  }
  t.diagnostic([...counts].filter(([, { mouth, exit }]) => mouth + exit > 0).map(([line, { mouth, exit }]) => `${line} 号线进 ${mouth} 出 ${exit}`).join('；'))
  if (odd.length > 0) t.diagnostic(`两头一样的：${odd.join('；')}`)
  assert.deepEqual(wrong, [])
  assert.ok([...counts.values()].reduce((sum, { mouth }) => sum + mouth, 0) > 5)
  assert.ok([...counts.values()].reduce((sum, { exit }) => sum + exit, 0) > 5)
})
