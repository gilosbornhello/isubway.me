import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { createSim, restartFromDeparture, type SimEvent, type SimState, type Snapshot } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS, type DriveAction } from '../../src/input/actions.ts'
import { createMapper } from '../../src/input/mapper.ts'
import { line, options, vehicle, type Driver } from '../helpers/autodriver.ts'
import { tapsFor } from '../unit/loop-driver.ts'
import { look, untilCab, type Seen } from './loop.pilot.ts'

// 开正式页面的司机。Node 里用同一套内核和按键规则跟跑一份影子，只用来决定什么时候按什么键；
// 页面收到的只有真的键盘和鼠标，时钟由测试一帧一帧推。页面上的读数要一路和影子对得上，对不上就是页面漏了输入或步数。

/** 每帧走 5 步。页面一帧最多补 250 毫秒，不会丢时间 */
const FRAME_MS = 100
/** 快停时一帧一步，停得准 */
const FINE_FRAME_MS = 20
const FINE_WITHIN_M = 12
const STEP_MS = 20
/** 每隔这么多帧核对一次读数 */
const CHECK_EVERY = 10

export type Ride = ReturnType<typeof createRide>

/** 页面刚点过「开始驾驶」、时钟已停住时调用 */
export function createRide(page: Page) {
  const mapper = createMapper({ onShellAction: () => undefined })
  let sim = createSim(line, vehicle, options)
  let events: SimEvent[] = []
  let nowMs = 0
  /** 开始和重开后的第一帧只定时刻，不走步 */
  let isTimed = false
  let frames = 0

  const press = (action: DriveAction) => mapper.press(action, 'test', nowMs)
  const release = (action: DriveAction) => mapper.release(action, 'test', nowMs)

  async function frame(ms = FRAME_MS): Promise<void> {
    if (!isTimed) await untilCab(page) // 画布出来才开始走帧。早推一下，页面就比影子晚一帧
    await page.clock.fastForward(ms)
    nowMs += ms
    if (isTimed) for (let at = nowMs - ms + STEP_MS; at <= nowMs; at += STEP_MS) events.push(...sim.step(mapper.next(at)))
    isTimed = true
    if (++frames % CHECK_EVERY === 0) await check()
  }

  async function check(): Promise<Seen> {
    const seen = await look(page)
    const { train, doors, atc, stop } = sim.snapshot()
    assert.deepEqual(
      { kmh: seen.kmh, handle: seen.handle, isLocked: seen.lamps.includes('门关好'), isOver: seen.lamps.includes('超速'), isAligned: seen.lamps.includes('停准') },
      { kmh: Math.round(train.v * 3.6), handle: mapper.handle / 10, isLocked: doors.locked, isOver: atc.overspeed, isAligned: stop.alignment === 'ok' },
      '页面读数和影子对不上')
    return seen
  }

  function codeOf(action: DriveAction): string {
    const [code] = DEFAULT_BINDINGS[action]
    return code ?? assert.fail(`${action} 没有默认键`)
  }

  async function key(action: DriveAction, times = 1): Promise<void> {
    for (let i = 0; i < times; i++) {
      await page.keyboard.press(codeOf(action))
      press(action)
      release(action)
    }
  }

  const ride = {
    now: (): Snapshot => sim.snapshot(),
    events: (): readonly SimEvent[] => events,
    frame, check, key,
    async wait(seconds: number) { for (let at = 0; at < seconds * 1000; at += FRAME_MS) await frame() },
    async hold(action: DriveAction, seconds: number) {
      await page.keyboard.down(codeOf(action))
      press(action)
      await ride.wait(seconds)
      await page.keyboard.up(codeOf(action))
      release(action)
    },
    /** 点仪表板上的按钮 */
    async click(action: DriveAction) {
      await page.locator(`.key-${action}`).click()
      press(action)
      release(action)
    },
    /** 一格一格按到 percent */
    async setHandle(percent: number) {
      const steps = Math.round((percent * 10 - mapper.handle) / 50)
      await key(steps > 0 ? 'traction' : 'brake', Math.abs(steps))
    },
    async drive(driver: Driver, done: (now: Snapshot) => boolean, frameMs?: number) {
      for (let i = 0; !done(sim.snapshot()); i++) {
        assert.ok(i < 9000, `没有达到条件：${JSON.stringify(sim.snapshot())}`)
        for (const action of tapsFor(driver, sim.snapshot(), mapper.handle)) await key(action)
        await frame(frameMs ?? (sim.snapshot().phase === 'running' && sim.snapshot().stop.distanceM < FINE_WITHIN_M ? FINE_FRAME_MS : FRAME_MS))
      }
      await check()
    },
    /** 页面上点了重开区间之后调用，影子跟着回到发车前 */
    restarted() {
      const start: SimState = restartFromDeparture(sim.save()) ?? assert.fail('影子还没发过车')
      sim = createSim(line, vehicle, options, start)
      events = events.filter(({ tick }) => tick < start.tick)
      mapper.reset()
      mapper.resume()
      isTimed = false
    },
  }
  return ride
}

/**
 * 正式页面的表画在三维台面上，只能从画面上量：两根针各自的颜色落在表心的哪个方向，度，正上方为 0，顺时针为正。
 * 只用于往正前方看。盘面后仰 27°，表心在眼下 0.255 m、前 0.74 m，视角 58°；像素沿视线投回盘面再量角，
 * 直接在画面上量，斜看的变形就有 1 度。尺寸见 src/world/gauges.ts
 */
export async function readNeedles(page: Page): Promise<{ readonly speed: number; readonly limit: number }> {
  const shot = (await page.locator('.hud canvas').screenshot()).toString('base64')
  return page.evaluate(`(async () => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob('${shot}'), (letter) => letter.charCodeAt(0))], { type: 'image/png' }))
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height)
    const focal = height / 2 / Math.tan(29 * Math.PI / 180), perM = focal / 0.74, centreX = width / 2, centreY = height / 2 + 0.255 * perM
    const cos = Math.cos(27 * Math.PI / 180), sin = Math.sin(27 * Math.PI / 180)
    /** 像素对应盘面上哪一点，表心为原点，m */
    const onFace = (x, y) => {
      const across = (x + 0.5 - width / 2) / focal, up = (height / 2 - y - 0.5) / focal, faceY = (up * 0.74 + 0.255) / (cos - up * sin)
      return [across * (0.74 + faceY * sin), faceY]
    }
    const find = (fromM, toM, matches) => {
      const reach = toM * perM * 1.1
      let sumX = 0, sumY = 0, count = 0
      for (let y = Math.floor(centreY - reach); y < centreY + reach; y++) for (let x = Math.floor(centreX - reach); x < centreX + reach; x++) {
        const [dx, dy] = onFace(x, y), radius = Math.hypot(dx, dy), i = (y * width + x) * 4
        // 刻度只到正负 120 度，下面那一块是数字，也是黄的和红的
        if (radius < fromM || radius > toM || Math.abs(Math.atan2(dx, dy)) > 128 * Math.PI / 180) continue
        // 针边上的像素只染到一点颜色，按染到多少算，量得比一个像素细
        const weight = matches(data[i], data[i + 1], data[i + 2])
        sumX += dx * weight; sumY += dy * weight; count += weight
      }
      return count < 12 ? { x: NaN, y: NaN } : { x: sumX / count, y: sumY / count }
    }
    const angleOf = ({ x, y }) => Math.atan2(x, y) * 180 / Math.PI
    const share = (value) => (value < 0.12 ? 0 : Math.min(1, value))
    const yellow = (r, g, b) => share((Math.min(r, g) - b) / 140), red = (r, g, b) => share((r - Math.max(g, b)) / 140)
    // 黄针比盘面高几毫米，斜着看针根不在盘心上，所以由内外两段连成的线定方向。内段要避开轴帽
    // 两段要离得远：「自动」画质在机器忙时把画面画小，细针边上成了台阶，离得近就会把台阶量成 1 度。从轴帽外量到针尖
    const root = find(0.018, 0.036, yellow), tip = find(0.05, 0.0745, yellow)
    return { speed: angleOf({ x: tip.x - root.x, y: tip.y - root.y }), limit: angleOf(find(0.078, 0.102, (r, g, b) => (g < 0.6 * r ? red(r, g, b) : 0))) }
  })()`)
}

/** 细看基频用的长度：一格 1.5 Hz，15 km/h 的 20 Hz 和二次谐波才分得开 */
const FINE_SIZE = 32768
/** 连着量几段，每段 0.17 秒 */
const BLOCKS = 12
/** 赶在页面脚本之前装上：在接到扬声器的那一处旁听；振荡器都记下来，好故意把音调改歪 */
export const LISTENER = `(() => {
  const { connect } = AudioNode.prototype, tones = []
  window.realTimeout = setTimeout.bind(window) // 之后页面的钟会换成假的，声音照真的走
  window.OscillatorNode = class extends OscillatorNode { constructor(...args) { super(...args); tones.push(this) } }
  // 产品自己从不用 detune，改它不碰产品排好的频率。电机是自定义波形；三角波有两个，逆变器和路上的提示音，按这时该有的频率认
  window.detuneByTest = (type, cents, hz) => {
    const all = tones.filter((tone) => tone.type === type), found = hz === null ? all : all.filter((tone) => Math.abs(tone.frequency.value / hz - 1) < 0.02)
    for (const tone of found) tone.detune.value = cents
    return { found: found.length, restLevels: all.filter((tone) => !found.includes(tone)).map((tone) => tone.levelByTest?.gain.value ?? null) }
  }
  AudioNode.prototype.connect = function (...args) {
    if (this instanceof OscillatorNode && args[0] instanceof GainNode) this.levelByTest = args[0] // 紧跟着的那一级就是它的音量
    if (args[0] instanceof AudioDestinationNode) {
      // 不和上一次量的混在一起：默认会留八成旧的，听到的是上一个车速的音
      const tap = new AnalyserNode(this.context, { fftSize: 8192, smoothingTimeConstant: 0 }), fine = new AnalyserNode(this.context, { fftSize: ${FINE_SIZE}, smoothingTimeConstant: 0 })
      connect.call(this, tap)
      connect.call(this, fine)
      // 滚动声是噪声，只量一小段时谁最响要碰运气：连量几段，按能量平均
      window.heardByTest = async () => {
        const wave = new Float32Array(tap.fftSize), bins = new Float32Array(tap.frequencyBinCount), low = new Float32Array(fine.frequencyBinCount), power = new Float64Array(bins.length), lowPower = new Float64Array(600), { sampleRate } = this.context
        let square = 0
        for (let i = 0; i < ${BLOCKS}; i++) {
          if (i > 0) await new Promise((resolve) => window.realTimeout(resolve, 1000 * tap.fftSize / sampleRate))
          tap.getFloatTimeDomainData(wave)
          tap.getFloatFrequencyData(bins)
          fine.getFloatFrequencyData(low)
          square += wave.reduce((sum, x) => sum + x * x, 0) / wave.length / ${BLOCKS}
          power.forEach((_, k) => { power[k] += 10 ** (bins[k] / 10) / ${BLOCKS} })
          lowPower.forEach((_, k) => { lowPower[k] += 10 ** (low[k] / 10) / ${BLOCKS} })
        }
        return { rms: Math.sqrt(square), toneHz: power.indexOf(Math.max(...power)) * sampleRate / tap.fftSize, binHz: sampleRate / tap.fftSize, lowDb: [...lowPower].map((x) => 10 * Math.log10(x)), lowBinHz: sampleRate / fine.fftSize }
      }
    }
    return connect.apply(this, args)
  }
})()`
export interface Heard {
  readonly rms: number
  /** 最响的频率，和一格多宽 */
  readonly toneHz: number; readonly binHz: number
  /** 低频那一段逐格多响，格子更细 */
  readonly lowDb: readonly number[]; readonly lowBinHz: number
}
/** 时钟停着，声音设备照常走，等它跟上这一帧的参数、细看的那一段（0.7 秒）也全是新的再量 */
export async function hear(page: Page): Promise<Heard> {
  await new Promise((resolve) => setTimeout(resolve, 1200))
  return page.evaluate('window.heardByTest()')
}
/** 把一种音故意改歪几音分，0 是还原。逆变器要给这时该有的频率；另一个三角波是路上的提示音，这时不该响 */
export async function detune(page: Page, tone: { readonly kind: 'motor' } | { readonly kind: 'inverter'; readonly hz: number }, cents: number): Promise<void> {
  const [type, hz, rest] = tone.kind === 'motor' ? ['custom', null, []] as const : ['triangle', tone.hz, [0]] as const
  const { found, restLevels } = await page.evaluate<{ found: number; restLevels: (number | null)[] }>(`window.detuneByTest('${type}', ${cents}, ${hz})`)
  assert.equal(found, 1, '应当正好有一个')
  assert.deepEqual(restLevels, rest, '提示音应当有一个，而且没在响')
}

/** 要比两侧底噪高出这么多才算有这个音。实测基频在时高 11 dB 以上，改歪了低 14 dB 以上；逆变器在时高 21 dB 以上，改歪了最多高 0.4 dB */
const PEAK_OVER_DB = { motor: 3, inverter: 10 } as const
/** 逆变器的音两侧各看这么远 */
const INVERTER_SIDE_HZ = 30
/** 听到的对不对得上产品算式给的音。faults 空着就是对 */
export function judgeTone({ toneHz, binHz, lowDb, lowBinHz }: Heard, { motorHz, inverterHz }: { readonly motorHz: number; readonly inverterHz: number }): { readonly loudest: string; readonly motorOverDb: number; readonly inverterOverDb: number; readonly faults: readonly string[] } {
  const loudest = ([['电机基频', motorHz], ['电机二次谐波', motorHz * 2], ['逆变器', inverterHz]] as const).find(([, hz]) => Math.abs(toneHz - hz) <= binHz)?.[0] ?? null
  const most = (fromHz: number, toHz: number): number => Math.max(...lowDb.filter((_, i) => i * lowBinHz >= fromHz && i * lowBinHz <= toHz))
  const over = (hz: number, sideHz: number): number => most(hz - binHz / 2, hz + binHz / 2) - Math.max(most(hz - sideHz, hz - binHz), most(hz + binHz, hz + sideHz))
  // 基频两侧各看到半个基频远，再远就是二次谐波了
  const motorOverDb = over(motorHz, motorHz / 2), inverterOverDb = over(inverterHz, INVERTER_SIDE_HZ)
  return {
    loudest: loudest ?? '都不是', motorOverDb, inverterOverDb,
    faults: [
      ...(loudest === null ? [`最响的 ${toneHz.toFixed(1)} Hz 不是电机基频 ${motorHz.toFixed(1)}、二次谐波或逆变器 ${inverterHz.toFixed(1)} Hz`] : []),
      ...(motorOverDb < PEAK_OVER_DB.motor ? [`电机基频 ${motorHz.toFixed(1)} Hz 比两侧只高 ${motorOverDb.toFixed(1)} dB，没有这个音`] : []),
      // 逆变器走调时最响的可能换成电机，只看最响的会放过
      ...(inverterOverDb < PEAK_OVER_DB.inverter ? [`逆变器 ${inverterHz.toFixed(1)} Hz 比两侧只高 ${inverterOverDb.toFixed(1)} dB，没有这个音`] : []),
    ],
  }
}
