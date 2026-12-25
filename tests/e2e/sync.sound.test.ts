import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import type { SoundMoment, TrainSound } from '../../src/audio/params.ts'
import type { Measure, Rendered, Step } from './audio.page.ts'
import { openBench, type Bench } from './drive.stage.ts'

// T14 声音调校：试听说惰行、过弯偏亮，还一阵一阵像风声，盖住了弯道。这里量的就是这几样，别的判据在 audio.test.ts。

let bench: Bench
before(async () => { bench = await openBench('audio.page.ts') })
after(() => bench?.close())

const db = (ratio: number): number => 20 * Math.log10(Math.max(ratio, 1e-9))
const SECONDS = 10, RATE = 44_100
interface Heard {
  readonly sound: Measure
  /** 随转向架经过的起伏，占平均响度多少 */
  readonly swell: number
  /** 尖啸所在的 2.2 至 3 kHz 有多响，dBFS */
  readonly squealDb: number
}
async function hear(moment: Partial<SoundMoment> & { readonly speedMs: number }, train: Partial<TrainSound> = {}): Promise<Heard> {
  const steps: Step[] = [{ atS: 0, moment }], { spans: [sound], wav } = await bench.call<Rendered>('render', steps, SECONDS, [{ fromS: 1, toS: SECONDS }], { train, wantsWav: true })
  const { rms } = await bench.call<{ rms: number[] }>('envelope'), level = rms.slice(50), mean = level.reduce((a, b) => a + b, 0) / level.length
  // 单独取出每节车一次的那个频率，噪声自己的忽大忽小不算进来
  const hz = moment.speedMs / (train.carLengthM ?? 23.2), sum = (wave: (rad: number) => number) => level.reduce((all, value, i) => all + (value - mean) * wave(2 * Math.PI * hz * i / 50), 0)
  return { sound: sound ?? assert.fail(), swell: 2 * Math.hypot(sum(Math.cos), sum(Math.sin)) / level.length / mean, squealDb: bandDb(Buffer.from(wav ?? '', 'base64'), 2200, 3000) }
}
/** 某一段频率的总响度：加窗分块，逐条谱线相加。wav 是双声道 32 位浮点，跳过第一秒 */
function bandDb(wav: Buffer, fromHz: number, toHz: number): number {
  const size = 1024, blocks = 160, hop = Math.floor(((wav.length - 44) / 8 - RATE - size) / blocks)
  let power = 0
  for (let block = 0; block < blocks; block++) {
    for (let bin = Math.ceil(fromHz * size / RATE); bin * RATE / size <= toHz; bin++) {
      let re = 0, im = 0
      for (let i = 0; i < size; i++) {
        const value = wav.readFloatLE(44 + (RATE + block * hop + i) * 8) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / size)), rad = 2 * Math.PI * bin * i / size
        re += value * Math.cos(rad)
        im += value * Math.sin(rad)
      }
      power += 2 * (re * re + im * im) / (size * size * 0.375) / blocks
    }
  }
  return 10 * Math.log10(Math.max(power, 1e-14))
}
const show = ({ sound: { rms, centreHz, bands }, swell, squealDb }: Heard): string =>
  `${db(rms).toFixed(1)} dBFS，平均 ${centreHz.toFixed(0)} Hz，起伏 ${(swell * 100).toFixed(0)}%，频段 ${bands.map((share) => share.toFixed(2)).join(' ')}，2.2 至 3 kHz ${squealDb.toFixed(1)} dBFS`

test('惰行低沉、平稳：低频占得住，不再一阵一阵；快和慢仍分得清', async (t) => {
  const fast = await hear({ speedMs: 20, cover: 1 }), slow = await hear({ speedMs: 8, cover: 1 }), open = await hear({ speedMs: 20 })
  for (const [name, heard] of Object.entries({ 隧道快: fast, 隧道慢: slow, 露天快: open })) t.diagnostic(`${name}：${show(heard)}`)
  for (const { sound, swell } of [fast, open]) {
    assert.ok(swell < 0.12, `起伏 ${swell}`)
    assert.ok(sound.centreHz < 650, `平均 ${sound.centreHz} Hz`)
  }
  // 露天本来就比洞里轻、亮一些
  assert.ok((fast.sound.bands[0] ?? 0) > 0.3 && (open.sound.bands[0] ?? 0) > 0.15, `低频占 ${fast.sound.bands[0]}、${open.sound.bands[0]}`)
  assert.ok(db(fast.sound.rms) > db(slow.sound.rms) + 5 && fast.sound.centreHz > slow.sound.centreHz)
})

test('过弯：尖啸听得出，又不突兀；半径 500 m 的弯和胶轮没有', async (t) => {
  const straight = await hear({ speedMs: 15, cover: 1 }), bend = await hear({ speedMs: 15, cover: 1, curvature: 1 / 300 }), gentle = await hear({ speedMs: 15, cover: 1, curvature: 1 / 500 })
  const tyred = { isTyred: true, cars: 4, carLengthM: 11 }, tyre = await hear({ speedMs: 15, cover: 1 }, tyred), tyreBend = await hear({ speedMs: 15, cover: 1, curvature: 1 / 300 }, tyred)
  for (const [name, heard] of Object.entries({ 直线: straight, '300 m 弯': bend, '500 m 弯': gentle, 胶轮直线: tyre, 胶轮过弯: tyreBend })) t.diagnostic(`${name}：${show(heard)}`)
  const more = bend.squealDb - straight.squealDb
  assert.ok(more > 4, `弯道只多 ${more.toFixed(1)} dB`)
  assert.ok(bend.squealDb < db(bend.sound.rms) - 10, '尖啸要远轻于滚动声')
  assert.ok(Math.abs(db(bend.sound.rms) - db(straight.sound.rms)) < 1, '总响度不能突然跳起来')
  assert.ok(Math.abs(gentle.squealDb - straight.squealDb) < 0.2 && Math.abs(tyreBend.squealDb - tyre.squealDb) < 0.2)
  assert.ok(tyre.sound.centreHz < straight.sound.centreHz * 0.85 && db(tyre.sound.rms) < db(straight.sound.rms) - 2, '胶轮仍比钢轮闷、轻')
})
