import assert from 'node:assert/strict'
import { test } from 'node:test'
import { doorOf } from '../../src/line/metro-doors.ts'
import { berthKindOf } from '../../src/line/metro-forms.ts'
import { ROOFS, WALLS } from '../../src/line/station-styles.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { createKit } from '../../src/world/station-pen.ts'
import { drawRoof } from '../../src/world/station-roofs.ts'
import { drawWall, paintOf } from '../../src/world/station-walls.ts'
import type { Pen } from '../../src/world/track-mesh.ts'
import { network } from './metro-platforms.shared.ts'
import { styledPath } from './station-layout.shared.ts'

// 车站的布局：站台多宽、东西摆在哪；墙和顶每一种都不一样，也不垂到车和人的高度。

const own = new Set(network.lines.map(({ id }) => id)), all = network.routes.filter(({ line }) => own.has(line))

test('全网每座站：岛式侧式照站台形式资料，不按开门侧推；楼梯、长椅、柱子在站台里面，让出黄线后的通道，互相不压', () => {
  let count = 0
  for (const { id, stops } of all) {
    const path = styledPath(id)
    stops.forEach(({ station }, index) => {
      const hall = hallOf(path, index, path.stopsM[index] ?? assert.fail()) // 画面照这份立站台
      count++
      for (const side of hall.sides) {
        assert.ok(side.farM > side.nearM + 3.5 && side.farM < 15, `${id} ${station} 宽 ${side.farM}`)
        assert.equal(side.isIsland, hall.sides.length === 1 && !hall.isNarrow && berthKindOf(id, station, doorOf(id, station).side) === 'island', `${id} ${station} 岛式侧式弄反了`)
        // 岛的另一边是轨道；侧式站的轨道和对面站台在开门的另一边
        if (side.isIsland) assert.equal(Math.sign(hall.trackM ?? 0), side.side, `${id} ${station} 另一条轨道不在站台那边`)
        else if (hall.trackM !== null) assert.deepEqual([Math.sign(hall.trackM), hall.across?.side], [-side.side, -side.side], `${id} ${station} 对面站台画反了`)
        for (const [i, a] of side.blocks.entries()) {
          assert.ok(a.nearM >= 4.4 && a.farM <= side.farM - 0.05 && a.fromM >= hall.fromM && a.toM <= hall.toM, `${id} ${station} ${a.kind} 出了站台或占了通道 ${JSON.stringify(a)}`)
          for (const b of side.blocks.slice(i + 1)) assert.ok(a.toM <= b.fromM || b.toM <= a.fromM || a.farM <= b.nearM || b.farM <= a.nearM, `${id} ${station} ${a.kind} 压着 ${b.kind}`)
        }
        assert.ok(side.blocks.some(({ kind }) => kind === 'stair'), `${id} ${station} 没有楼梯`)
      }
    })
  }
  assert.equal(count, 1180)
})

test('从左右推会画错的站：开右的岛、开左的侧、分方向的港城路', () => {
  const at = (id: string, station: string) => {
    const stops = stopsOf(id), index = stops.findIndex((stop) => stop.station === station), path = styledPath(id), hall = hallOf(path, index, path.stopsM[index] ?? NaN)
    return [hall.sides.map(({ side, isIsland }) => `${side < 0 ? '左' : '右'}${isIsland ? '岛' : '侧'}`).join(), Math.sign(hall.trackM ?? 0)]
  }
  for (const [id, station, kind, track] of [
    ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3/north-jiangyang-road', '左侧', 1], ['3-north-jiangyang-road-to-shanghai-south-railway-station', '3/north-jiangyang-road', '右侧', -1], ['11-disney-resort-to-huaqiao', '11/huaqiao', '右侧', -1],
    ['7-meilan-lake-to-huamu-road', '7/huamu-road', '右岛', 1], ['9-shanghai-songjiang-railway-station-to-caolu', '9/caolu', '右岛', 1], ['17-xicen-to-hongqiao-railway-station', '17/hongqiao-railway-station', '右岛', 1], ['10-jilong-road-to-hangzhong-road', '10/hangzhong-road', '右岛', 1],
    ['18-hangtou-to-kangwen-road', '18/longyang-road', '左岛', -1], ['18-hangtou-to-kangwen-road', '18/yuqiao', '左侧', 0], ['11-huaqiao-to-disney-resort', '11/caoyang-road', '左侧', 0], ['14-guiqiao-road-to-fengbang', '14/caoyang-road', '右侧', 0], ['14-fengbang-to-guiqiao-road', '14/caoyang-road', '左岛', -1],
    ['6-oriental-sports-center-to-gangcheng-road', '6/gangcheng-road', '右岛', 1], ['6-gangcheng-road-to-oriental-sports-center', '6/gangcheng-road', '右侧', -1],
  ] as const) assert.deepEqual(at(id, station), [kind, track], `${id} ${station}`)
})
const stopsOf = (id: string) => all.find((route) => route.id === id)?.stops ?? assert.fail(id)

test('同一座站两个方向是同一种造型', () => {
  for (const { id, opposite, stops } of all) {
    const there = styledPath(id), back = styledPath(opposite), others = network.routes.find((route) => route.id === opposite)?.stops ?? []
    stops.forEach(({ station }, i) => {
      const j = others.findIndex((stop) => stop.station === station)
      if (j >= 0) assert.deepEqual(there.looks?.[i]?.design?.style, back.looks?.[j]?.design?.style, `${id} ${station}`)
    })
  }
})

test('每种顶、每种墙的形状都不同，不只是换颜色；顶不低过 4.1 m，墙的凹凸不超过半米', () => {
  const { frame } = styledPath('2-pudong-airport-terminal-1-and-2-to-panxiang-road-shanghai-national-accounting-institute'), range = { fromM: 1000, toM: 1048 }, paint = paintOf({ ink: ['#cccccc', '#884422', '#dddddd', '#999999'] }, 0)
  const shapeOf = (draw: (pen: Pen) => void) => { const spots: (readonly [number, number])[] = []; draw((a, b, c, d) => { for (const { uv } of [a, b, c, d]) spots.push(uv) }); return spots }
  const roofs = ROOFS.map((roof) => shapeOf((pen) => drawRoof(createKit(pen, frame), { range, middleM: 1024, left: -8, right: -3, isUnder: false }, roof, paint)))
  const walls = WALLS.filter((wall) => !['screen', 'rail', 'shell'].includes(wall)).map((wall) => shapeOf((pen) => drawWall(createKit(pen, frame), { range, middleM: 1024, lateral: -8, into: 1, lowM: 1.15, highM: 4.6, relief: 1 }, wall, paint)))
  assert.equal(new Set(roofs.map((spots) => JSON.stringify(spots))).size, ROOFS.length)
  assert.equal(new Set(walls.map((spots) => JSON.stringify(spots))).size, WALLS.length - 3)
  for (const [i, spots] of roofs.entries()) assert.ok(spots.length > 40 && spots.every(([, height]) => height > 4.1), `${ROOFS[i]} 太低`)
  for (const spots of walls) assert.ok(spots.length > 40 && spots.every(([lateral]) => lateral >= -8.001 && lateral < -7.4), '墙凸得太多')
})
