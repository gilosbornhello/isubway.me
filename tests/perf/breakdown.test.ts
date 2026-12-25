import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { openLightBench } from '../e2e/visual-light.bench.ts'
import { spreadOf } from './meter.ts'
import { loadNow } from './ride.ts'

// 一帧的时间花在哪里：同一处，各种画法轮流量，每次都等显卡做完。只用来定位，不当验收；验收看 budget.test.ts。

const SIZE = [1920, 981] as const, ROUNDS = 12, FRAMES = 12
const { call, close } = await openLightBench({ width: SIZE[0], height: SIZE[1] }, 5189)
after(close)

interface Way { readonly name: string; readonly quality?: 'low' | 'medium' | 'high'; readonly size?: readonly [number, number]; readonly lamps?: number; readonly hasHeadlight?: boolean; readonly isWorldOnly?: boolean }
/** 低档按 0.7 缩，放大到这么大，画布正好和中档一样 */
const LOW_FULL = [2743, 1402] as const
const WAYS: readonly Way[] = [
  { name: '中档' }, { name: '中档，不算灯', lamps: 0 }, { name: '中档，没有前照灯', hasHeadlight: false },
  { name: '中档，只画世界', isWorldOnly: true }, { name: '中档，只画世界，不算灯', isWorldOnly: true, lamps: 0 }, { name: '低档原尺寸，只画世界', quality: 'low', size: LOW_FULL, isWorldOnly: true },
  { name: '低档原尺寸', quality: 'low', size: LOW_FULL }, { name: '中档，长宽各一半', size: [960, 490] }, { name: '高档', quality: 'high' }, { name: '低档', quality: 'low' },
]

test('隧道里一帧各项花多少', async (t) => {
  await call('openCabin', ...SIZE)
  const ALONE = { '对照：只清屏': 'none', '清屏加合成，不算光晕': 'smooth', '清屏加合成和光晕': 'finish', '同上，两倍采样': 'sampled' }, spent = new Map<string, number[]>([...Object.keys(ALONE), ...WAYS.map(({ name }) => name)].map((name) => [name, []]))
  for (let round = 0; round < ROUNDS; round++) {
    await call('resize', ...SIZE)
    for (const [name, step] of Object.entries(ALONE)) spent.get(name)?.push(...await call<number[]>('costOfNothing', FRAMES, step))
    for (const { name, quality = 'medium', size = SIZE, ...tweak } of WAYS) {
      await call('setQuality', quality)
      await call('resize', ...size)
      spent.get(name)?.push(...await call<number[]>('cost', { frontM: 11700 + round * 20 }, FRAMES, tweak))
    }
  }
  t.diagnostic(`负载 ${loadNow().load1?.toFixed(1)}；浏览器${await call<boolean>('hasGpuTimer') ? '给' : '不给'}量显卡的时间`)
  for (const [name, values] of spent) {
    const { p50, p95 } = spreadOf(values), sorted = [...values].sort((a, b) => a - b), at = (share: number) => (sorted[Math.floor(sorted.length * share)] ?? NaN).toFixed(1)
    // 最快的那些帧没有被别的程序打断，最接近这种画法本身的花费
    t.diagnostic(`${name}：最快 ${at(0)}，10% ${at(0.1)}，中位 ${p50.toFixed(1)}，95% ${p95.toFixed(1)} ms`)
    assert.equal(values.length, ROUNDS * FRAMES)
  }
})

test('没有计时扩展时的估法和真等出来的对照，只记录', async (t) => {
  const waited: number[] = [], guessed: number[] = []
  await call('setQuality', 'medium')
  await call('resize', ...SIZE)
  for (let round = 0; round < 8; round++) {
    waited.push(...await call<number[]>('cost', { frontM: 11700 + round * 20 }, 20))
    guessed.push(...await call<number[]>('fenceCost', { frontM: 11700 + round * 20 }, 20))
  }
  const show = (values: readonly number[]) => { const { p50, p95 } = spreadOf(values); return `中位 ${p50.toFixed(1)}，95% ${p95.toFixed(1)} ms，${values.length} 帧` }
  t.diagnostic(`等显卡做完：${show(waited)}；栅栏估计：${show(guessed)}`)
  assert.ok(guessed.length >= 160)
})
