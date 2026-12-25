import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Color, Raycaster, Vector3 } from 'three'
import { roamingOf } from '../../src/app/atlas-lines.ts'
import { boardsFor, looksFor } from '../../src/app/metro-stations.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { LINE_COLOURS } from '../../src/world/city-lines.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { zoomSceneOf } from '../../src/world/city-view.ts'
import { createExterior, createRoutePath, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { CHASE_AT, createZoomRig } from '../../src/world/zoom.ts'
import { berthAt, heights, IN, network, pointsOf, routes, sided, type Point } from './metro-platforms.shared.ts'

// 车站认得出来：每站有线路色、站名、方向和可换的线；宝山路分方向写站台号，港城路同层两条轨道，西岑折扇屋顶。
const roaming = roamingOf(network), boardOf = boardsFor(network, (station) => roaming.transfersAt(routes, station))
const dressed = (id: string): ExteriorPath => { const looks = looksFor(routes.route(id).info, undefined); return createRoutePath(routes.route(id), heights.along(id), berthAt(id), routes.route(id).info.stops.map(({ station }) => looks.lookOf(station))) }
const inkOf = (line: string): string => { const { r, g, b } = new Color(LINE_COLOURS[line]); return [r, g, b].map((c) => Math.fround(c).toFixed(3)).join() }
/** aheadM 是从停车点往前挪多少再看 */
function seen(path: ExteriorPath, id: string, station: string, aheadM = 0, lidM: number = IN.lidM): { readonly points: Point[]; readonly quads: number } {
  const exterior = createExterior({ path, vehicle: shapeOf(fleetOf(id)), uniforms: createCityUniforms() }), m = routes.route(id).stop(station).m + aheadM
  exterior.update({ frontM: m, doorProgress: 0, origin: path.frame.at(m), ...IN, lidM })
  const points = pointsOf(exterior.way, path, m), quads = exterior.way.geometry.drawRange.count / 6
  exterior.dispose()
  return { points, quads }
}
const XICEN = '17-hongqiao-railway-station-to-xicen', TO_GANG = '6-oriental-sports-center-to-gangcheng-road', TO_JILONG = '10-hongqiao-railway-station-to-jilong-road', NORTH = '1-xinzhuang-to-fujin-road'

test('普通车站也有本线的颜色，只在有站台的一侧；不给颜色就没有', () => {
  for (const [id, station, line, side] of [['4-inner', '4/baoshan-road', '4', 1], ['4-outer', '4/baoshan-road', '4', -1], [NORTH, '1/xujiahui', '1', null], ['8-shiguang-road-to-shendu-highway', '8/peoples-square', '8', null]] as const) {
    const ink = seen(dressed(id), id, station, -60).points.filter(({ colour }) => colour === inkOf(line))
    assert.ok(ink.length > 20, `${id} ${station} 只有 ${ink.length} 点`)
    if (side) assert.ok(ink.every(({ lateral }) => lateral * side > 1.4), `${id} 另一侧也涂了`)
    assert.equal(seen(sided(id), id, station, -60).points.filter(({ colour }) => colour === inkOf(line)).length, 0)
  }
})

test('西岑的折扇屋顶：越往外折得越高，别的站没有', () => {
  const roofAt = (id: string, station: string) => seen(dressed(id), id, station, -60).points.filter(({ height, lateral }) => height > 4.9 && height < 9 && Math.abs(lateral) < 9.5)
  const fan = roofAt(XICEN, '17/xicen'), swing = (from: number, to: number) => { const h = fan.filter(({ lateral }) => Math.abs(lateral) >= from && Math.abs(lateral) < to).map(({ height }) => height); return Math.max(...h) - Math.min(...h) }
  assert.ok(Math.max(...fan.map(({ height }) => height)) > 6.8)
  assert.ok(swing(3, 4) < 1 && swing(7.5, 9) > 1.6, `里 ${swing(3, 4)} 外 ${swing(7.5, 9)}`)
  assert.ok(Math.max(...roofAt(XICEN, '17/oriental-land').map(({ height }) => height)) < 5.5)
})

test('港城路：同一层对面还有一条轨道，两条线的颜色都有，6 号线和 10 号线看都一样', () => {
  for (const [id, station, own, mate] of [[TO_GANG, '6/gangcheng-road', '6', '10'], [TO_JILONG, '10/gangcheng-road', '10', '6']] as const) {
    const { points } = seen(dressed(id), id, station, -60), far = points.filter(({ lateral }) => Math.abs(lateral) > 9)
    assert.ok(far.some(({ height }) => Math.abs(height) < 0.01), `${station} 对面没有钢轨`)
    for (const line of [own, mate]) assert.ok(points.some(({ colour }) => colour === inkOf(line)), `${station} 没有 ${line} 号线的颜色`)
  }
  assert.ok(!seen(dressed(TO_GANG), TO_GANG, '6/hangjin-road', -60).points.some(({ lateral, height }) => Math.abs(lateral) > 9 && Math.abs(height) < 0.01))
})

test('站牌：站名、方向、可换的线、示意都有；宝山路按方向写站台号，不知道的站不写', () => {
  const at = (id: string, station: string) => boardOf(routes.route(id).info, station), chips = (id: string, station: string) => at(id, station).dress?.transfers.map(({ label }) => label)
  const inner = at('4-inner', '4/baoshan-road'), outer = at('4-outer', '4/baoshan-road')
  assert.deepEqual([inner.title, inner.toward, inner.dress?.platform], ['宝山路', '内圈', '3 号站台'])
  assert.deepEqual([outer.toward, outer.dress?.platform], ['外圈', '1 号站台'])
  assert.deepEqual([at('3-north-jiangyang-road-to-shanghai-south-railway-station', '3/baoshan-road').dress?.platform, at(NORTH, '1/xujiahui').dress?.platform], ['2 号站台', null])
  assert.deepEqual([chips('4-inner', '4/baoshan-road'), chips(NORTH, '1/xujiahui'), chips(XICEN, '17/xicen')], [['3'], ['9', '11'], []])
  assert.deepEqual([inner.dress?.transferText, at(TO_GANG, '6/gangcheng-road').dress?.transferText], ['附近可换', '同层换乘'])
  for (const { id, stops } of roaming.routes) for (const { station } of stops) {
    const { title, toward, note, dress } = boardOf(routes.route(id).info, station)
    assert.ok(title && toward && note.includes('示意') && dress && dress.transfers.length <= 5, `${id} ${station}`)
  }
})

test('柱子、长椅、站棚不挡车：从侧后方看，车头两节照样看得到；最密的站也装得下', () => {
  for (const [id, station] of [['4-inner', '4/baoshan-road'], [TO_GANG, '6/gangcheng-road'], [XICEN, '17/xicen'], ['16-longyang-road-to-dishui-lake', '16/longyang-road'], [NORTH, '1/xujiahui']] as const) {
    const path = dressed(id), { m } = routes.route(id).stop(station), where = zoomSceneOf(path, m, eyeOf(path.frame, m)), rig = createZoomRig(), origin = path.frame.at(m), vehicle = shapeOf(fleetOf(id))
    rig.jump(CHASE_AT)
    for (let i = 0; i < 400; i++) rig.advance(1 / 60, where)
    const pose = rig.pose(where), eye = new Vector3(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z), ray = new Raycaster(), exterior = createExterior({ path, vehicle, uniforms: createCityUniforms() })
    exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 1.05, isAlone: true })
    // 站棚从车头后面这么远才开始，短车按比例，和原来的示意站台相同
    let clear = 0, tried = 0
    for (let back = 3; back < Math.min(48, vehicle.lengthM * 0.26); back += 3) for (const height of [2.4, 3.7]) {
      const [x, y, z] = path.frame.at(m - back).place(vehicle.widthM / 2 - 0.1, height), way = new Vector3(x - origin.x, y - origin.y, z - origin.z).sub(eye)
      ray.set(eye, way.clone().normalize())
      ray.far = way.length() - 0.3
      tried++
      if (ray.intersectObject(exterior.way).length === 0) clear++
    }
    assert.ok(clear / tried > 0.85, `${station} 只看得到 ${clear} / ${tried}`)
    assert.ok(exterior.way.geometry.drawRange.count / 6 < WAY_QUADS * 0.85)
    exterior.dispose()
  }
})

test('10 号线开到新江湾城的常态交路，站牌写往新江湾城；折返点外面和地图交路照旧写基隆路', () => {
  const { info } = routes.route('10-hangzhong-road-to-jilong-road'), toward = (station: string, service?: string) => boardOf(info, station, service).toward
  assert.match(toward('10/yuyuan-garden', 'turnback'), /新江湾城/)
  assert.doesNotMatch(toward('10/xinjiangwancheng', 'turnback'), /基隆路/)
  assert.deepEqual([toward('10/yuyuan-garden', 'all'), toward('10/gangcheng-road', 'turnback')].map((words) => words.includes('基隆路')), [true, true])
})
