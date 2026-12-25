import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createZoomRig, cutOf, distanceAt, ZOOM, type CameraPose, type ZoomScene } from '../../src/world/zoom.ts'

// 变焦镜头：一条连续、可逆的路，从司机眼睛到全上海。只算数，不碰显卡。

const DEG = Math.PI / 180
const EYE = { x: 100, y: 2.5, z: -40 }
const scene = (change: Partial<ZoomScene> = {}): ZoomScene => ({
  eye: { ...EYE, yaw: 0.6, pitch: -0.01, roll: 0.02, fovDeg: 58 },
  heading: 0.6, train: { x: 100, y: 0, z: -40 }, middle: { x: 47, y: 0, z: 37 },
  groundY: 15, whole: { x: 4000, z: -1500 }, isBuried: true, ...change,
})
const settle = (rig: ReturnType<typeof createZoomRig>, where = scene(), seconds = 6) => { for (let i = 0; i < seconds * 60; i++) rig.advance(1 / 60, where) }
const at = (value: number, where = scene()): CameraPose => {
  const rig = createZoomRig()
  rig.jump(value)
  settle(rig, where)
  return rig.pose(where)
}
const gap = (a: CameraPose, b: CameraPose) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const turn = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))

test('最近端就是司机的眼睛，一点不差', () => {
  const pose = at(0), { eye } = scene()
  assert.deepEqual([pose.x, pose.y, pose.z, pose.yaw, pose.pitch, pose.roll, pose.fovDeg], [eye.x, eye.y, eye.z, eye.yaw, eye.pitch, eye.roll, eye.fovDeg])
})

test('最远端看得到全网，朝北，在地面以上', () => {
  const pose = at(1)
  assert.ok(pose.y > 50_000 && pose.y < 130_000, `${pose.y}`)
  assert.ok(turn(pose.yaw, 0) < 0.01, '全图应当上北下南')
  assert.ok(pose.pitch < -50 * DEG)
  assert.ok(pose.far > pose.y * 1.5 && pose.near > 1)
})

test('每个中间值都连续：缩放走一小步，画面只动一小点；来回经过同一处', () => {
  const steps = 2000, rig = createZoomRig(), out: CameraPose[] = [], back: CameraPose[] = []
  for (let i = 0; i <= steps; i++) out.push(at(i / steps))
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1] ?? assert.fail(), b = out[i] ?? assert.fail(), reach = Math.max(6, distanceAt(i / steps))
    assert.ok(gap(a, b) < reach * 0.09, `${i / steps} 处跳了 ${gap(a, b)} m`)
    assert.ok(turn(a.yaw, b.yaw) < 0.06 && Math.abs(a.pitch - b.pitch) < 0.03 && Math.abs(a.fovDeg - b.fovDeg) < 0.5, `${i / steps} 处转得太急`)
    assert.ok(b.near > 0 && b.near < b.far)
  }
  for (const i of [1700, 900, 300, 120, 0]) {
    rig.jump(i / steps)
    settle(rig)
    back.push(rig.pose(scene()))
    assert.ok(gap(back.at(-1) ?? assert.fail(), out[i] ?? assert.fail()) < 1e-3, `回到 ${i / steps} 不是原处`)
  }
})

test('滚轮给目标，镜头平顺跟上，最后正好停在目标上；方向可以中途反过来', () => {
  const rig = createZoomRig()
  rig.nudge(0.4)
  let last = 0
  for (let i = 0; i < 20; i++) { rig.advance(1 / 60, scene()); assert.ok(rig.value > last && rig.value < 0.4); last = rig.value }
  rig.nudge(-9)
  assert.equal(rig.target, 0)
  for (let i = 0; i < 400; i++) rig.advance(1 / 60, scene())
  assert.equal(rig.value, 0, '要正好回到 0，驾驶室画面才与原来逐像素相同')
  rig.nudge(9)
  assert.equal(rig.target, 1)
  rig.hold(0.03)
  settle(rig)
  assert.equal(rig.value, 0.03, '资料没载好时先停在揭开顶盖这一步')
  rig.hold(null)
  settle(rig)
  assert.equal(rig.value, 1)
})

test('不穿墙：先揭开顶盖，再升起，升出顶之后才往后退', () => {
  for (let i = 0; i <= 200; i++) {
    const value = (i / 200) * ZOOM.outside, pose = at(value), cut = cutOf(value), away = Math.hypot(pose.x - EYE.x, pose.z - EYE.z)
    // 隧道最低的顶在 4.6 m；切口以上全没了，镜头才许动
    if (pose.y > EYE.y + 0.01) assert.ok(cut.lidM < 3.8 && cut.cab < 0.02, `${value}：顶还在 ${cut.lidM}，镜头已到 ${pose.y}`)
    if (cut.train > 0) assert.ok(pose.y > 4.6, `${value}：车体长出来时镜头还在里面`)
    if (pose.y < 4.6) assert.ok(away < 1.2, `${value}：还在车里就退了 ${away} m`)
  }
  assert.ok(cutOf(0).lidM > 5 && cutOf(0).cab === 1 && cutOf(0).train === 0)
  assert.deepEqual([cutOf(ZOOM.outside).cab, cutOf(ZOOM.outside).train], [0, 1])
})

test('绕到旁边看地下列车时，镜头不会埋进土里；地面和高架上不低于路面', () => {
  for (const isBuried of [true, false]) for (const value of [0.17, 0.22, 0.3, 0.45]) for (let k = 0; k < 24; k++) {
    const where = scene({ isBuried, groundY: isBuried ? 15 : 0 }), rig = createZoomRig()
    rig.jump(value)
    settle(rig, where)
    rig.orbit((k / 24) * 2 * Math.PI, -3)
    const pose = rig.pose(where), side = Math.abs((pose.x - where.train.x) * Math.cos(where.heading) + (pose.z - where.train.z) * Math.sin(where.heading))
    if (side > ZOOM.slotM) assert.ok(pose.y >= where.groundY + 1, `${value} ${k}：离线 ${side} m，高 ${pose.y}`)
    assert.ok(pose.y > where.train.y + 1.2)
  }
})

test('拖动环绕：转多少看多少，俯仰有上下限；复位回到默认', () => {
  const rig = createZoomRig(), where = scene()
  rig.jump(0.5)
  settle(rig)
  const first = rig.pose(where)
  rig.orbit(1, 0)
  assert.ok(Math.abs(turn(rig.pose(where).yaw, first.yaw) - 1) < 1e-6)
  rig.orbit(0, 9)
  assert.ok(rig.pose(where).pitch > -90 * DEG)
  settle(rig)
  assert.ok(turn(rig.pose(where).yaw, first.yaw) > 0.9, '松手后保持玩家选的角度')
  rig.reset()
  settle(rig)
  assert.ok(gap(rig.pose(where), first) < 0.01)
})

test('跟车：列车转弯和前进时镜头跟着走，不抖不跳；高处看城市不跟着转', () => {
  for (const [value, follows] of [[0.3, true], [0.9, false]] as const) {
    const rig = createZoomRig()
    rig.jump(value)
    settle(rig, scene())
    const start = rig.pose(scene())
    let last = start
    for (let i = 1; i <= 300; i++) {
      const heading = 0.6 + i * 0.004, x = 100 + i * 0.4, where = scene({ heading, train: { x, y: 0, z: -40 }, middle: { x: x - 53, y: 0, z: 37 } })
      rig.advance(1 / 60, where)
      const pose = rig.pose(where)
      assert.ok(gap(pose, last) < Math.max(1.6, distanceAt(value) * 0.01) && turn(pose.yaw, last.yaw) < 0.02)
      last = pose
    }
    assert.ok(follows ? turn(last.yaw, start.yaw) > 1 : turn(last.yaw, start.yaw) < 0.01)
  }
})

test('换目标：从跟车换到某座站再回来，镜头滑过去，不跳', () => {
  const rig = createZoomRig(), where = scene()
  rig.jump(0.55)
  settle(rig)
  const start = rig.pose(where)
  rig.focus({ x: 9000, y: 0, z: 4000 }, where)
  assert.ok(gap(rig.pose(where), start) < 1e-6)
  let last = start
  for (let i = 0; i < 400; i++) { rig.advance(1 / 60, where); const pose = rig.pose(where); assert.ok(gap(pose, last) < 900); last = pose }
  assert.ok(Math.hypot(last.x - 9000, last.z - 4000) < distanceAt(0.55) * 1.1)
  rig.focus(null, where)
  settle(rig)
  assert.ok(gap(rig.pose(where), start) < 0.01)
})

test('等轴：视角变窄、镜头变远，中间的东西一样大，切换也连续', () => {
  const rig = createZoomRig(), where = scene()
  rig.jump(0.6)
  settle(rig)
  const size = (pose: CameraPose) => Math.hypot(pose.x - where.middle.x, pose.y - where.middle.y, pose.z - where.middle.z) * Math.tan(pose.fovDeg * DEG / 2)
  const before = rig.pose(where)
  rig.setFlat(true)
  assert.ok(gap(rig.pose(where), before) < 1e-6)
  settle(rig)
  const after = rig.pose(where)
  assert.ok(after.fovDeg < 15 && Math.abs(size(after) / size(before) - 1) < 0.03, `${size(before)} ${size(after)}`)
  rig.jump(0)
  settle(rig)
  assert.equal(rig.pose(where).fovDeg, 58, '回驾驶室不受影响')
})
