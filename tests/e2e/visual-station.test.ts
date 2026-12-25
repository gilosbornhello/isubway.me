import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import type { Shot } from './drive.view.page.ts'
import { boarding, EVIDENCE, openStationBench, stopped } from './visual-station.bench.ts'
import type { Patch } from './visual-station.page.ts'
import { plans } from './visual-station.shared.ts'
import { frame } from './visual-tunnel.shared.ts'

// T10 第七步：在本机 Chrome 里真画三座站，1920×1080。场景的装法与正式界面相同。

const { call, problems, close } = await openStationBench(5185)
after(close)

/** 站口外多远开始看。常熟路前面是弯道，更远处被隧道壁挡住 */
const SEEN_FROM_M: Readonly<Record<number, number>> = { 1: 130, 2: 60 }

async function shoot(name: string, shot: Shot): Promise<void> {
  const data = await call<string>('picture', shot)
  if (!EVIDENCE) return
  mkdirSync(EVIDENCE, { recursive: true })
  writeFileSync(`${EVIDENCE}/${name}.png`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
}

test('三站各留：隧道里望见、驶入、站台中段、左侧停站、乘客上车，另有近景', async () => {
  for (const { index, stopM, platform, name: { zh } } of plans) {
    if (index > 0) await shoot(`${zh}-1-隧道里望见`, { frontM: platform.fromM - (SEEN_FROM_M[index] ?? NaN) })
    await shoot(`${zh}-2-驶入`, { frontM: platform.fromM + (index === 0 ? 20 : -12) })
    await shoot(`${zh}-3-站台中段`, { frontM: platform.fromM + 95 })
    await shoot(`${zh}-4-左侧停站关门`, stopped(stopM))
    await shoot(`${zh}-5-左侧乘客上车`, boarding(index, stopM, 4))
  }
  const { stopM } = plans[1] ?? assert.fail()
  await shoot('近景-转头看车门', boarding(1, stopM, 3.2, { gaze: { view: 'left', yaw: -0.25, pitch: -0.1 } }))
  await shoot('近景-转头看站台', boarding(1, stopM, 3.2, { gaze: { view: 'left', yaw: 0.6, pitch: 0 } }))
  await shoot('半开的车门', { ...stopped(stopM), doorProgress: 0.5 })
  await shoot('离站-车头出站台', { frontM: stopM + 6 })
})

test('从隧道里先看到光：站口比同样远的隧道深处亮得多', async (t) => {
  for (const { index, platform, name } of plans.slice(1)) {
    const aheadM = SEEN_FROM_M[index] ?? NaN, shot = { frontM: platform.fromM - aheadM }, mouth = await call<{ x: number; y: number } | null>('locate', shot, platform.fromM, 0, 1.85)
    assert.ok(mouth)
    assert.ok(await call<number>('seenPixels', shot, 'station') > 200, `${name.zh} ${aheadM} m 外被挡住了`)
    // 只取洞口以内。对照是同一灯位、前方没有车站的直隧道
    const halfX = 0.009 * 130 / aheadM, halfY = 0.016 * 130 / aheadM, around = (x: number, y: number) => [x - halfX, y - halfY, x + halfX, y + halfY]
    const seen = await call<Patch>('patch', shot, ...around(mouth.x, mouth.y)), dark = await call<Patch>('patch', { frontM: 11900 + shot.frontM % 10 }, ...around(0.5, 0.5))
    t.diagnostic(`${name.zh} ${aheadM} m：站口平均 ${seen.mean.toFixed(0)}，最亮 ${seen.brightest.toFixed(0)}；没有车站时平均 ${dark.mean.toFixed(0)}，最亮 ${dark.brightest.toFixed(0)}`)
    // 只比平均：最亮的点没有用，隧道灯自己就有 240 多
    const isBright = (patch: Patch) => patch.mean > 1.5 * dark.mean && patch.mean > dark.mean + 25
    assert.ok(isBright(seen), `${name.zh} 看不到站里的光`)
    // 反例：把车站藏起来，同一处就必须不达标，否则这个判据没有用
    const hidden = await call<Patch>('patch', shot, ...around(mouth.x, mouth.y), 'station')
    t.diagnostic(`${name.zh} 藏掉车站后平均 ${hidden.mean.toFixed(0)}`)
    assert.ok(!isBright(hidden), `${name.zh} 没有车站也算亮：${hidden.mean}`)
  }
})

test('衡山路下车近景：同一处画面，门刚开完、走出车门、走远各不相同', async () => {
  const { stopM } = plans[1] ?? assert.fail(), gaze = { view: 'left', yaw: -0.12, pitch: -0.08 } as const
  const seen = new Set<string>()
  for (const [name, waitS] of [['0-车里等着', 0], ['1-走出车门', 1.6], ['2-走上站台', 2.6], ['3-走向楼梯', 5]] as const) {
    const shot = boarding(1, stopM, waitS, { gaze })
    seen.add(await call<string>('picture', shot))
    await shoot(`衡山路-6-下车${name}`, shot)
  }
  assert.equal(seen.size, 4)
})

test('三站分得开：灯色由暖到冷；明暗分层，不是一片平', async (t) => {
  const cools: number[] = []
  for (const { platform, name } of plans) {
    const shot = { frontM: platform.fromM + 95 }, whole = await call<Patch>('patch', shot, 0, 0, 1, 1), ceiling = await call<Patch>('patch', shot, 0, 0, 0.35, 0.35)
    t.diagnostic(`${name.zh}：全画面平均 ${whole.mean.toFixed(0)}，暗 ${whole.darkest.toFixed(0)}，亮 ${whole.brightest.toFixed(0)}，冷暖 ${whole.cool.toFixed(1)}，吊顶冷暖 ${ceiling.cool.toFixed(1)}`)
    cools.push(ceiling.cool)
    assert.ok(whole.mean > 50 && whole.mean < 170, `${name.zh} 平均 ${whole.mean}`)
    assert.ok(whole.darkest < 25 && whole.brightest > 230, `${name.zh} 没有层次`)
  }
  assert.ok((cools[0] ?? NaN) < (cools[1] ?? NaN) - 5 && (cools[1] ?? NaN) < (cools[2] ?? NaN) - 5, `冷暖 ${cools.join(' ')}`)
})

test('没有洞：进站、站内、停站回头、转头，背景都透不出来', async (t) => {
  assert.ok(await call<number>('countHoles', stopped(plans[1]?.stopM ?? NaN), 'station') > 1000, '拿掉车站都查不出来，这个检查没有用')
  const shots = plans.flatMap(({ stopM, platform }): Shot[] => [
    ...Array.from({ length: 28 }, (_, i) => ({ frontM: Math.max(frame.fromM + 2, platform.fromM - 40 + i * 8.7) })),
    ...[-1, -0.5, 0, 0.5, 1].flatMap((yaw) => [-0.43, 0, 0.43].flatMap((pitch) => [0, 1].map((doorProgress): Shot => ({ ...stopped(stopM), doorProgress, gaze: { view: 'left', yaw, pitch } })))),
  ])
  t.diagnostic(`${shots.length} 个画面`)
  assert.deepEqual(await call('findHoles', shots), [])
})

test('左侧视角里真的看得见车门、车身和人；前视驶入时看得见人', async (t) => {
  for (const { index, stopM, platform, name } of plans) {
    const shot = boarding(index, stopM, 4), pixels = (of: Shot, prefix: string) => call<number>('seenPixels', of, prefix)
    const doors = await pixels(shot, 'doors'), cars = await pixels(shot, 'car'), people = await pixels(shot, 'body'), coming = await pixels({ frontM: platform.fromM + 95 }, 'body')
    t.diagnostic(`${name.zh}：门 ${doors}，车身 ${cars}，人 ${people}，驶入时人 ${coming} 像素`)
    assert.ok(doors > 5000 && cars > 50_000 && people > 20_000 && coming > 1500)
  }
  assert.deepEqual(problems, [])
})
