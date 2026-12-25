import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Raycaster, Vector3, type Mesh } from 'three'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { eyeOf } from '../../src/world/camera.ts'
import { zoomSceneOf } from '../../src/world/city-view.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { CHASE_AT, createZoomRig } from '../../src/world/zoom.ts'
import { IN, routes, sided } from './metro-platforms.shared.ts'
import { exteriorAt, hallDots, quadsOf, styledPath } from './station-halls.shared.ts'

// 车站的层次：墙、顶、柱、楼梯、站楼都在，不碰车、不挡镜头，地上地下都装得下，走远了换下一座。

const NORTH = '1-xinzhuang-to-fujin-road', LOOK = { doorProgress: 0, ...IN } as const

test('地下：站台比原来深，有顶、有楼梯，露天才有的站楼没有；高架：桥下有站楼通到地面，对面还有一座站台', () => {
  const deep = styledPath(NORTH), under = exteriorAt(deep, NORTH), { m } = routes.route(NORTH).stop('1/xujiahui')
  under.update({ frontM: m, origin: deep.frame.at(m), ...LOOK })
  const inside = hallDots(under, deep, m, -120, 0)
  assert.ok(inside.some(({ lateral }) => lateral < -10), '没有往里的一半')
  assert.ok(inside.some(({ height }) => height > 4.5), '没有顶')
  under.dispose()
  const id = '3-shanghai-south-railway-station-to-north-jiangyang-road', high = styledPath(id), open = exteriorAt(high, id), stopM = routes.route(id).stop('3/chifeng-road').m
  open.update({ frontM: stopM, origin: high.frame.at(stopM), ...LOOK })
  const dots = hallDots(open, high, stopM, -150, 0)
  assert.ok(dots.some(({ height }) => height < -9), '站楼没有落地')
  assert.ok(dots.some(({ lateral, height }) => lateral < -6 && height > 4), '对面没有站棚')
  open.dispose()
})

test('不给造型就和以前一样：没有车站网格，线路网格一块不差', () => {
  const plain = sided(NORTH), exterior = exteriorAt(plain, NORTH), { m } = routes.route(NORTH).stop('1/xujiahui')
  exterior.update({ frontM: m, origin: plain.frame.at(m), ...LOOK })
  assert.deepEqual(quadsOf(exterior), [])
  exterior.dispose()
})

test('只留最近的两座站；开过去就换，来回同一处画得一样；拆掉以后几何都释放', () => {
  const id = '4-inner', path = styledPath(id), exterior = exteriorAt(path, id), route = routes.route(id), { m } = route.stop('4/baoshan-road')
  const show = (frontM: number) => { exterior.update({ frontM, origin: path.frame.at(frontM), ...LOOK }); return hallDots(exterior, path, m, -60, 0).map(({ lateral, height }) => `${lateral.toFixed(2)},${height.toFixed(2)}`).sort().join(' ') }
  const first = show(m)
  assert.equal(exterior.halls.length, 2)
  assert.notEqual(show(m + 5000), first)
  assert.equal(show(m), first)
  // 环线多绕一圈，还是同一座站
  exterior.update({ frontM: m + route.lengthM, origin: path.frame.at(m + route.lengthM), ...LOOK })
  assert.ok(Math.max(...quadsOf(exterior)) > 500)
  let freed = 0
  for (const mesh of exterior.halls as readonly Mesh[]) mesh.geometry.addEventListener('dispose', () => { freed++ })
  exterior.dispose()
  assert.equal(freed, 2)
})

test('跟车镜头看得到车头两节，长短车、左右站台、有特色的站都一样', () => {
  for (const [id, station] of [['4-inner', '4/baoshan-road'], ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3/dabaishu'], ['6-oriental-sports-center-to-gangcheng-road', '6/gangcheng-road'], ['17-hongqiao-railway-station-to-xicen', '17/xicen'],
    ['8-shendu-highway-to-shiguang-road', '8/jiangyue-road'], ['16-longyang-road-to-dishui-lake', '16/luoshan-road'], [NORTH, '1/xujiahui'], [NORTH, '1/xinzhuang'], ['pujiang-shendu-highway-to-huizhen-road', 'pujiang/minrui-road'], ['9-shanghai-songjiang-railway-station-to-caolu', '9/sijing']] as const) {
    const path = styledPath(id), { m } = routes.route(id).stop(station), where = zoomSceneOf(path, m, eyeOf(path.frame, m)), rig = createZoomRig(), origin = path.frame.at(m), vehicle = shapeOf(fleetOf(id)), exterior = exteriorAt(path, id)
    rig.jump(CHASE_AT)
    for (let i = 0; i < 400; i++) rig.advance(1 / 60, where)
    const pose = rig.pose(where), eye = new Vector3(pose.x - origin.x, pose.y - origin.y, pose.z - origin.z), ray = new Raycaster()
    exterior.update({ frontM: m, doorProgress: 0, origin, grown: 1, lidM: 1.05, isAlone: true })
    for (const mesh of exterior.halls) mesh.updateMatrixWorld()
    const isOpen = hallOf(path, routes.route(id).stop(station).index, m).isUnder === false
    let clear = 0, tried = 0
    for (let back = 3; back < Math.min(48, vehicle.lengthM * 0.26); back += 3) for (const height of [2.4, 3.7]) {
      const [x, y, z] = path.frame.at(m - back).place(vehicle.widthM / 2 - 0.1, height), way = new Vector3(x - origin.x, y - origin.y, z - origin.z).sub(eye)
      ray.set(eye, way.clone().normalize())
      ray.far = way.length() - 0.3
      tried++
      // 地下切开以后，剖面以上的由着色器裁掉，这里按同样的高度算
      const hits = ray.intersectObjects([...exterior.halls]).filter(({ point }) => isOpen || point.y - (path.frame.at(m - back).y - origin.y) < 2.1)
      if (hits.length === 0) clear++
    }
    assert.ok(clear / tried > 0.85, `${station} 只看得到 ${clear} / ${tried}`)
    exterior.dispose()
  }
})
