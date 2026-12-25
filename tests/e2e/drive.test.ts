import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { PerspectiveCamera, Vector3 } from 'three'
import { createServer, type ViteDevServer } from 'vite'
import { loadLine } from '../../src/line/load.ts'
import { placeCamera } from '../../src/world/camera.ts'
import { createTrackFrame, originMAt } from '../../src/world/frame.ts'
import { shotPath } from './drive.layout.ts'
import type { Region, SignView, Stats } from './drive.page.ts'

// T08 第一步：灰盒场景。几何在 Node 里算，画面在本机 Chrome 里真画。

const line = await loadLine(JSON.parse(readFileSync(new URL('../../data/lines/cn-shanghai-1/line.json', import.meta.url), 'utf8')))
const frame = createTrackFrame(line)
const stops = line.stations.map((station) => station.stopM.value)
const [xujiahuiM = NaN, hengshanM = NaN, changshuM = NaN] = stops
const markersM = line.stationMarkersM.value

const SIZE = [1280, 720] as const

let server: ViteDevServer | undefined
let browser: Browser | undefined
let page: Page | undefined
const problems: string[] = []

before(async () => {
  // 预先打包 three，否则第一次动态引用时开发服务器会让页面整页刷新
  server = await createServer({ logLevel: 'warn', optimizeDeps: { include: ['three'] } })
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } })
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()) })
  page.on('pageerror', (e) => problems.push(String(e)))
  await page.goto('http://127.0.0.1:5183', { waitUntil: 'networkidle' })
  await call('open', ...SIZE)
})
after(async () => {
  await browser?.close()
  await server?.close()
})

/** 写成文字，免得 tsx 改写后的函数带着页面里没有的辅助代码 */
function call<T = void>(name: string, ...args: unknown[]): Promise<T> {
  assert.ok(page)
  return page.evaluate<T>(`import('/tests/e2e/drive.page.ts').then((m) => m.${name}(...${JSON.stringify(args)}))`)
}

async function shoot(name: string, frontM: number): Promise<void> {
  const data = await call<string>('png', frontM)
  const path = shotPath('step1', name)
  if (path) writeFileSync(path, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
}

const range = (fromM: number, toM: number, stepM: number) => Array.from({ length: Math.floor((toM - fromM) / stepM) + 1 }, (_, i) => fromM + i * stepM)
const near = (actual: number, expected: number, tolerance: number, message = '') =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} ${actual} 应为 ${expected} ±${tolerance}`)

function cameraAt(frontM: number): PerspectiveCamera {
  const camera = new PerspectiveCamera()
  placeCamera(camera, frame, frontM, frame.at(originMAt(frame, frontM)))
  camera.updateMatrixWorld()
  return camera
}
const axis = (camera: PerspectiveCamera, x: number, y: number, z: number) => new Vector3(x, y, z).applyQuaternion(camera.quaternion)

test('视点在轨面以上 2.5 m、车头后 1.6 m、偏驾驶侧 0.3 m，朝行车方向', () => {
  const camera = cameraAt(11000), origin = frame.at(originMAt(frame, 11000)), rail = frame.at(11000 - 1.6)
  const offset = new Vector3(origin.x - rail.x, origin.y - rail.y, origin.z - rail.z).add(camera.position)
  near(offset.y, 2.5, 1e-6)
  near(offset.length(), Math.hypot(2.5, 0.3), 1e-6)
  const ahead = frame.at(11100), here = frame.at(11000)
  const forward = new Vector3(ahead.x - here.x, ahead.y - here.y, ahead.z - here.z).normalize()
  assert.ok(axis(camera, 0, 0, -1).dot(forward) > 0.999)
  assert.deepEqual([camera.fov, camera.near, camera.far], [58, 0.05, 900])
})

test('弯道朝正确方向弯，并向弯内侧倾：外轨高、车顶倒向弯内', () => {
  for (const { id, fromM, toM, hand } of line.curves) {
    const side = hand === 'right' ? 1 : -1, middleM = (fromM + toM) / 2
    const camera = cameraAt(middleM), here = frame.at(middleM), ahead = frame.at(middleM + 60)
    const right = axis(camera, 1, 0, 0)
    assert.ok(side * (right.x * (ahead.x - here.x) + right.z * (ahead.z - here.z)) > 2, `${id} 前方应在弯内一侧`)
    const outer = here.placeOnTrack(-side * 0.75, 0)[1], inner = here.placeOnTrack(side * 0.75, 0)[1]
    assert.ok(outer - inner > 0.05, `${id} 外轨应高于内轨`)
    const level = new Vector3(Math.cos(here.heading), 0, Math.sin(here.heading))
    assert.ok(side * axis(camera, 0, 1, 0).dot(level) > 0.03, `${id} 车顶应倒向弯内`)
  }
})

test('全线每 0.25 m 一步，镜头位置和朝向都连续，换原点和降码处没有跳变', () => {
  const stepM = 0.25
  let last: { at: Vector3; camera: PerspectiveCamera; originM: number } | undefined
  let shifts = 0, worstRad = 0
  for (const m of range(frame.fromM + 2, frame.toM, stepM)) {
    const originM = originMAt(frame, m), origin = frame.at(originM), camera = cameraAt(m)
    const at = new Vector3(origin.x, origin.y, origin.z).add(camera.position)
    assert.ok(camera.position.length() < 205, `${m} 离原点太远`)
    if (last) {
      near(at.distanceTo(last.at), stepM, 0.02, `${m} 位置`)
      worstRad = Math.max(worstRad, camera.quaternion.angleTo(last.camera.quaternion))
      if (originM !== last.originM) shifts++
    }
    last = { at, camera, originM }
  }
  assert.equal(shifts, 16)
  // 半径 323 m 的弯每 0.25 m 转 0.00078 弧度，再留出侧倾变化的余量
  assert.ok(worstRad < 0.0012, `最大转角 ${worstRad}`)
})

test('全程行驶：分段一直复用，物体、几何体和贴图数量不增长', async () => {
  const drive = () => call<{ min: Stats; max: Stats }>('sweep', range(xujiahuiM, changshuM, 3))
  const trip = await drive(), again = await drive()
  // 标牌第一次露面时才上传显存，所以第一趟之内会增加，第二趟起必须一个不多
  for (const key of ['geometries', 'textures', 'objects'] as const) assert.deepEqual([again.min[key], again.max[key]], [trip.max[key], trip.max[key]], key)
  assert.equal(trip.min.objects, trip.max.objects)
  assert.equal(trip.max.geometries, 9, '8 段加一块公用的牌面')
  assert.ok(trip.min.calls >= 5 && trip.max.calls <= 60, `绘制次数 ${trip.min.calls} 至 ${trip.max.calls}`)
  assert.ok(trip.max.triangles < 200_000)
  console.log(`  全程：${JSON.stringify(trip)}`)
})

test('多次跨界重开：回到同一处，画面逐像素相同，资源不增长', async () => {
  const places = [xujiahuiM, hengshanM, 12800, 13250]
  const first = await Promise.all(places.map((m) => call<string>('png', m)))
  const before = await call<Stats>('render', hengshanM)
  for (let i = 0; i < 20; i++) await call('sweep', [xujiahuiM, 11900.1 + i, changshuM - i, 11099.9, hengshanM])
  assert.deepEqual(await call('render', hengshanM), before)
  for (const [i, m] of places.entries()) assert.ok(await call<string>('png', m) === first[i], `${m} 处画面变了`)
})

test('换原点和换分段的那一刻，画面变化不比别处大', async () => {
  // 隧道里每 10 m 图案重复一次。拿前后各差 10 m 的同一步作对照
  for (const m of [11300, 11500, 11720, 12100, 12700, 13300]) {
    const at = (shiftM: number) => call<number>('difference', m + shiftM - 0.02, m + shiftM + 0.02)
    const usual = Math.max(await at(-10), await at(10)), here = await at(0)
    assert.ok(here <= usual * 1.5 + 0.1, `${m}：${here}，平时 ${usual}`)
  }
})

test('首尾边界：线路两端和线路之外都能画，不是数就报错', async () => {
  const { fromM, toM } = frame
  for (const m of [fromM - 50, fromM, fromM + 1, toM - 1, toM, toM + 50]) assert.ok((await call<Stats>('render', m)).calls > 0)
  await assert.rejects(call('render', '不是数'), /里程/)
})

test('站前标：四块牌在停车点前的准确距离，位于右侧，字不镜像，够大、有反差、没被挡住', async () => {
  for (const [i, { id }] of line.stations.entries()) {
    for (const marker of markersM) {
      const name = `marker-${id}-${marker}`, signM = (stops[i] ?? NaN) - marker
      if (signM - 14 < line.alignment.fromM) continue
      const view = await call<SignView | null>('signView', signM - 13.4, name)
      assert.ok(view, `${name} 没有显示`)
      near(view.distanceM, 15, 0.5, name)
      assert.ok(view.left > 0.5 && view.right < 1 && view.right > view.left, `${name} ${JSON.stringify(view)}`)
      assert.ok((view.bottom - view.top) * SIZE[1] > 30, `${name} 太小`)
      const face = await call<Region>('region', signM - 13.4, view.left, view.top, view.right, view.bottom)
      assert.ok(face.brightest - face.darkest > 120, `${name} 反差不够 ${JSON.stringify(face)}`)
      assert.ok(face.r > 100, `${name} 牌面被挡住 ${JSON.stringify(face)}`)
    }
  }
  assert.equal(await call('signView', hengshanM + 60, `marker-${line.stations[1]?.id}-8`), null, '过去的牌应收起')
})

test('降码处有限速牌，数字和位置取自线路包；车站有站名', async () => {
  const drop = await call<SignView | null>('signView', 12800 - 13.4, 'code-12800-65')
  assert.ok(drop && drop.left > 0.5 && drop.right > drop.left)
  near(drop.distanceM, 15, 0.5)
  for (const { id, centreM } of line.stations) {
    const view = await call<SignView | null>('signView', centreM.value - 20, `name-${id}`)
    assert.ok(view && view.right > view.left && view.right < 0.5 && view.left > 0, `${id} 站名应在左侧 ${JSON.stringify(view)}`)
  }
})

test('站台在左、比隧道亮得多；停车横线进站时可见，隧道里没有', async () => {
  const leftHalf = [0, 0.55, 0.35, 1] as const
  const tunnel = await call<Region>('region', 11900, ...leftHalf)
  for (const stopM of stops) {
    const left = await call<Region>('region', stopM - 60, ...leftHalf)
    assert.ok(left.g > tunnel.g * 1.8, `站台 ${left.g}，隧道 ${tunnel.g}`)
    const line = await call<Region>('region', stopM - 12, 0.25, 0.3, 0.75, 1)
    assert.ok(line.yellow > 400, `停车横线只有 ${line.yellow} 像素`)
    const onPlatform = await call<Region>('region', stopM - 12, 0, 0.5, 0.44, 0.75)
    assert.ok(onPlatform.yellow > 400, `站台上的横线只有 ${onPlatform.yellow} 像素`)
  }
  assert.equal((await call<Region>('region', 11905, 0, 0, 1, 1)).yellow, 0)
})

test('进站口的圆管和方厅接严，不露黑底', async () => {
  for (const { platformFromM } of line.stations) {
    const top = await call<Region>('region', platformFromM.value - 13, 0.46, 0.33, 0.56, 0.42)
    const right = await call<Region>('region', platformFromM.value - 13, 0.57, 0.46, 0.62, 0.6)
    assert.ok(top.darkest > 50 && right.darkest > 50, `顶 ${top.darkest}，右 ${right.darkest}`)
  }
})

test('留下实际画面供审查', async () => {
  await shoot('01-徐家汇发车', xujiahuiM)
  await shoot('02-直线隧道', 11900)
  await shoot('03-右弯', 13250)
  await shoot('04-左弯', 12700)
  await shoot('05-降码牌', 12785)
  for (const marker of markersM) await shoot(`06-衡山路标${marker}`, hengshanM - marker - 10)
  await shoot('07-衡山路进站', hengshanM - 200)
  await shoot('08-衡山路站台', hengshanM - 60)
  await shoot('09-停车横线', hengshanM - 12)
  await shoot('10-衡山路停准', hengshanM)
  await shoot('11-常熟路停准', changshuM)
})

test('尺寸和像素比改变后画布与宽高比同步，最小化为 0 时保持原样', async () => {
  assert.deepEqual(await call('resize', 800, 400, 2), { width: 1600, height: 800, aspect: 2 })
  assert.deepEqual(await call('resize', 0, 0, 1), { width: 1600, height: 800, aspect: 2 })
  assert.deepEqual(await call('resize', ...SIZE, 1), { width: 1280, height: 720, aspect: 1280 / 720 })
})

test('反复释放再打开 20 次：显存资源清零，画布摘下，全程没有错误和警告', async () => {
  for (let i = 0; i < 20; i++) {
    assert.deepEqual(await call('close'), { geometries: 0, textures: 0, isAttached: false })
    await call('open', ...SIZE)
    assert.ok((await call<Stats>('render', hengshanM)).calls > 0)
  }
  assert.deepEqual(problems, [])
})
