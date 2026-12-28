import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createMetroRun, type MetroRun } from '../../src/app/metro-run.ts'
import { createMetroSim, type MetroCommand, type MetroEvent, type MetroSide } from '../../src/core/metro.ts'
import { sidesOf } from '../../src/line/metro-doors.ts'
import { METRO_RULES, planTrip } from '../../src/line/metro-drive.ts'
import { serviceOf } from '../../src/line/metro-fleet.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import { deskOf, guideOf } from '../../src/ui/metro-guide.ts'

// 按侧开门：一键开正确一侧；自己选时错侧不开、说清楚；未知的站两键都行；原有联锁不变。
const network = JSON.parse(readFileSync(new URL('../../data/shanghai/network.json', import.meta.url), 'utf8')) as ShanghaiNetwork
const routes = createShanghaiRoutes(network), IDLE: MetroCommand = { handle: 0, emergency: false, creep: false, door: 'none', assist: false }
const STOPS = [0, 1000, 2000], quiet = { onPause: () => undefined, onView: () => undefined, onAssist: () => undefined }
/** 正好停在第二站，门关着 */
function parked(side: MetroSide | null, atM = 1000) {
  const sides = ['left', side, 'left'] as const, base = createMetroSim(STOPS, METRO_RULES, undefined, sides).save()
  return createMetroSim(STOPS, METRO_RULES, { ...base, x: atM, stop: 1, door: 'closed', opened: null }, sides)
}
const reasons = (events: readonly MetroEvent[]) => events.map((event) => (event.type === 'doorRefused' ? [event.reason, event.reason === 'wrongSide' ? event.side : null] : [event.type]))

test('一键开门开正确一侧；左右键只认站台那一侧，错侧不动并给出正确侧；两侧站哪个键都开两侧；未知站两键都行', () => {
  for (const [side, door, opened] of [['left', 'open', 'left'], ['right', 'open', 'right'], ['both', 'open', 'both'], [null, 'open', null], ['left', 'openLeft', 'left'], ['right', 'openRight', 'right'], ['both', 'openLeft', 'both'], ['both', 'openRight', 'both'], [null, 'openLeft', 'left'], [null, 'openRight', 'right']] as const) {
    const sim = parked(side)
    assert.deepEqual(sim.step({ ...IDLE, door }), [])
    assert.deepEqual([sim.snapshot().door.state, sim.snapshot().door.side], ['opening', opened], `${side} ${door}`)
  }
  for (const [side, door] of [['left', 'openRight'], ['right', 'openLeft']] as const) {
    const sim = parked(side)
    assert.deepEqual(reasons(sim.step({ ...IDLE, door })), [['wrongSide', side]])
    assert.deepEqual([sim.snapshot().door.state, sim.snapshot().door.locked], ['closed', true])
    sim.step({ ...IDLE, door: side === 'left' ? 'openLeft' : 'openRight' })
    assert.equal(sim.snapshot().door.side, side, '错了一次还能接着开对')
  }
})

test('原有联锁在前：走动、没停准、没有站台时，按哪侧都是原来的原因', () => {
  for (const [atM, reason] of [[995, 'short'], [1005, 'over'], [500, 'away']] as const) for (const door of ['open', 'openLeft', 'openRight'] as const) assert.deepEqual(reasons(parked('right', atM).step({ ...IDLE, door })), [[reason, null]])
  const base = parked('right').save(), sides = ['left', 'right', 'left'] as const, moving = createMetroSim(STOPS, METRO_RULES, { ...base, x: 999, v: 2 }, sides)
  assert.deepEqual(reasons(moving.step({ ...IDLE, door: 'openRight' })), [['moving', null]])
  assert.throws(() => createMetroSim(STOPS, METRO_RULES, undefined, ['left']), RangeError)
})

test('起步时开着的是起点那一侧；关门途中侧不变，关好才清；存下再接着走逐位相同', () => {
  const sides = ['right', 'both', null] as const, sim = createMetroSim(STOPS, METRO_RULES, undefined, sides)
  assert.deepEqual([sim.snapshot().door.state, sim.snapshot().door.side], ['open', 'right'])
  sim.step({ ...IDLE, door: 'close' })
  for (let i = 0; i < 100; i++) sim.step(IDLE)
  assert.deepEqual([sim.snapshot().door.state, sim.snapshot().door.side], ['closing', 'right'])
  const copy = createMetroSim(STOPS, METRO_RULES, JSON.parse(JSON.stringify(sim.save())), sides), other = createMetroSim(STOPS, METRO_RULES, { ...sim.save(), opened: 'left' }, sides)
  assert.notEqual(sim.hash(), other.hash())
  for (let i = 0; i < 100; i++) { sim.step(IDLE); copy.step(IDLE) }
  assert.equal(sim.hash(), copy.hash())
  assert.deepEqual([sim.snapshot().door.state, sim.snapshot().door.side], ['closed', null])
})

/** 在一条真实交路上把车放到每一站，按键开门，记下开的是哪一侧 */
function openedAlong(id: string, chooses: boolean, key: 'openLeft' | 'openRight', from?: string, service: 'all' | 'express' | 'direct' = 'all'): { readonly opened: (MetroSide | null)[]; readonly wanted: (MetroSide | null)[]; readonly refused: number } {
  const plan = planTrip(routes.route(id), from, undefined, serviceOf(id, service)?.stops), wanted = sidesOf(id, plan.stations, service)
  let refused = 0
  const opened = plan.stations.map((_, stop) => {
    if (stop === 0) return wanted[0] ?? null
    const base = createMetroSim(plan.stopsM, METRO_RULES, undefined, wanted).save(), sim = createMetroSim(plan.stopsM, METRO_RULES, { ...base, x: plan.stopsM[stop] ?? 0, stop, door: 'closed', opened: null }, wanted)
    refused += sim.step({ ...IDLE, door: chooses ? key : 'open' }).length
    return sim.snapshot().door.side
  })
  return { opened, wanted, refused }
}
test('全网 44 条交路每一站：一键都开对；自己选时只有错侧被拒；环线绕一圈、跳停、反方向都照这一趟的方向', () => {
  const own = new Set(network.lines.map(({ id }) => id))
  for (const { id } of network.routes.filter(({ line }) => own.has(line))) {
    const easy = openedAlong(id, false, 'openLeft')
    assert.deepEqual([easy.opened, easy.refused], [easy.wanted, 0], id)
    for (const [key, side] of [['openLeft', 'left'], ['openRight', 'right']] as const) {
      const { wanted, refused } = openedAlong(id, true, key)
      assert.equal(refused, wanted.slice(1).filter((want) => want !== null && want !== 'both' && want !== side).length, `${id} ${key}`)
    }
  }
  const lap = openedAlong('4-inner', false, 'openLeft', '4/baoshan-road'), back = openedAlong('4-outer', false, 'openLeft', '4/baoshan-road')
  assert.deepEqual([lap.opened[0], lap.opened.at(-1), back.opened[0], back.opened.at(-1)], ['right', 'right', 'left', 'left'])
  assert.deepEqual(openedAlong('16-longyang-road-to-dishui-lake', false, 'openLeft', undefined, 'express').opened, ['left', 'left', 'right', 'right', 'right', 'left'])
})

function runAt(chooses: boolean): { readonly run: MetroRun; readonly events: MetroEvent[]; readonly frames: (count: number) => void; readonly hold: (action: 'creep', count: number) => void; readonly tap: (action: 'openLeft' | 'openRight' | 'close') => void } {
  const events: MetroEvent[] = [], plan = { stations: ['a', 'b', 'c'], stopsM: [0, 60, 2000], passes: [] }
  const run = createMetroRun({ plan, sides: ['left', 'right', null], choosesSide: chooses, assist: true, onEvent: (event) => events.push(event), ...quiet })
  let nowMs = 0
  const frames = (count: number) => { for (let i = 0; i < count; i++) run.frame(nowMs += 20) }
  frames(1)
  const hold = (action: 'creep' | 'openLeft' | 'openRight' | 'close', count: number) => { run.press(action, 'key', nowMs); frames(count); run.release(action, 'key', nowMs); frames(2) }
  return { run, events, frames, hold, tap: (action) => hold(action, 1) }
}
test('正在开的这一趟：默认 Q、E 都开对；自己选才分左右；画面拿得到正在动的那一侧；重开以后侧也对', () => {
  for (const chooses of [false, true]) {
    const { run, events, frames, hold, tap } = runAt(chooses)
    assert.deepEqual([run.motion().doorProgress, run.motion().doorSide], [1, 'left'])
    tap('close')
    frames(200)
    assert.equal(run.motion().doorProgress, 0)
    // 站台只隔 60 m，一直按着慢速对位就能到
    hold('creep', 3000)
    assert.deepEqual([run.now.v, run.now.stop.alignment], [0, 'ok'])
    tap('openLeft')
    if (chooses) {
      assert.deepEqual(reasons(events.slice(-1)), [['wrongSide', 'right']])
      assert.equal(run.now.door.state, 'closed')
      tap('openRight')
    }
    frames(20)
    assert.ok(run.motion().doorProgress > 0 && run.motion().doorProgress < 1)
    assert.equal(run.motion().doorSide, 'right')
    run.restartSection()
    assert.deepEqual([run.now.stop.index, run.motion().doorProgress], [1, 0])
    run.restartTrip()
    assert.deepEqual([run.motion().doorProgress, run.motion().doorSide], [1, 'left'])
  }
})

test('提示写明站台在哪边、按哪个键；自己选时只亮对的门；没给侧时和原来一样', () => {
  const now = parked('right').snapshot(), say = (side: MetroSide | null, chooses: boolean) => guideOf(now, 0, '', null, METRO_RULES, null, { side, chooses })[1], lit = (side: MetroSide | null, chooses: boolean) => deskOf(now, 0, false, METRO_RULES, { side, chooses }).ready.filter((key) => key.startsWith('open'))
  for (const side of ['left', 'right', 'both', null] as const) for (const chooses of [false, true]) assert.ok(say(side, chooses).startsWith('停准了'))
  assert.match(say('right', false), /右边.*按 E 开门/) // 原来写按 Q；自己选侧时 Q 是左门，同一个键两种意思
  assert.match(say('left', false), /左边.*按 Q 开门/)
  assert.match(say('right', true), /右边.*E 开右门/)
  assert.match(say('left', true), /左边.*Q 开左门/)
  assert.match(say(null, true), /没有资料.*Q.*E/)
  assert.equal(guideOf(now, 0, '', null)[1], '停准了。按 Q 开门。')
  assert.deepEqual([lit('right', true), lit('left', true), lit('both', true), lit(null, true), lit('right', false)], [['openRight'], ['openLeft'], ['openLeft', 'openRight'], ['openLeft', 'openRight'], ['openLeft', 'openRight']])
})
