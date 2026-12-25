import './drive.view.evidence.ts'
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { PerspectiveCamera, Vector3 } from 'three'
import type { SimEvent } from '../../src/core/index.ts'
import { canLookLeft, createHeadTurn, FRONT_GAZE, placeCamera, type Gaze } from '../../src/world/camera.ts'
import { createTrackFrame, originMAt } from '../../src/world/frame.ts'
import { layoutTrain, planStations } from '../../src/world/station.ts'
import { createDriver, vehicle } from '../helpers/autodriver.ts'
import { checkLayout } from './drive.layout.ts'
import { alter, createStage, openBench, running, settings, type Bench } from './drive.stage.ts'
import type { Drawn, Shot } from './drive.view.page.ts'
import { line } from './visual-tunnel.shared.ts'

// T08 衔接：场景装上车站、列车和乘客，左侧视角、转头，仪表上的视角按钮。原有判据都不动。

let bench: Bench
before(async () => { bench = await openBench('drive.view.page.ts') })
after(() => bench?.close())
const call = <T = void>(name: string, ...args: unknown[]): Promise<T> => bench.call<T>(name, ...args)

const frame = createTrackFrame(line), stations = planStations(line), layout = layoutTrain(vehicle)
const DEG = Math.PI / 180
const cameraAt = (frontM: number, gaze?: Gaze) => {
  const camera = new PerspectiveCamera(58, 16 / 9), origin = frame.at(originMAt(frame, frontM))
  placeCamera(camera, frame, frontM, origin, gaze)
  camera.updateMatrixWorld()
  const see = (m: number, lateral: number, height: number) => {
    const [x, y, z] = frame.at(m).place(lateral, height)
    return new Vector3(x - origin.x, y - origin.y, z - origin.z)
  }
  return { camera, see }
}

test('前视：不给视角时和原来一样；转头左右各 60°、上下各 25°，再多也不过头', () => {
  const { camera: plain } = cameraAt(11900), { camera: front } = cameraAt(11900, FRONT_GAZE)
  assert.deepEqual([...plain.position, ...plain.quaternion], [...front.position, ...front.quaternion])
  const turned = (yaw: number, pitch: number) => new Vector3(0, 0, -1).applyQuaternion(cameraAt(11900, { view: 'front', yaw, pitch }).camera.quaternion).applyQuaternion(plain.quaternion.clone().invert())
  const right = turned(60 * DEG, 0), up = turned(0, 25 * DEG)
  assert.ok(Math.abs(Math.atan2(right.x, -right.z) / DEG - 60) < 0.5, '正的往右')
  assert.ok(Math.abs(Math.asin(up.y) / DEG - 25) < 0.5, '正的往上')
})

test('左侧视角：人在站台一侧、车体之外、比站台高一个人的眼睛，回头看得到前几个车门和站台', () => {
  for (const { stopM, platform } of stations) for (const errorM of [-0.25, 0, 1.5]) {
    const frontM = stopM + errorM, { camera, see } = cameraAt(frontM, { view: 'left', yaw: 0, pitch: 0 })
    const offset = camera.position.clone().sub(see(frontM, 0, 0)), right = see(frontM, 1, 0).sub(see(frontM, 0, 0)), up = see(frontM, 0, 1).sub(see(frontM, 0, 0))
    assert.ok(offset.dot(right) < -vehicle.widthM / 2 - 0.3, `镜头在车里 ${offset.dot(right)}`)
    assert.ok(offset.dot(up) > 1.1 + 1.4 && offset.dot(up) < 1.1 + 1.8, `眼高 ${offset.dot(up)}`)
    for (const doorM of layout.doors.slice(0, 6)) {
      const p = see(frontM - doorM, -vehicle.widthM / 2, 2).project(camera)
      assert.ok(Math.abs(p.x) < 0.98 && Math.abs(p.y) < 0.98 && p.z < 1, `车头后 ${doorM.toFixed(1)} m 的门不在画面里 ${p.x.toFixed(2)},${p.y.toFixed(2)}`)
    }
    const crowd = see(platform.toM - 25, -4, 2).project(camera)
    assert.ok(Math.abs(crowd.x) < 0.9 && crowd.z < 1, '站台上的人不在画面里')
  }
})

test('低于 5 km/h 才能看左侧：正好 5 不行', () => {
  assert.deepEqual([0, 4.99 / 3.6, 5 / 3.6, 20].map(canLookLeft), [true, true, false, false])
})

test('转头：拖多少转多少，有上限；松手 1.5 秒内不动，之后平顺回正；关掉回正就停在那里', () => {
  const head = createHeadTurn({ recenters: true })
  assert.deepEqual(head.at(0), { yaw: 0, pitch: 0 })
  head.drag(100, -50, 0)
  const { yaw, pitch } = head.at(0)
  assert.ok(yaw > 10 * DEG && yaw < 40 * DEG && pitch > 5 * DEG, `${yaw} ${pitch}`)
  head.drag(5000, -5000, 10)
  assert.deepEqual([head.at(10).yaw / DEG, head.at(10).pitch / DEG].map((angle) => Math.round(angle * 10) / 10), [60, 25])
  assert.deepEqual(head.at(60_000), head.at(10), '还按着就不回正')
  head.release(60_000)
  assert.deepEqual(head.at(61_499), head.at(60_000))
  const path = Array.from({ length: 21 }, (_, i) => head.at(61_500 + i * 50).yaw)
  path.slice(1).forEach((next, i) => assert.ok(next <= (path[i] ?? NaN) + 1e-9 && (path[i] ?? NaN) - next < 12 * DEG, '回正不能跳'))
  assert.deepEqual(head.at(62_500), { yaw: 0, pitch: 0 })
  head.drag(-100, 0, 62_600)
  assert.ok(head.at(62_600).yaw < 0 && head.at(62_600).yaw > -40 * DEG, '回正后从正前方重新算')
  head.reset()
  assert.deepEqual(head.at(62_600), { yaw: 0, pitch: 0 })
  const steady = createHeadTurn({ recenters: false })
  steady.drag(100, 0, 0)
  steady.release(0)
  assert.deepEqual(steady.at(60_000), steady.at(0))
})

test('装配：给了车辆就有正式车站、列车和乘客；列车只在左侧视角出现；站内不超过 110 次，隧道里不超过 60 次', async (t) => {
  await call('openWorld', 1280, 720)
  for (const { stopM, name } of stations) {
    const front = await call<Drawn>('measure', { frontM: stopM - 120 }), left = await call<Drawn>('measure', { frontM: stopM, doorProgress: 1, gaze: { view: 'left' } })
    t.diagnostic(`${name.zh}：进站 ${front.calls} 次、${front.triangles} 面；左侧 ${left.calls} 次、${left.triangles} 面`)
    assert.ok(front.names.some((it) => it.startsWith('body')) && !front.names.some((it) => it.startsWith('car') || it === 'doors'), front.names.join())
    assert.ok(left.names.some((it) => it.startsWith('body')) && left.names.some((it) => it.startsWith('car')) && left.names.includes('doors'), left.names.join())
    assert.ok(front.calls <= 110 && left.calls <= 110)
    assert.ok(![...front.names, ...left.names].some((it) => it.startsWith('name-')), '不留悬空的站名')
  }
  const tunnel = await call<Drawn>('measure', { frontM: 11800 })
  assert.ok(tunnel.calls <= 60, `隧道 ${tunnel.calls}`)
  assert.deepEqual(tunnel.names.filter((it) => /^(car|doors|body|shadows)/.test(it)), [])
  await assert.rejects(call('measure', { frontM: '不是数' }), /里程/)
})

test('列车画出来时，门还关着就看得见车里等着下车的人；前视不画车，也不画他们；始发站没有', async () => {
  const seen = []
  for (const { stopM } of stations) {
    seen.push([await call('peopleDrawn', { frontM: stopM }), await call('peopleDrawn', { frontM: stopM, gaze: { view: 'left' } })])
  }
  assert.deepEqual(seen, [[24, 24], [24, 30], [24, 30]])
})

test('左侧有没有站台：停准、停短、授权开门和刚起步时有，隧道里没有', async () => {
  for (const { stopM, platform } of stations) {
    for (const [m, isThere] of [[stopM - 5, true], [stopM, true], [stopM + 1.5, true], [stopM + 4, true], [platform.toM + 8, false], [platform.fromM - 5, false]] as const) assert.equal(await call('hasPlatformAt', m), isThere, `${m}`)
  }
  assert.equal(await call('hasPlatformAt', 11800), false)
})

test('人和门由传进来的时刻、开度和事件决定；同样的输入逐像素相同', async () => {
  const second = stations[1] ?? assert.fail(), { stopM } = second
  const events: SimEvent[] = [
    { type: 'arrived', tick: 5000, station: 1, errorM: 0, decelAtStop: 0.3, realigned: false },
    { type: 'doorOpened', tick: 5200, station: 1, override: false },
  ]
  const at = (timeS: number, doorProgress: number, known: readonly SimEvent[]): Shot => ({ frontM: stopM, timeS, doorProgress, events: known, gaze: { view: 'left' } })
  const shut = await call<string>('picture', at(100, 0, [])), open = await call<string>('picture', at(104.02, 1, events)), walking = await call<string>('picture', at(107, 1, events))
  assert.ok(shut !== open && open !== walking)
  assert.ok(await call<string>('picture', at(107, 1, events)) === walking, '同样的输入画面不同')
  assert.ok(await call<string>('picture', at(100, 0, [])) === shut, '回到开门前应当和当初一样')
})

test('视角按钮：写明按了会看哪边，带键名；按下照样转告；开得快时变暗，点了说明原因', async () => {
  const { page } = bench
  await call('openPanel', settings)
  const stage = createStage(), button = page.locator('.key-view')
  await call('show', stage.view(), { view: 'front', isLeftAvailable: true })
  assert.match(await button.innerText(), /看左侧站台\s*C/)
  assert.equal(await button.getAttribute('aria-disabled'), 'false')
  assert.equal(await page.locator('.hud-note').isVisible(), false)
  await button.click()
  assert.deepEqual(await call('takeCalls'), ['press:view', 'release:view'])
  await call('show', stage.view(), { view: 'left', isLeftAvailable: true })
  assert.match(await button.innerText(), /看前方\s*C/)
  assert.match(await page.locator('.hud-note').innerText(), /中性方案[^]*站台门[^]*没有资料/)
  await checkLayout(page, 'view-left', '.hud', 'step3')

  stage.until(createDriver(), running(700))
  await call('show', stage.view(), { view: 'front', isLeftAvailable: false })
  assert.equal(await button.getAttribute('aria-disabled'), 'true')
  await call('refuse', 'noPlatform')
  await call('show', stage.view(), { view: 'front', isLeftAvailable: false })
  assert.equal(await page.locator('.hud-message').innerText(), '这里没有站台，进站停下后才能看左侧。')
  await call('refuse', 'tooFast')
  await call('show', stage.view(), { view: 'front', isLeftAvailable: false })
  assert.equal(await page.locator('.hud-message').innerText(), '车速低于 5 km/h 才能看左侧站台。')
  const later = stage.view()
  await call('show', alter(later, { tick: later.frame.current.tick + 200 }), { view: 'front', isLeftAvailable: false })
  assert.equal(await page.locator('.hud-message').innerText(), '', '说完就收起')
})

test('最长的提示和两个按钮挤在一行也不相叠', async () => {
  const { page } = bench
  await call('openPanel', settings)
  const stage = createStage('rules')
  stage.until(createDriver(), ({ phase }) => phase === 'readyToDepart')
  await call('show', { ...stage.view(), handle: 500 }, { view: 'left', isLeftAvailable: true })
  await checkLayout(page, 'view-crowded', '.hud', 'step3')
  for (const size of [{ width: 1024, height: 640 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size)
    const [words, confirm, view] = await Promise.all([
      page.locator('.hud-message').evaluate((node) => { const range = document.createRange(); range.selectNodeContents(node); const { left, right } = range.getBoundingClientRect(); return { left, right } }),
      page.locator('.hud-confirm').boundingBox(), page.locator('.key-view').boundingBox(),
    ])
    const guide = await page.locator('.hud-guide').boundingBox()
    assert.ok(guide && view && view.y >= guide.y && view.y + view.height <= guide.y + guide.height, `按钮高出那一行 ${JSON.stringify({ guide, view })}`)
    assert.ok(confirm && view && words.right < confirm.x && confirm.x + confirm.width < view.x, JSON.stringify({ words, confirm, view }))
  }
  await call('close')
  assert.deepEqual(bench.problems, [])
})
