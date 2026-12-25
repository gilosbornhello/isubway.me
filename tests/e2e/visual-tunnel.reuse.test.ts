import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Stats } from './drive.page.ts'
import { changshuM, hengshanM, openTunnelBench, places, SIZE, xujiahuiM } from './visual-tunnel.bench.ts'
import type { LiveObjects } from './visual-tunnel.page.ts'
import { frame } from './visual-tunnel.shared.ts'

// T09 正式画面的资源：绘制量、分段回收、原点平移和释放。数字都来自真实的 renderer.info。

const { call, problems, version, close } = await openTunnelBench(5184)
after(close)

test('全线：绘制次数不超过 60，三角形不超过 20 万，第二趟起资源一个不多', async (t) => {
  const all = places(frame.fromM, frame.toM, 3)
  const drive = () => call<{ min: Stats; max: Stats }>('sweep', all)
  const trip = await drive(), again = await drive()
  t.diagnostic(`${all.length} 处：${JSON.stringify(trip)}`)
  // 灰盒每段只有一个网格；正式画面少了这些，说明默认外观选错了
  assert.ok(trip.max.geometries > 9 && trip.max.textures > 10, '默认画面不是正式隧道')
  assert.ok(trip.max.calls <= 60, `绘制 ${trip.max.calls} 次`)
  assert.ok(trip.max.triangles <= 200_000, `三角形 ${trip.max.triangles}`)
  for (const key of ['geometries', 'textures', 'objects'] as const) assert.deepEqual([again.min[key], again.max[key]], [trip.max[key], trip.max[key]], key)
})

test('多次跨原点往返：回到同一处逐像素相同，资源不增长', async () => {
  const spots = [11300, 12700, 13250, hengshanM]
  const first: string[] = []
  for (const m of spots) first.push(await call<string>('png', m))
  const before = await call<Stats>('render', 13250)
  for (let i = 0; i < 20; i++) await call('sweep', [xujiahuiM, 11299.9, 11300.1, 11900.1 + i, changshuM - i, 11099.9, 13250])
  assert.deepEqual(await call('render', 13250), before)
  for (const [i, m] of spots.entries()) assert.ok(await call<string>('png', m) === first[i], `${m} 处画面变了`)
})

test('换原点和换分段的那一刻，画面变化不比别处大', async (t) => {
  // 原点每 200 m、分段每 60 m 换一次；灯影每 10 m、水渍每 40 m 一轮，拿前后同相位的几步作对照
  for (const m of [11300, 11500, 11720, 12100, 12700, 12740, 13100, 13300]) {
    const at = (shiftM: number) => call<number>('difference', m + shiftM - 0.02, m + shiftM + 0.02)
    const others: number[] = []
    for (const shiftM of [-10, 10, -40, 40]) others.push(await at(shiftM))
    const usual = Math.max(...others), here = await at(0)
    t.diagnostic(`${m}：${here.toFixed(3)}，平时 ${usual.toFixed(3)}`)
    assert.ok(here <= usual * 1.5 + 0.1, `${m}：${here}，平时 ${usual}`)
  }
})

test('按 80 km/h 每帧前进，换段时没有长停顿', async (t) => {
  const all = places(11700, 12000, 80 / 3.6 / 60)
  await call('timeRender', all.slice(0, 60))
  const times = (await call<number[]>('timeRender', all)).sort((a, b) => a - b)
  const at = (share: number) => times[Math.floor((times.length - 1) * share)] ?? NaN
  t.diagnostic(`${times.length} 帧，中位 ${at(0.5).toFixed(1)}，95% ${at(0.95).toFixed(1)}，最长 ${at(1).toFixed(1)} ms；无头 Chrome ${version}，${SIZE.join('×')}`)
  assert.ok(at(1) <= 100, `最长 ${at(1)} ms`)
})

test('反复释放再打开 20 次：显存资源清零，画布摘下，全程没有错误和警告', async (t) => {
  for (let i = 0; i < 20; i++) {
    assert.deepEqual(await call('close'), { geometries: 0, textures: 0, isAttached: false })
    await call('openDefault', ...SIZE)
    assert.ok((await call<Stats>('render', 11300)).calls > 0)
  }
  assert.deepEqual(await call('leftoverOfMaterials', 5), { textures: 0, buffers: 0, framebuffers: 0 }, '材质包没有拆干净')
  await call('close')
  // three 自己有几个占位贴图随上下文一起丢弃，两种外观都一样，所以拿灰盒作基线
  const spots = [11051, 11300, 12700]
  const base = await call<LiveObjects>('leftoverOf', { look: 'graybox' }, spots)
  const formal = await call<LiveObjects>('leftoverOf', {}, spots)
  t.diagnostic(`显卡上没删的：灰盒 ${JSON.stringify(base)}，正式 ${JSON.stringify(formal)}`)
  assert.deepEqual(formal, base)
  assert.deepEqual(problems, [])
})
