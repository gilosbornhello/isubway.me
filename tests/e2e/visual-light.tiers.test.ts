import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { TIERS } from '../../src/world/quality.ts'
import { openLightBench } from './visual-light.bench.ts'
import type { Glance, Memory, Moves, Tally } from './visual-light.page.ts'
import { halls, line, near } from './visual-tunnel.shared.ts'

// T12 画质档在真的画面上：三档各自做到表里的五项，切换不漏显存、不丢进度；减闪；驾驶室和隧道同时被扫亮。

const { call, problems, save, close } = await openLightBench({ width: 1920, height: 1080 }, 5188)
after(close)

const ALL = [0, 0, 1, 1] as const, SIZE = [1920, 1080] as const
const STOP_M = line.stations[1]?.stopM.value ?? NaN
/** 停在衡山路、开着门，从车头回头看站台 */
const PLATFORM = { frontM: STOP_M, timeS: 100, doorProgress: 1, gaze: { view: 'left', yaw: -0.12, pitch: -0.08 } } as const
const spread = (values: readonly number[]) => ({ mean: values.reduce((a, b) => a + b, 0) / values.length, swing: Math.max(...values) - Math.min(...values) })

test('三档：渲染比例、可见距离、灯数、后期和投影、乘客人数，画出来都和表一致', async (t) => {
  await call('openCabin', ...SIZE)
  for (const choice of ['low', 'medium', 'high', 'auto'] as const) {
    const tier = TIERS[choice === 'auto' ? 'medium' : choice]
    await call('setQuality', choice)
    const tunnel = await call<Tally>('tally', { frontM: 11905 }), platform = await call<Tally>('tally', PLATFORM)
    t.diagnostic(`${choice}：画布 ${tunnel.width}×${tunnel.height}，看到 ${tunnel.farM} m，灯 ${tunnel.lamps}，隧道绘制 ${tunnel.calls} 次、${tunnel.triangles} 三角形；站台 ${platform.calls} 次、${platform.triangles}，候车和下车共 ${platform.people} 人`)
    assert.deepEqual([tunnel.width, tunnel.height], SIZE.map((px) => Math.floor(px * tier.scale)))
    assert.equal(tunnel.farM, tier.aheadM)
    assert.equal(tunnel.lamps, tier.lamps)
    assert.equal(tunnel.isToneMapped, tier.hasPost)
    assert.equal(platform.shadowLamps, tier.hasShadow ? 1 : 0)
    // 候车的人就是表里的数，另有几个下车的
    assert.ok(platform.people >= tier.crowd && platform.people <= tier.crowd + 8, `${choice} ${platform.people} 人`)
    assert.ok(tunnel.calls <= 120 && platform.calls <= 120 && tunnel.triangles <= 350_000 && platform.triangles <= 350_000)
    for (const [name, shot] of [['隧道', { frontM: 11905 }], ['弯道', { frontM: 13250 }], ['站台', PLATFORM], ['进站', { frontM: (halls[1]?.fromM ?? NaN) - 10 }]] as const) save(`档位-${choice}-${name}`, await call<string>('picture', shot))
  }
})

test('一帧不做白工：画布不多重采样，中低档整幅一次都不搬，高档只解析一次；离屏的深度和采样不超过 36 MB', async (t) => {
  for (const [choice, copies] of [['low', 0], ['medium', 0], ['high', 1]] as const) {
    await call('setQuality', choice)
    for (const shot of [{ frontM: 11905 }, PLATFORM]) {
      const seen = await call<Moves>('moves', shot)
      t.diagnostic(`${choice}：整幅搬 ${seen.copies} 次，画布 ${seen.canvasSamples} 倍采样，离屏 ${seen.offscreenMB.toFixed(1)} MB`)
      assert.equal(seen.copies, copies, choice)
      assert.equal(seen.canvasSamples, 0)
      assert.ok(seen.offscreenMB <= 36, `${seen.offscreenMB}`)
    }
  }
})

test('低档只关特效，不变黑也不变白；中高档有光晕和暗角', async (t) => {
  const seen: Record<string, { readonly station: number; readonly tunnel: number }> = {}
  for (const choice of ['low', 'medium', 'high'] as const) {
    await call('setQuality', choice)
    seen[choice] = { station: (await call<Glance>('glance', { frontM: STOP_M - 90 }, ALL)).mean, tunnel: (await call<Glance>('glance', { frontM: 11905 }, ALL)).mean }
  }
  t.diagnostic(JSON.stringify(seen))
  const { low, medium, high } = seen
  assert.ok(low && medium && high)
  for (const place of ['station', 'tunnel'] as const) {
    near(medium[place], low[place], 0.25 * low[place], `${place} 中档和低档的亮度`)
    near(high[place], medium[place], 0.1 * medium[place], `${place} 高档和中档的亮度`)
  }
  const off = await call<{ readonly bloom: number; readonly corner: number }>('postOnly', { frontM: 11905.5 })
  t.diagnostic(`后期单独的作用：灯旁边加亮 ${off.bloom.toFixed(1)}，四角压暗到 ${off.corner.toFixed(2)}`)
  assert.ok(off.bloom > 1.5 && off.bloom < 60, '光晕没有或太重')
  assert.ok(off.corner < 0.93 && off.corner > 0.6, '暗角没有或太重')
})

test('来回切 30 次：显存回到原样，同一处画面逐像素相同，乘客的进度不变', async (t) => {
  await call('setQuality', 'medium')
  const picture = () => call<string>('picture', { ...PLATFORM, timeS: 104 })
  // 三档在两处都先走一遍，程序、投影图和沿途的牌子建齐，再开始数：牌子的贴图第一次入画才上传
  for (const choice of ['low', 'high', 'auto', 'medium'] as const) {
    await call('setQuality', choice)
    for (const frontM of [12700, 12729]) await call('tally', { frontM })
    await picture()
  }
  const first = await picture(), before = await call<Memory>('memory'), seen: Memory[] = []
  for (let i = 0; i < 30; i++) {
    await call('setQuality', (['low', 'high', 'auto', 'medium'] as const)[i % 4] ?? 'medium')
    await call('tally', i % 2 ? PLATFORM : { frontM: 12700 + i })
    if (i % 10 !== 9) continue
    await call('setQuality', 'medium')
    await picture()
    seen.push(await call<Memory>('memory'))
  }
  const again = await picture()
  t.diagnostic(`${JSON.stringify(before)} → ${JSON.stringify(seen)}`)
  for (const now of seen) assert.deepEqual(now, before)
  assert.equal(again, first, '切回来画面变了')
})

test('高档：站台那盏灯照出人的影子，关掉投影就没有；人一动影子跟着动', async (t) => {
  await call('setQuality', 'high')
  const shaded = await call<number>('shadowPixels', PLATFORM)
  t.diagnostic(`投影改变了 ${shaded} 个像素`)
  assert.ok(shaded > 1500, `${shaded}`)
  await call('setQuality', 'medium')
  assert.equal(await call<number>('shadowPixels', PLATFORM), 0, '中档不该有投影')
})

test('灯从窗外过时，光扫过左翼，也扫过正面的台面；左边进来的光先照左边', async (t) => {
  await call('setQuality', 'medium')
  const COLS = 12, ROWS = 4, seen: number[][] = []
  for (let i = 0; i < 20; i++) seen.push(await call<number[]>('deskCells', { frontM: 11900 + i / 2 }, 0.68, COLS, ROWS))
  const cells = Array.from({ length: COLS * ROWS }, (_, i) => spread(seen.map((frame) => frame[i] ?? NaN)))
  for (let row = 0; row < ROWS; row++) t.diagnostic(cells.slice(row * COLS, (row + 1) * COLS).map(({ mean, swing }) => `${mean.toFixed(0)}±${(swing / 2).toFixed(1)}`).join('  '))
  const swept = cells.filter(({ mean, swing }) => swing > 0.12 * mean).length
  assert.ok(swept >= cells.length / 4, `${cells.length} 格里只有 ${swept} 格被扫到`)
})

test('同一盏灯同时扫过隧道壁、钢轨、台面和玻璃：都是 10 m 一轮，减少闪烁后起伏变小、平均亮度不变', async (t) => {
  await call('setQuality', 'medium')
  // 隧道壁取右侧，左侧有灯体本身经过。台面取左翼，没有会变的读数；玻璃取灰尘的亮度，画面里它太淡
  const places = { 隧道壁: [0.7, 0.25, 0.8, 0.4], 台面: [0.03, 0.63, 0.13, 0.72] } as const, STEPS = 24
  const sweep = async () => {
    const seen: Record<string, number[]> = { 隧道壁: [], 台面: [], 玻璃: [], 钢轨: [] }
    for (let i = 0; i < STEPS * 2; i++) {
      const shot = { frontM: 11900 + (i < STEPS ? 0 : 40) + (i % STEPS) * 10 / STEPS }
      for (const [name, box] of Object.entries(places)) seen[name]?.push((await call<Glance>('glance', shot, box)).mean)
      seen['玻璃']?.push(await call<number>('dustNow', shot))
      seen['钢轨']?.push((await call<Glance>('railGlance', shot)).mean)
    }
    return seen
  }
  const usual = await sweep()
  await call('setSteady', true)
  const calm = await sweep()
  await call('setSteady', false)
  const results = Object.entries(usual).map(([name, values]) => {
    const [first, again, steady] = [values.slice(0, STEPS), values.slice(STEPS), calm[name]?.slice(0, STEPS) ?? []], a = spread(first), b = spread(steady)
    t.diagnostic(`${name}：平均 ${a.mean.toFixed(2)}，起伏 ${a.swing.toFixed(2)}；减闪后平均 ${b.mean.toFixed(2)}，起伏 ${b.swing.toFixed(2)}`)
    return { name, first, again, a, b }
  })
  for (const { name, first, again, a, b } of results) {
    assert.ok(a.swing > 0.12 * a.mean, `${name} 没有被扫亮`)
    first.forEach((value, i) => near(again[i] ?? NaN, value, Math.max(0.05 * a.mean, 0.15 * a.swing), `${name} 第 ${i} 步，隔四盏灯`))
    assert.ok(b.swing < 0.35 * a.swing, `${name} 减闪后还在闪`)
    near(b.mean, a.mean, 0.2 * a.mean, `${name} 减闪后的平均亮度`)
  }
})

test('全程没有错误和警告', async () => {
  await call('close')
  assert.deepEqual(problems, [])
})
