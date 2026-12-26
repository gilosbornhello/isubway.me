import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { fitWhole, type ScreenBox } from '../../src/world/city-frame.ts'
import { createTrackHeights } from '../../src/world/city-heights.ts'
import { chooseLabels } from '../../src/world/city-labels.ts'
import { createNetworkLines } from '../../src/world/city-lines.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createSpots } from '../../src/world/city-spots.ts'
import { createZoomRig, distanceAt, type CameraPose, type ZoomScene } from '../../src/world/zoom.ts'
import { readRise } from '../../tools/city-rise.ts'

// 看全城时按界面实际占的地方取景：线网完整，不压在按钮下面，标签也躲开按钮。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), lines = createNetworkLines({ network, routes, heights: createTrackHeights(network, readRise('shanghai')), uniforms: createCityUniforms() })
const points = [...lines.spots, ...lines.samples]

const box = (left: number, top: number, width: number, height: number): ScreenBox => ({ left, top, right: left + width, bottom: top + height })
/** 从正式页面量来的：缩放条、读数卡、看法按钮、署名，驾驶时下方还有一行操作按钮 */
const SCREENS: Readonly<Record<string, { readonly width: number; readonly height: number; readonly blocked: readonly ScreenBox[] }>> = {
  '驾驶 1024': { width: 1024, height: 553, blocked: [box(66, 12, 52, 205), box(134, 12, 193, 90), box(658, 12, 350, 44), box(160, 465, 704, 58), box(387, 531, 637, 22)] },
  '驾驶 1920': { width: 1920, height: 980, blocked: [box(190, 18, 52, 274), box(258, 18, 216, 116), box(1500, 18, 404, 44), box(560, 892, 800, 58), box(1283, 958, 637, 22)] },
  '漫游 1024': { width: 788, height: 528, blocked: [box(16, 12, 52, 200), box(253, 12, 519, 44), box(151, 506, 637, 22)] },
  '漫游 1920': { width: 1620, height: 949, blocked: [box(16, 18, 52, 274), box(991, 18, 613, 44), box(983, 927, 637, 22)] },
}
const sceneOf = (whole: ZoomScene['whole']): ZoomScene => ({
  eye: { x: 0, y: 0, z: 0, yaw: 0.4, pitch: 0, roll: 0, fovDeg: 58 }, heading: 0.4, train: { x: 0, y: -11, z: 0 }, middle: { x: 0, y: -11, z: 90 }, groundY: 0, whole, isBuried: true,
})
function poseAt(whole: ZoomScene['whole'], value: number, isFlat = false): CameraPose {
  const rig = createZoomRig(), where = sceneOf(whole)
  rig.jump(value)
  rig.setFlat(isFlat)
  for (let i = 0; i < 600; i++) rig.advance(1 / 60, where)
  return rig.pose(where)
}
function cameraOf({ x, y, z, yaw, pitch, fovDeg, near, far }: CameraPose, width: number, height: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(fovDeg, width / height, near, far)
  camera.position.set(x, y, z)
  camera.rotation.set(pitch, -yaw, 0, 'YXZ')
  camera.updateMatrixWorld()
  return camera
}
const touches = (a: ScreenBox, b: ScreenBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

for (const [name, { width, height, blocked }] of Object.entries(SCREENS)) {
  test(`${name}：完整线网都在空处，等轴也一样；不为了保险缩得太小`, () => {
    const whole = fitWhole(points, width, height, blocked)
    for (const isFlat of [false, true]) {
      const camera = cameraOf(poseAt(whole, 1, isFlat), width, height)
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
      for (const { x, z } of points) {
        const p = new Vector3(x, 0, z).project(camera), at = { x: (p.x + 1) / 2 * width, y: (1 - p.y) / 2 * height }
        assert.ok(at.x > 0 && at.x < width && at.y > 0 && at.y < height, `${isFlat ? '等轴 ' : ''}出画面 ${at.x.toFixed()},${at.y.toFixed()}`)
        assert.ok(blocked.every((b) => at.x < b.left || at.x > b.right || at.y < b.top || at.y > b.bottom), `${isFlat ? '等轴 ' : ''}压在界面下 ${at.x.toFixed()},${at.y.toFixed()}`)
        left = Math.min(left, at.x); right = Math.max(right, at.x); top = Math.min(top, at.y); bottom = Math.max(bottom, at.y)
      }
      assert.ok((right - left) / width > 0.6 || (bottom - top) / height > 0.6, `只占 ${((right - left) / width).toFixed(2)} × ${((bottom - top) / height).toFixed(2)}`)
    }
  })

  test(`${name}：标签不碰界面，四面最远的站都标得出来`, () => {
    const whole = fitWhole(points, width, height, blocked), pose = poseAt(whole, 1), camera = cameraOf(pose, width, height)
    const spots = createSpots({ stations: lines.spots, places: [], asides: lines.asides })
    const picked = spots.pick({ distanceM: distanceAt(1), focus: pose.focus, train: { x: 0, y: -11, z: 0, text: '你的列车' }, own: ['1/xujiahui'], line: null, asideText: (aside) => `${aside} · 单列` })
    const shown = chooseLabels(picked, camera, width, height, 13, lines.samples, blocked)
    for (const { text, x, y, widthPx, heightPx } of shown) {
      const own = box(x - widthPx / 2, y - heightPx / 2, widthPx, heightPx)
      assert.ok(own.left >= 0 && own.right <= width && own.top >= 0 && own.bottom <= height && !blocked.some((b) => touches(own, b)), `${text} 碰到界面`)
    }
    const texts = shown.map(({ text }) => text)
    for (const must of ['你的列车', '徐家汇', '磁浮线 · 单列', '滴水湖', '西岑', '奉贤新城', '花桥', '美兰湖']) assert.ok(texts.includes(must), `没标 ${must}：${texts.join()}`)
  })
}

test('界面变了取景跟着变，缩放到中途不受影响，全程仍连续', () => {
  const { width, height, blocked } = SCREENS['驾驶 1024'] ?? assert.fail()
  const whole = fitWhole(points, width, height, blocked), free = fitWhole(points, width, height, [])
  assert.ok((whole.scale ?? 1) >= (free.scale ?? 1), '少了按钮反而退得更远')
  const plain = { x: 3500, z: 9000 }
  for (const value of [0.2, 0.5, 0.7]) assert.deepEqual(poseAt(whole, value), poseAt(plain, value), `${value}`)
  let last = poseAt(whole, 0.7)
  for (let value = 0.702; value <= 1; value += 0.002) {
    const next = poseAt(whole, value)
    assert.ok(Math.hypot(next.x - last.x, next.y - last.y, next.z - last.z) < distanceAt(value) * 0.09, `${value.toFixed(3)} 处跳了`)
    last = next
  }
})
