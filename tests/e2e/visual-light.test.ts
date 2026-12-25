import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { openLightBench } from './visual-light.bench.ts'
import type { Glance, Pair } from './visual-light.page.ts'
import { halls, near } from './visual-tunnel.shared.ts'

// T12 灯光在真的画面上对不对：着色器和算式一致、灯随里程走、洞口平稳、不过曝、暗处有细节、前照灯真的照亮。

const { call, problems, save, close } = await openLightBench()
after(close)

const ALL = [0, 0, 1, 1] as const
const glanceAt = (frontM: number, box: readonly number[] = ALL): Promise<Glance> => call<Glance>('glance', { frontM }, box)

test('着色器和算式版逐点一致：四盏两盏、减闪开关、弯道、洞口和站内', async (t) => {
  const mouth = halls[1]?.fromM ?? assert.fail()
  const spots = [12651.3, 12700, 12704.9, 13201.7, 13250.2, mouth - 12, mouth - 1, mouth + 6, 12430].flatMap((m) => [
    { m, lateral: 0, height: -0.18, normal: [0, 1, 0] }, { m, lateral: 2.6, height: 1.5, normal: [-0.8, 0.1, 0.59] }, { m, lateral: -2.6, height: 2.2, normal: [0.9, 0.3, -0.3] },
  ])
  let worst = 0
  for (const count of [4, 2]) for (const isSteady of [false, true]) for (const frontM of [12640, 13190, 12330]) {
    const near = spots.filter(({ m }) => m > frontM - 60 && m < frontM + 360)
    for (const { m, shader, formula } of await call<Pair[]>('compareFormula', frontM, near, count, isSteady)) {
      for (const [i, value] of shader.entries()) {
        const expected = formula[i] ?? NaN, off = Math.abs(value - expected)
        worst = Math.max(worst, off)
        // 远处那盏灯本来就淡，放宽到千分之二就看不出它有没有渐变着换进换出
        assert.ok(off <= Math.max(5e-5, Math.abs(expected) * 0.01), `${m} 第 ${i} 项 ${count} 盏 减闪${isSteady}：着色器 ${value}，算式 ${expected}`)
      }
    }
  }
  t.diagnostic(`最大相差 ${worst.toExponential(2)}`)
})

test('隧道：灯影随里程走，10 m 一轮；相邻两帧没有跳变', async (t) => {
  await call('openWorld', 1920, 1080)
  const box = [0.05, 0.35, 0.2, 0.55], wall: number[] = []
  // 墙上的水渍 40 m 重复一次，隔这么远比，剩下的差别才只来自灯
  for (const fromM of [11900, 11940]) for (let i = 0; i < 10; i++) wall.push((await glanceAt(fromM + i, box)).mean)
  const first = wall.slice(0, 10), again = wall.slice(10, 20)
  t.diagnostic(`左墙 ${first.map((value) => value.toFixed(0)).join(' ')}`)
  assert.ok(Math.max(...first) > 1.6 * Math.min(...first), '没有明暗节奏')
  first.forEach((value, i) => near(again[i] ?? NaN, value, Math.max(4, value * 0.12), `第 ${i} m 和下一轮`))
  // 80 km/h、每秒 60 帧，一帧走 0.37 m
  const steepest = async (stepM: number): Promise<number> => {
    let worst = 0, last = NaN
    for (let m = 11900; m < 11911; m += stepM) {
      const { mean } = await glanceAt(m, box)
      if (!Number.isNaN(last)) worst = Math.max(worst, Math.abs(mean - last))
      last = mean
    }
    return worst
  }
  // 灯扫过去本来就快。步子小到七分之一，变化也该小到差不多七分之一；哪里断开了，它就缩不下去
  const usual = await steepest(0.37), fine = await steepest(0.053)
  t.diagnostic(`一帧走 0.37 m 最多变 ${usual.toFixed(2)}，走 0.053 m 最多变 ${fine.toFixed(2)}`)
  assert.ok(fine < usual * 0.25, `${fine} / ${usual}`)
})

test('进出洞口：全画面亮度平稳过渡，没有一下变亮或变暗', async (t) => {
  for (const [name, edgeM] of [['进衡山路', halls[1]?.fromM], ['出衡山路', halls[1]?.toM]] as const) {
    const at = edgeM ?? assert.fail(), means: number[] = []
    for (let m = at - 14; m < at + 14; m += 0.37) means.push((await glanceAt(m)).mean)
    const jumps = means.slice(1).map((value, i) => Math.abs(value - (means[i] ?? NaN))), worst = Math.max(...jumps), range = Math.max(...means) - Math.min(...means)
    t.diagnostic(`${name}：亮度 ${Math.min(...means).toFixed(0)}–${Math.max(...means).toFixed(0)}，一帧最多变 ${worst.toFixed(1)}`)
    assert.ok(worst < Math.max(4, 0.22 * range), `${name} 跳了 ${worst}`)
    for (const m of [at - 12, at, at + 12]) save(`${name}-${(m - at).toFixed(0)}`, await call<string>('picture', { frontM: m }))
  }
})

test('隧道不过曝，暗处有细节：除了灯自己，几乎没有顶到头的白，灯间的墙也不是死黑', async (t) => {
  for (const m of [11305, 11905, 12700, 13250]) {
    const all = await glanceAt(m), dark = await glanceAt(m, [0.6, 0.15, 0.95, 0.45])
    t.diagnostic(`${m}：平均 ${all.mean.toFixed(0)}，全白 ${(all.blown * 100).toFixed(2)}%；右墙 ${dark.darkest.toFixed(0)}–${dark.brightest.toFixed(0)}，平均 ${dark.mean.toFixed(0)}`)
    assert.ok(all.blown < 0.012, `${m} 过曝 ${all.blown}`)
    assert.ok(all.mean > 20 && all.mean < 90)
    assert.ok(dark.mean > 12 && dark.brightest - dark.darkest > 25, `${m} 暗处没有细节`)
    save(`隧道-${m}`, await call<string>('picture', { frontM: m }))
  }
})

test('前照灯：是场景里唯一一盏真灯，不投影；关掉以后前方轨道明显变暗，两侧近处不变', async (t) => {
  // 前方二十到五十米的轨道
  const box = [0.46, 0.55, 0.54, 0.62], side = [0, 0.1, 0.08, 0.4]
  const lit = await glanceAt(11905, box), litSide = await glanceAt(11905, side)
  await call('setHeadlight', false)
  const dark = await glanceAt(11905, box), darkSide = await glanceAt(11905, side)
  await call('setHeadlight', true)
  t.diagnostic(`前方轨道 ${dark.mean.toFixed(1)} → ${lit.mean.toFixed(1)}，左侧近处 ${darkSide.mean.toFixed(1)} → ${litSide.mean.toFixed(1)}`)
  assert.ok(lit.mean > dark.mean * 1.12, '前照灯照不出来')
  near(litSide.mean, darkSide.mean, 1.5, '近处两侧')
})

test('全程没有错误和警告', async () => {
  await call('close')
  assert.deepEqual(problems, [])
})
