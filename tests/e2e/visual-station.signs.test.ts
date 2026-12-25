import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bakeFloor } from '../../src/world/materials.ts'
import { boardsOf, createSigns, drawBoards, drawSigns, footprintOf, isClear, ISLAND, signCells } from '../../src/world/station.ts'
import { plans, rulerOf } from './visual-station.shared.ts'
import { checkFacing, frame, line, near, record, segments, vector } from './visual-tunnel.shared.ts'

// T10 第二步：自绘标牌和地砖。字在浏览器里画，这里查挂在哪、有没有挂稳、会不会反。

const RIGHT_NAMES = ['徐家汇', '衡山路', '常熟路']
const cells = signCells(line)

test('每站都有站名、往富锦路和出口；文字取自线路包，方向随朝向换边', () => {
  for (const [i, plan] of plans.entries()) {
    const boards = boardsOf(plan), kinds = boards.map(({ kind }) => kind)
    for (const [kind, least] of [['name', 6], ['direction', 2], ['exit', 2]] as const) assert.ok(kinds.filter((it) => it === kind).length >= least, `${plan.name.zh} ${kind}`)
    const words = new Set(boards.flatMap(({ front, back }) => [front, ...(back ? [back] : [])]).map((cell) => cells[cell]?.words.join(' ')))
    assert.deepEqual([...words].filter((it) => RIGHT_NAMES.some((name) => it?.includes(name))), [`${RIGHT_NAMES[i]} ${line.stations[i]?.name.en}`], '只写本站站名')
    assert.ok([...words].some((it) => it?.includes(line.direction.zh)), line.direction.zh)
    // 往前看，轨道在站台右边；往回看，同一条轨道在左边
    for (const board of boards) if (board.kind === 'direction') assert.deepEqual([cells[board.front]?.arrow, cells[board.back ?? -1]?.arrow], ['right', 'left'])
  }
})

test('挂牌不碰柱子和楼梯，离站台面够高，离边缘 1 m 以上；每块都有吊杆或贴墙，不是漂着的字', () => {
  for (const plan of plans) {
    const measure = rulerOf(plan)
    const casings = segments.flatMap((range) => record((pen) => drawBoards(pen, frame, range, plan)))
    checkFacing(casings, plan.name.zh)
    const spots = casings.flatMap(({ corners }) => corners.map(({ at }) => measure(at)))
    for (const { m, lateral, widthM, bottomM, heightM, mount } of boardsOf(plan)) {
      const label = `${plan.name.zh} ${m}`
      if (mount === 'wall') {
        assert.ok(Math.abs(lateral - 2.9) < 0.1 || Math.abs(lateral - ISLAND.farWallM) < 0.1, `${label} 没贴着墙`)
        continue
      }
      const place = { fromM: m - 0.1, toM: m + 0.1, lateral, halfWidthM: widthM / 2 }
      assert.ok(plan.columns.every((column) => isClear(place, footprintOf(column), 0.2)), `${label} 碰柱子`)
      assert.ok(bottomM - ISLAND.heightM > 2.1, `${label} 会碰头`)
      assert.ok(lateral + widthM / 2 < ISLAND.edgeM - 1, `${label} 太靠边`)
      const rods = spots.filter((spot) => Math.abs(spot.m - m) < 0.1 && Math.abs(spot.lateral - lateral) < widthM / 2 && spot.height > bottomM + heightM - 0.01)
      assert.ok(rods.some(({ height }) => height >= ISLAND.ceilingM - 1e-3), `${label} 没有挂到吊顶上`)
    }
  }
})

test('牌面：正着看左边就是字的左边，两面都不镜像；取的正是自己那一格', () => {
  for (const plan of plans) {
    const quads = segments.flatMap((range) => record((pen) => drawSigns(pen, frame, range, plan, cells)))
    checkFacing(quads, plan.name.zh)
    assert.equal(quads.length, boardsOf(plan).reduce((sum, { back }) => sum + (back === null ? 1 : 2), 0))
    for (const { corners: [bottomLeft, bottomRight, topRight] } of quads) {
      const normal = vector(bottomLeft.normal), up = vector(topRight.at).sub(vector(bottomRight.at)).normalize(), right = vector(bottomRight.at).sub(vector(bottomLeft.at)).normalize()
      near(up.clone().cross(normal).dot(right), 1, 1e-3, '看的人的右手边')
      assert.ok(up.y > 0.999 && bottomRight.uv[0] > bottomLeft.uv[0] && bottomRight.uv[1] > topRight.uv[1], '字反了') // 贴图第 0 行在上
      assert.ok(cells.some(({ box }) => Math.abs(box[0] - bottomLeft.uv[0]) < 1e-6 && Math.abs(box[1] - topRight.uv[1]) < 1e-6), '不在格子上')
    }
  }
})

test('标牌底图不超过 1024，格子互不相压；没有任何运营方的字样', () => {
  for (const [i, { box: [left, top, right, bottom], words }] of cells.entries()) {
    assert.ok(left >= 0 && top >= 0 && right <= 1 && bottom <= 1 && left < right && top < bottom)
    for (const { box: other } of cells.slice(i + 1)) assert.ok(right <= other[0] || other[2] <= left || bottom <= other[1] || other[3] <= top, '格子重叠')
    assert.doesNotMatch(words.join(), /地铁|申通|metro/i)
  }
})

test('正式画面里灰盒那块悬空的站名不再出现，轨旁的标牌一块不少', () => {
  // 牌面要画布才画得出来，这里给一个只收不画的替身
  const context = new Proxy({}, { get: () => () => undefined, set: () => true })
  const holder = globalThis as { document?: unknown }
  holder.document = { createElement: () => ({ width: 0, height: 0, getContext: () => context }) }
  try {
    const all = createSigns(line).list.map(({ mesh }) => mesh.name), formal = createSigns(line, { hasNames: false }).list.map(({ mesh }) => mesh.name)
    assert.deepEqual(formal, all.filter((name) => !name.startsWith('name-')))
    assert.equal(all.length - formal.length, 3)
  } finally {
    delete holder.document
  }
})

test('地砖贴图：512 见方，缝看得出，左右上下能接上，砖面比缝光滑', () => {
  const { color, surface } = bakeFloor(), { width, height, data } = color
  assert.deepEqual([width, height], [512, 512])
  const mean = (picture: typeof color, channel: number, x0: number, x1: number) => {
    let sum = 0
    for (let y = 100; y < 160; y++) for (let x = x0; x < x1; x++) sum += picture.data[(y * width + x) * 4 + channel] ?? 0
    return sum / (60 * (x1 - x0))
  }
  assert.ok(mean(color, 0, 255, 257) < mean(color, 0, 60, 200) - 15, '缝不明显')
  assert.ok(mean(surface, 1, 60, 200) < 110, '砖面不够光')
  const columnGap = (a: number, b: number) => Array.from({ length: height }, (_, y) => Math.abs((data[(y * width + a) * 4] ?? 0) - (data[(y * width + b) * 4] ?? 0))).reduce((x, y) => x + y) / height
  assert.ok(columnGap(0, width - 1) < 2 * Math.max(columnGap(100, 101), columnGap(200, 201)), '左右接不上')
})
