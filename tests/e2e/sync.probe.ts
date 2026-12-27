import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import { momentOf } from '../../src/audio/moment.ts'
import { soundOf, STEEL_TRAIN, type SoundTargets, type TrainSound } from '../../src/audio/params.ts'
import { createGame } from '../../src/app/game.ts'
import { createMetroRun, METRO_BINDINGS } from '../../src/app/metro-run.ts'
import { createRideSound } from '../../src/app/metro-sound.ts'
import { clockOf, watchTraffic, type TrafficWatch } from '../../src/app/metro-traffic-run.ts'
import { createStore } from '../../src/app/store.ts'
import { actionFor, DEFAULT_BINDINGS, type Action, type Bindings } from '../../src/input/actions.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { planTrip } from '../../src/line/metro-drive.ts'
import { fleetOf, rulesOf } from '../../src/line/metro-fleet.ts'
import { besideRoute } from '../../src/line/metro-traffic.ts'
import type { Ride } from '../../src/line/metro-rides.ts'
import { trainSoundOf } from '../../src/line/metro-sound.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import raw from '../../data/shanghai/network.json'
import { line, vehicle } from '../helpers/autodriver.ts'

// 同步怎么量：正式页面照真实时间跑，旁边记下每个动画帧的时刻、按键、送进声音的参数、交给显卡的矩阵和画布上的像素；
// 再在 Node 里用同一串时刻和按键重放同一套内核，得知每件事发生在第几帧。应用里没有给测试留口子。
// 数的是真的动画帧：一帧里调用多少次都只算一帧。

/** 窗口里的一小块，单位是页面像素，左上角为原点。两种页面的画布位置不同，读的时候再换算到画布上 */
export interface Patch { readonly name: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
export interface FrameLog {
  readonly now: number
  /** 这一帧新给的声音目标值：[参数编号, 值] */
  readonly params: readonly (readonly [number, number])[]
  /** 这一帧交给显卡、近来没出现过的矩阵有几个。镜头、指针、手柄一动就有 */
  readonly fresh: number
  /** 各小块的平均亮度，0 至 255 */
  readonly light: readonly number[]
  readonly kmh: number
}
export type LogItem = { readonly frame: FrameLog } | { readonly key: 'down' | 'up'; readonly code: string; readonly timeMs: number }

/** 赶在页面脚本之前装上。lateFrames 是破坏用的：声音参数晚这么多帧才真的给出去 */
export const probe = (canvas: string, patches: readonly Patch[], lateFrames = 0): string => `(() => {
  const patches = ${JSON.stringify(patches)}, late = ${lateFrames}, log = window.syncLog = [], ids = new WeakMap(), queue = []
  let nextId = 0, params = [], draws = 0, fresh = 0, frameNo = 0
  const seen = new Map(), real = window.requestAnimationFrame.bind(window), set = AudioParam.prototype.setTargetAtTime
  const give = (param, args) => { if (!ids.has(param)) ids.set(param, nextId++); params.push([ids.get(param), args[0]]); set.apply(param, args) }
  AudioParam.prototype.setTargetAtTime = function (...args) { if (late) queue.push([frameNo + late, this, args]); else give(this, args); return this }
  const gl = WebGL2RenderingContext.prototype
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const own = gl[name]; gl[name] = function (...args) { draws++; return own.apply(this, args) } }
  const upload = gl.uniformMatrix4fv
  gl.uniformMatrix4fv = function (place, turned, data, ...rest) {
    const key = data.length === 16 ? Array.prototype.join.call(data) : ''
    if (key) { if (!seen.has(key)) fresh++; seen.set(key, frameNo) }
    return upload.call(this, place, turned, data, ...rest)
  }
  const light = (node) => {
    const own = node.getContext('webgl2'), { drawingBufferWidth: width, drawingBufferHeight: height } = own, before = own.getParameter(own.READ_FRAMEBUFFER_BINDING), box = node.getBoundingClientRect(), sx = width / box.width, sy = height / box.height
    own.bindFramebuffer(own.READ_FRAMEBUFFER, null)
    const out = patches.map(({ x, y, w, h }) => {
      const wide = Math.max(1, Math.round(w * sx)), high = Math.max(1, Math.round(h * sy)), data = new Uint8Array(wide * high * 4)
      own.readPixels(Math.round((x - box.left) * sx), Math.round((box.bottom - y - h) * sy), wide, high, own.RGBA, own.UNSIGNED_BYTE, data)
      let sum = 0
      for (let i = 0; i < data.length; i += 4) sum += data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722
      return sum / wide / high
    })
    own.bindFramebuffer(own.READ_FRAMEBUFFER, before)
    return out
  }
  window.requestAnimationFrame = (run) => real((now) => {
    frameNo++
    params = []
    draws = fresh = 0
    while (queue.length && queue[0][0] <= frameNo) { const [, param, args] = queue.shift(); give(param, [args[0], param.now ?? 0, args[2]]) }
    run(now)
    const node = document.querySelector(${JSON.stringify(canvas)})
    if (!node || !draws) return
    log.push({ frame: { now, params, fresh, light: light(node), kmh: Number.parseFloat(document.querySelector('.gauge-kmh')?.textContent ?? '') } })
    for (const [key, at] of seen) if (at < frameNo - 30) seen.delete(key)
  })
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, ({ code, repeat, timeStamp }) => { if (!repeat) log.push({ key: type.slice(3), code, timeMs: timeStamp }) }, { capture: true })
})()`

/**
 * 每一趟别的车怎么排，由一颗随机种子定。赶在页面脚本之前换成指定的一颗，同一处、同一刻来的车就总一样。
 * 车还是那些车，画面和时刻都照正式的算，没有关掉任何东西
 */
export const plantSeed = (seed: number): string => `(() => {
  const real = crypto.getRandomValues.bind(crypto)
  crypto.getRandomValues = (into) => { if (into instanceof Uint32Array && into.length === 1) { into[0] = ${seed}; return into } return real(into) }
})()`

// ---- 重放 ----

export interface Moment {
  readonly tick: number; readonly x: number; readonly v: number
  readonly tractionRatio: number; readonly brakeRatio: number
  readonly isLocked: boolean
  /** 最近一趟别的车离自己多远。三站任务没有别的车 */
  readonly otherM: number
  readonly targets: SoundTargets
}
export interface Mirror { press(action: Action, code: string, timeMs: number): void; release(action: Action, code: string, timeMs: number): void; frame(nowMs: number): Moment; readonly bindings: Bindings }

export function mirrorTrip(): Mirror {
  const kept = new Map<string, string>(), storage = { get length() { return kept.size }, key: (i: number) => [...kept.keys()][i] ?? null, getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) }, removeItem: (key: string) => { kept.delete(key) } }
  const game = createGame({ line, vehicle, store: createStore(() => storage), build: 'sync' })
  return {
    bindings: DEFAULT_BINDINGS,
    press(action, code, timeMs) { game.press(action, code, timeMs) }, release: game.release,
    frame(nowMs) {
      game.frame(nowMs)
      const { current } = game.view.frame, { train } = current
      return { tick: current.tick, x: train.x, v: train.v, tractionRatio: train.tractionRatio, brakeRatio: train.brakeRatio, isLocked: current.doors.locked, otherM: Infinity, targets: soundOf(momentOf(current, line), STEEL_TRAIN) }
    },
  }
}

const network = raw as unknown as ShanghaiNetwork, routes = createShanghaiRoutes(network) // 内容由 shanghai-network.test.ts 核对
function trafficFor({ route: id, from, to }: Ride, seed: number): { readonly startM: number; nearestM(timeS: number, frontM: number, leaves: Parameters<TrafficWatch['at']>[2]): number } {
  const route = routes.route(id), ways = { ahead: route, opposite: routes.route(route.info.opposite), beside: besideRoute(routes, route) ?? route }, plan = planTrip(route, from, to), watch = watchTraffic({ routes, route, stations: plan.stations, clock: clockOf('day', null), seed })
  const inside = (m: number, lengthM: number): number => Math.max(0, Math.min(lengthM, m))
  return {
    startM: plan.stopsM[0] ?? 0,
    nearestM(timeS, frontM, leaves) {
      const here = route.poseAt(inside(frontM, route.lengthM))
      return Math.min(Infinity, ...watch.at(timeS, frontM, leaves).map((other) => { const own = ways[other.way], at = own.poseAt(inside(other.frontM, own.lengthM)); return Math.hypot(at.x - here.x, at.z - here.z) }))
    },
  }
}
/** 1200 m 以外的车不画，见 src/world/exterior-others.ts；多留 50 m */
export const CLEAR_M = 1250
/** 从上车起，附近最久没有别的车的那颗种子。找不到够久的就报错，不拿将就的来量 */
export function quietSeed(ride: Ride, leastS: number): number {
  let best = { seed: 0, quietS: 0 }
  for (let seed = 1; seed <= 1000; seed++) {
    const { startM, nearestM } = trafficFor(ride, seed)
    let quietS = 0
    while (quietS < 90 && nearestM(quietS, startM, []) > CLEAR_M) quietS++
    if (quietS > best.quietS) best = { seed, quietS }
  }
  assert.ok(best.quietS >= leastS, `最久只有 ${best.quietS} 秒附近没有别的车`)
  return best.seed
}

export function mirrorRide(own: Ride, seed?: number): Mirror & { readonly run: ReturnType<typeof createMetroRun> } {
  const { route: id, from, to } = own, traffic = seed === undefined ? null : trafficFor(own, seed)
  const route = routes.route(id), plan = planTrip(route, from, to), fleet = fleetOf(id), rules = rulesOf(fleet), sound = createRideSound({ route, fleet, rules }), train: TrainSound = trainSoundOf(fleet), nothing = (): void => undefined
  const run = createMetroRun({ plan, rules, sides: sidesOf(id, plan.stations), assist: true, onEvent: nothing, onPause: nothing, onView: nothing, onAssist: nothing })
  return {
    run, bindings: METRO_BINDINGS,
    press(action, code, timeMs) { run.press(action, code, timeMs) }, release: run.release,
    frame(nowMs) {
      run.frame(nowMs)
      const { now } = run, heard = sound.momentOf(now, run.save().drive, 0), { x, timeS } = run.motion()
      return { tick: now.tick, x: now.x, v: now.v, tractionRatio: heard.tractionRatio, brakeRatio: heard.brakeRatio, isLocked: now.door.locked, otherM: traffic?.nearestM(timeS, x, run.leaves) ?? Infinity, targets: soundOf(heard, train) }
    },
  }
}

// ---- 对帧 ----

/** 声音引擎每次更新时给参数的先后，与 src/audio/sound.ts 的 update 相同。认错了，下面逐帧核对数值就过不去 */
const ORDER = ['motorLevel', 'motorHz', 'motorCutHz', 'inverterLevel', 'inverterHz', 'rollLevel', 'rollHz', 'rollHighHz', 'beatHz', 'bridgeLevel', 'squealLevel', 'squealHz', 'frictionLevel', 'slideLevel', 'air', 'airHz', 'alarmLevel', 'alarmHz', 'tunnelWet', 'stationWet', 'trainLevel', 'cabinHz'] as const
type ParamName = (typeof ORDER)[number]
/** 只核对不受洞口位置影响的几样：全网的洞口以画面为准，重放里没有画面 */
type Checked = 'motorLevel' | 'motorHz' | 'beatHz' | 'frictionLevel'
export interface Aligned {
  readonly now: number
  /** 这一帧里内核走到的状态 */
  readonly kernel: Moment
  /** 到这一帧为止，声音实际拿到的目标值 */
  readonly given: Readonly<Record<Checked, number>>
  readonly fresh: number; readonly light: readonly number[]; readonly kmh: number
}
export interface Press { readonly code: string; readonly timeMs: number; /** 按下以后的第一帧 */ readonly frame: number }

export function align(items: readonly LogItem[], mirror: Mirror): { readonly frames: readonly Aligned[]; readonly presses: readonly Press[] } {
  const frames: Aligned[] = [], presses: Press[] = [], names = new Map<number, ParamName>(), given = { motorLevel: NaN, motorHz: NaN, beatHz: NaN, frictionLevel: NaN }
  let known = -1
  for (const item of items) {
    if ('key' in item) {
      const { key, code, timeMs } = item, action = actionFor(mirror.bindings, code)
      if (key === 'down') presses.push({ code, timeMs, frame: frames.length })
      if (action) mirror[key === 'down' ? 'press' : 'release'](action, code, timeMs)
      continue
    }
    const { now, params, fresh, light, kmh } = item.frame, first = params.filter(([id]) => id > known).map(([id]) => id)
    // 换了一套声源：整套参数第一次给值，按先后认名字
    if (new Set(first).size >= ORDER.length) { names.clear(); [...new Set(first)].slice(-ORDER.length).forEach((id, i) => { const name = ORDER[i]; if (name) names.set(id, name) }) }
    known = Math.max(known, ...first)
    for (const [id, value] of params) { const name = names.get(id); if (name && name in given) given[name as Checked] = value }
    frames.push({ now, kernel: mirror.frame(now), given: { ...given }, fresh, light, kmh })
  }
  return { frames, presses }
}

/** 声音拿到的值和重放的差几帧。每帧都比，全段要用同一个差；3 帧以内找不到就是没对上 */
export function soundLag(frames: readonly Aligned[], name: Checked): number {
  for (let lag = 0; lag <= 8; lag++) {
    const pairs = frames.slice(lag).map(({ given }, i) => [given[name], frames[i]?.kernel.targets[name] ?? NaN] as const)
    if (pairs.length > 0 && pairs.every(([a, b]) => Object.is(a, b) || Math.abs(a - b) <= Math.abs(b) * 1e-9)) return lag
  }
  return Infinity
}
export const indexWhere = (frames: readonly Aligned[], from: number, test: (frame: Aligned, before: Aligned) => boolean, what: string): number => {
  for (let i = Math.max(1, from); i < frames.length; i++) { const now = frames[i], before = frames[i - 1]; if (now && before && test(now, before)) return i }
  return assert.fail(`没有等到：${what}`)
}
export const takeLog = (page: Page): Promise<LogItem[]> => page.evaluate('window.syncLog')
