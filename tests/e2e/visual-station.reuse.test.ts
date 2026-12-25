import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Drawn, Shot } from './drive.view.page.ts'
import { boarding, openStationBench } from './visual-station.bench.ts'
import type { leftover } from './visual-station.page.ts'
import { plans } from './visual-station.shared.ts'
import { frame } from './visual-tunnel.shared.ts'

// T10 车站的资源：绘制量、复用和释放。数字来自真实的 renderer.info 和显卡接口。

const { call, problems, close } = await openStationBench(5186)
after(close)

test('绘制量：全线两种视角，站内不超过 110 次，隧道不超过 60 次；第二趟起资源一个不多', async (t) => {
  const station: Shot[] = [], tunnel: Shot[] = []
  for (let m = frame.fromM; m < frame.toM; m += 9) {
    // 窗口里有车站的都算站内：前视看到前方 360 m，左侧回看 240 m
    const near = plans.find(({ fromM, toM }) => m > fromM - 420 && m < toM + 300)
    if (near) station.push(...(['front', 'left'] as const).map((view) => boarding(near.index, m, 5, { gaze: { view } })))
    else tunnel.push({ frontM: m })
  }
  type Use = Omit<Drawn, 'names'>
  const drive = async () => ({ tunnel: await call<Use>('measureAll', tunnel), station: await call<Use>('measureAll', station) })
  await drive() // 第一趟之内，露面才上传的东西会增加
  const second = await drive(), third = await drive()
  t.diagnostic(`站内 ${station.length} 个、隧道 ${tunnel.length} 个画面：${JSON.stringify(second)}`)
  assert.ok(second.station.calls <= 110, `站内 ${second.station.calls} 次`)
  assert.ok(second.tunnel.calls <= 60, `隧道 ${second.tunnel.calls} 次`)
  assert.ok(Math.max(second.station.triangles, second.tunnel.triangles) <= 200_000)
  assert.deepEqual(third, second)
})

test('来回换视角、换站 30 轮：同一处逐像素相同，几何和贴图不累积', async () => {
  const spot = boarding(1, plans[1]?.stopM ?? NaN, 5), first = await call<string>('picture', spot)
  const rounds = Array.from({ length: 30 }, (_, i) => plans.flatMap(({ index, stopM }) => (['front', 'left'] as const).map((view) => boarding(index, stopM - i, 3, { gaze: { view } })))).flat()
  const before = await call<Drawn>('measure', spot)
  await call('measureAll', rounds)
  assert.deepEqual(await call('measure', spot), before)
  assert.ok(await call<string>('picture', spot) === first, '画面变了')
})

test('反复释放再打开 10 次：显卡上和灰盒一样干净，全程没有错误和警告', async (t) => {
  await call('close')
  const shots = plans.flatMap(({ index, stopM }) => [{ frontM: stopM - 60 }, boarding(index, stopM, 4)])
  // three 自己有几个占位的东西随上下文一起丢弃，哪种外观都一样，所以拿灰盒作基线
  const base = await call<ReturnType<typeof leftover>>('leftover', shots, true)
  t.diagnostic(`每次剩 ${JSON.stringify(base)}`)
  for (let i = 0; i < 10; i++) assert.deepEqual(await call('leftover', shots), base, `第 ${i + 1} 次`)
  assert.deepEqual(problems, [])
})
