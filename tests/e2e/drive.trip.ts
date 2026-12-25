import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { createSim, restartFromDeparture, type SimEvent, type SimState, type Snapshot } from '../../src/core/index.ts'
import { DEFAULT_BINDINGS, type DriveAction } from '../../src/input/actions.ts'
import { createMapper } from '../../src/input/mapper.ts'
import { line, options, vehicle, type Driver } from '../helpers/autodriver.ts'
import { tapsFor } from '../unit/loop-driver.ts'
import { look, type Seen } from './loop.pilot.ts'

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

/** 赶在页面脚本之前装上：在接到扬声器的那一处旁听 */
export const LISTENER = `(() => {
  const { connect } = AudioNode.prototype
  AudioNode.prototype.connect = function (...args) {
    if (args[0] instanceof AudioDestinationNode) {
      const tap = new AnalyserNode(this.context, { fftSize: 8192 })
      connect.call(this, tap)
      window.heardByTest = () => {
        const wave = new Float32Array(tap.fftSize), bins = new Float32Array(tap.frequencyBinCount)
        tap.getFloatTimeDomainData(wave)
        tap.getFloatFrequencyData(bins)
        return { rms: Math.sqrt(wave.reduce((sum, x) => sum + x * x, 0) / wave.length), toneHz: bins.indexOf(Math.max(...bins)) * this.context.sampleRate / tap.fftSize, binHz: this.context.sampleRate / tap.fftSize }
      }
    }
    return connect.apply(this, args)
  }
})()`
/** 时钟停着，声音设备照常走，等它跟上这一帧的参数再量 */
export async function hear(page: Page): Promise<{ readonly rms: number; /** 最响的频率 */ readonly toneHz: number; /** 频率一格多宽 */ readonly binHz: number }> {
  await new Promise((resolve) => setTimeout(resolve, 600))
  return page.evaluate('window.heardByTest()')
}
