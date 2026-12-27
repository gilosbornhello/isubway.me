import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { cutRibbons, cutRuns, FACE, holeGeometry, trenchGeometry, type CutRun } from '../../src/world/city-cut.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'

// 纽约的露天路堑列车不在也敞着：洞有多宽，槽壁就得有多宽，只在平桥和盖顶处合上。

const read = <T>(name: string): T => JSON.parse(readFileSync(`data/newyork/${name}.json`, 'utf8')) as T // 格式各有自己的用例查
const network = read<ShanghaiNetwork>('network'), rise = read<TrackRise>('track-rise'), runs = cutRuns(network, createTrackHeights(network, rise), rise)
const longOf = ({ spots }: CutRun): number => (spots.at(-1)?.m ?? 0) - (spots[0]?.m ?? 0)

test('写明是路堑的轨道几乎都敞着，没写的浅埋地铁不掀开', () => {
  const cuts = runs.filter(({ track }) => network.tracks[track]?.isCutting)
  // 路堑一共 25.3 km，两头往地下去、埋深过 5 m 的几截不算
  assert.ok(cuts.reduce((sum, run) => sum + longOf(run), 0) > 21_000)
  assert.ok(runs.filter(({ track }) => network.tracks[track]?.structure === 'underground').reduce((sum, run) => sum + longOf(run), 0) < 2500)
  for (const { spots } of runs) for (const { y } of spots) assert.ok(y <= -0.1 && y >= -5.01, `${y}`)
})
test('洞避开每一座平桥，桥外一处不漏', () => {
  let openM = 0, lidM = 0
  for (const run of runs) {
    const position = holeGeometry([run]).getAttribute('position')
    // 每块洞四个角，前两个在左边：长度加起来就是敞着多长
    let dugM = 0
    for (let i = 0; i < position.count; i += 4) dugM += Math.hypot((position.getX(i) + position.getX(i + 3) - position.getX(i + 1) - position.getX(i + 2)) / 2, (position.getZ(i) + position.getZ(i + 3) - position.getZ(i + 1) - position.getZ(i + 2)) / 2)
    const from = run.spots[0]?.m ?? 0, to = run.spots.at(-1)?.m ?? 0, marks = run.lids.map(([a, b]) => [Math.max(a, from), Math.min(b, to)] as const).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])
    let coveredM = 0, last = -Infinity
    for (const [a, b] of marks) { coveredM += Math.max(0, b - Math.max(a, last)); last = Math.max(last, b) }
    assert.ok(Math.abs(dugM - (longOf(run) - coveredM)) < 1 + longOf(run) * 0.02, `轨道 ${run.track}：挖了 ${dugM.toFixed(1)} m，该挖 ${(longOf(run) - coveredM).toFixed(1)} m`)
    openM += dugM; lidM += coveredM
  }
  assert.ok(openM > 25_000 && lidM > 2000, `${openM} ${lidM}`)
})
test('洞的边都压在墙头底下或者接着旁边一股，看不穿', () => {
  for (const { spots } of runs) for (const { sides } of spots) for (const { atM, isShared, platform } of sides) {
    assert.ok(isShared ? atM < 9.2 : atM === 2.75 || atM === 5.75)
    if (platform) assert.ok(platform[1] - platform[0] > 0.6 && platform[1] === atM)
  }
})
test('洞口只立在槽的尽头：左右都敞着的当中不立', () => {
  const newkirk = runs.find(({ track }) => track === 1811) // B 线往北，纽科克站北头，只有这一股写成地下
  assert.deepEqual(newkirk?.portals, [false, false])
})
test('全城一共不到四万个三角形，远处的深色带也在平桥处断开', () => {
  const trench = trenchGeometry(runs), hole = holeGeometry(runs)
  assert.ok(((trench.index?.count ?? 0) + (hole.index?.count ?? 0)) / 3 < 40_000)
  assert.ok(cutRibbons(runs, [0, 0, 0]).length > runs.length)
  const trim = trench.getAttribute('trim')
  for (let i = 0; i < trim.count; i += 97) assert.ok(trim.getZ(i) <= FACE.plain + FACE.lidded)
})
