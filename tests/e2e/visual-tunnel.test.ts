import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { after, test } from 'node:test'
import type { Region, SignView } from './drive.page.ts'
import { changshuM, hengshanM, openTunnelBench, places, SIZE, xujiahuiM } from './visual-tunnel.bench.ts'
import type { LampView, Leak } from './visual-tunnel.page.ts'
import { frame, halls, line, near } from './visual-tunnel.shared.ts'

// T09 正式画面看上去对不对：在本机 Chrome 里真画。场景不指定外观，用的就是产品默认值。

const EVIDENCE = process.env.OSSTACK_SCRATCH_ROOT ? `${process.env.OSSTACK_SCRATCH_ROOT}/itrain/evidence/T09/shots` : null
const { call, problems, close } = await openTunnelBench(5183)
after(close)

async function shoot(name: string, frontM: number): Promise<void> {
  const data = await call<string>('png', frontM)
  if (!EVIDENCE) return
  mkdirSync(EVIDENCE, { recursive: true })
  writeFileSync(`${EVIDENCE}/${name}.png`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
}

test('全线没有裂缝：背景换成洋红，哪里都透不出来', async (t) => {
  const edges = halls.flatMap(({ fromM, toM }) => [...places(fromM - 40, fromM + 2, 3), ...places(toM - 40, toM + 2, 3)])
  // 一直查到常熟路停车点以后；再往前线路只剩几十米，开口占满画面，没有可查的
  const all = [...places(frame.fromM + 2, frame.toM - 100, 6), ...edges]
  await call('resize', 960, 540, 1)
  try {
    const leaks = await call<Leak[]>('findLeaks', all)
    assert.equal((await call<Leak[]>('findLeaks', [11300], true)).length, 1, '拿掉管片都查不出来，这个检查没有用')
    t.diagnostic(`${all.length} 处，漏光 ${leaks.length} 处`)
    assert.deepEqual(leaks, [])
  } finally {
    await call('resize', ...SIZE, 1)
  }
})

test('站前标和限速牌：在右侧、够大、有反差、没被挡住', async () => {
  const markers = line.stations.flatMap(({ id, stopM }) => line.stationMarkersM.value.map((marker) => ({ name: `marker-${id}-${marker}`, signM: stopM.value - marker })))
  for (const { name, signM } of [...markers, { name: 'code-12800-65', signM: 12800 }]) {
    if (signM - 14 < frame.fromM) continue
    const view = await call<SignView | null>('signView', signM - 13.4, name)
    assert.ok(view, `${name} 没有显示`)
    near(view.distanceM, 15, 0.5, name)
    assert.ok(view.left > 0.5 && view.right < 1 && view.right > view.left, `${name} ${JSON.stringify(view)}`)
    assert.ok((view.bottom - view.top) * SIZE[1] > 40, `${name} 太小`)
    const face = await call<Region>('region', signM - 13.4, view.left, view.top, view.right, view.bottom)
    assert.ok(face.brightest - face.darkest > 150 && face.r > 130, `${name} 看不清 ${JSON.stringify(face)}`)
  }
})

test('隧道是暗的，灯下和灯间有节奏；轨面、积水有高光', async (t) => {
  const luma = ({ r, g, b }: Region) => 0.3 * r + 0.59 * g + 0.11 * b
  const wall: number[] = []
  for (let m = 11900; m < 11910; m++) wall.push(luma(await call<Region>('region', m, 0.05, 0.35, 0.2, 0.55)))
  const whole = luma(await call<Region>('region', 11905, 0, 0, 1, 1))
  t.diagnostic(`左墙 10 m 内亮度 ${wall.map((value) => value.toFixed(0)).join(' ')}；全画面平均 ${whole.toFixed(0)}`)
  assert.ok(Math.max(...wall) > 1.6 * Math.min(...wall), '灯下和灯间分不出来')
  assert.ok(whole > 20 && whole < 90, `全画面平均 ${whole}`)
  const bed = await call<Region>('region', 11905, 0.42, 0.7, 0.58, 0.95)
  assert.ok(bed.brightest > 140 && luma(bed) < 80, `钢轨和道床分不开 ${JSON.stringify(bed)}`)
})

test('从灯列看得出弯的方向和松紧，前五盏都没被挡住', async (t) => {
  for (const [m, side] of [[13250, 1], [12700, -1]] as const) {
    const lamps = (await call<LampView[]>('lampViews', m, 6)).slice(1)
    t.diagnostic(`${m}：${lamps.map(({ aheadM, x, luma }) => `${aheadM} m ${x.toFixed(3)}/${luma.toFixed(0)}`).join('，')}`)
    assert.ok(lamps.every(({ luma }) => luma > 180), `${m} 灯被挡住或不亮`)
    // 直线上灯列朝灭点收，弯道上还要往弯内多偏；和直线同样距离的灯比
    const straight = (await call<LampView[]>('lampViews', 11900 + m % 10, 6)).slice(1)
    lamps.forEach(({ x }, i) => assert.ok(side * (x - (straight[i]?.x ?? NaN)) > 0, `${m} 第 ${i + 1} 盏`))
    // 半径 R 的弯，前方 d 米处偏出 d²/2R，看过去是 d/2R 的角；画面半宽是 58° 半角的正切乘宽高比
    const curve = line.curves.find(({ fromM, toM }) => m > fromM && m < toM) ?? assert.fail()
    const last = lamps.at(-1) ?? assert.fail(), shift = side * (last.x - (straight.at(-1)?.x ?? NaN))
    const expected = last.aheadM / (2 * curve.radiusM) / (2 * Math.tan(29 * Math.PI / 180) * SIZE[0] / SIZE[1])
    t.diagnostic(`${m}：60 m 外偏 ${shift.toFixed(4)}，按半径 ${curve.radiusM} m 应为 ${expected.toFixed(4)}`)
    near(shift, expected, expected * 0.2, `${m} 弯的松紧`)
  }
})

test('留下实际画面供审查，全程没有错误和警告', async () => {
  for (const m of [11300, 12700, 13250]) await shoot(`${m}`, m)
  await shoot('站前标-衡山路150', hengshanM - 150 - 13.4)
  await shoot('站前标-常熟路350', changshuM - 350 - 13.4)
  await shoot('限速牌-12800', 12800 - 13.4)
  await shoot('进站-衡山路', hengshanM - 240)
  await shoot('出站-徐家汇', xujiahuiM)
  await shoot('直线-11905', 11905)
  assert.deepEqual(problems, [])
})
