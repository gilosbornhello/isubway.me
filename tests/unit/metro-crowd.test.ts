import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMetroRun, type MetroRun } from '../../src/app/metro-run.ts'
import type { DoorSide } from '../../src/line/metro-doors.ts'
import { METRO_RULES } from '../../src/line/metro-drive.ts'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { DOOR_TIMES, metroPeopleAt, planMetroCrowd, visitAt, type MetroCrowd, type MetroPerson, type MetroVisit } from '../../src/world/metro-crowd.ts'
import { hallOf, type Hall } from '../../src/world/station-hall.ts'
import { layoutTrain } from '../../src/world/station.ts'
import { network, routes } from './metro-platforms.shared.ts'
import { styledPath } from './station-layout.shared.ts'

// 站台上的人：在哪、什么时候过门，只由停站记录和时刻算出。车门关着不穿，黄线以内不站，谁也不挤进谁，关门前过得去才走。

const all = network.routes.filter(({ line }) => network.lines.some(({ id }) => id === line))
const NORTH = '1-xinzhuang-to-fujin-road', INNER = '4-inner', LAKE = '16-longyang-road-to-dishui-lake'
interface Case { readonly hall: Hall; readonly crowd: MetroCrowd; readonly doors: readonly number[]; readonly halfM: number; readonly side: DoorSide | null }
function caseOf(id: string, station: string): Case {
  const path = styledPath(id), { index, m } = routes.route(id).stop(station), shape = shapeOf(fleetOf(id)), { doors } = layoutTrain(shape), hall = hallOf(path, index, m)
  return { hall, doors, halfM: shape.widthM / 2, side: path.looks?.[index]?.side ?? null, crowd: planMetroCrowd({ hall, doors, halfM: shape.widthM / 2, isTerminus: false }) }
}
const visitOf = ({ hall, side }: Case, own: Partial<MetroVisit> = {}): MetroVisit => ({ frontM: hall.stopM, side, alignS: 100, openS: 100 + DOOR_TIMES.openS, closeS: null, ...own })
/** 门开了多少，和仿真的算法相同 */
const openAt = ({ alignS, closeS }: MetroVisit, nowS: number) => Math.max(0, Math.min((nowS - alignS) / DOOR_TIMES.openS, 1, closeS === null ? 1 : 1 - (nowS - closeS) / DOOR_TIMES.closeS))
const RADIUS_M = 0.22

/** 这一刻有哪里不对。没问题返回 null */
function wrongAt({ hall, doors, halfM, side }: Case, visit: MetroVisit, nowS: number, people: readonly MetroPerson[]): string | null {
  const open = openAt(visit, nowS), openings = side === null || side === 'both' ? [-1, 1] : [side === 'left' ? -1 : 1]
  for (const { m, lateral, height } of people) {
    const u = Math.abs(lateral), own = Math.sign(lateral), platform = hall.sides.find((s) => s.side === own), atDoor = Math.min(...doors.map((d) => Math.abs(visit.frontM - d - m)))
    if (hall.across && own === hall.across.side) { if (u < hall.across.nearM + 0.75 || u > hall.across.farM - 0.2) return `对面的人站在 ${u}`; continue }
    if (!platform) return `没有站台的一侧有人 ${lateral}`
    if (m < hall.fromM || m > hall.toM || u > platform.farM - (platform.isIsland ? 0.75 : 0.2)) return `出了站台 ${m - hall.stopM} ${u}`
    if (u < platform.nearM + 0.75) { // 黄线以内：只能在开着的门正前方
      if (!openings.includes(own)) return `从没开门的一侧走 ${lateral}`
      if (nowS < visit.alignS || (visit.closeS !== null && nowS >= visit.closeS + DOOR_TIMES.closeS)) return `门关着，人在黄线以内 ${u}`
      if (atDoor > (u < halfM - 0.3 ? 1.3 : 0.35)) return `不在门口 ${atDoor} ${u}`
      // 身子碰到门扇那个面时，门缝要比人宽
      if (Math.abs(u - halfM) < 0.3 && 0.7 * open + 0.02 < RADIUS_M) return `从快关上的门里挤 ${u}，门开 ${open}`
      continue
    }
    const inside = hall.sides.find((s) => s.side === own)?.blocks.find((b) => m > b.fromM - RADIUS_M + 0.02 && m < b.toM + RADIUS_M - 0.02 && u > b.nearM - RADIUS_M + 0.02 && u < b.farM + RADIUS_M - 0.02)
    if (inside && inside.kind !== 'stair') return `撞上 ${inside.kind}`
    if (!inside && Math.abs(height - hall.topM) > 1e-6) return `脚没在站台上 ${height}`
  }
  // 按里程排好，只比挨着的
  const sorted = [...people].sort((a, b) => a.m - b.m)
  for (const [i, a] of sorted.entries()) for (let j = i + 1; ; j++) {
    const b = sorted[j]
    if (!b || b.m - a.m >= 0.42) break
    if (Math.hypot(a.m - b.m, a.lateral - b.lateral) < 0.42) return `两个人挤在一起 ${a.m - hall.stopM},${a.lateral} ${b.m - hall.stopM},${b.lateral}`
  }
  return null
}

test('全网每座站，停车误差从 −3 到 3 m：不穿门、不进轨道、不踩黄线、不撞东西、不挤成一团', (t) => {
  const wrong: string[] = [], errors = [0, -3, 1.4, 3, -0.7], opens = [6, 6.5, 14, 30]
  let n = 0, most = 0, fewest = Infinity
  for (const { id, stops } of all) {
    for (const { station } of stops) {
      const own = caseOf(id, station), openS = 100 + DOOR_TIMES.openS, visit = visitOf(own, { frontM: own.hall.stopM + (errors[n % 5] ?? 0), closeS: openS + (opens[n % 4] ?? 6) })
      n++
      for (let nowS = 99; nowS < 145; nowS += nowS < 116 ? 0.25 : 1) {
        const people = metroPeopleAt(own.crowd, nowS < 100 ? null : nowS < openS ? { ...visit, openS: null, closeS: null } : nowS < (visit.closeS ?? 0) ? { ...visit, closeS: null } : visit, nowS), bad = wrongAt(own, visit, nowS, people)
        if (nowS === 99) { most = Math.max(most, people.length); fewest = Math.min(fewest, people.length) }
        if (bad) { wrong.push(`${id} ${station} ${(nowS - 100).toFixed(2)} s：${bad}`); break }
      }
    }
  }
  t.diagnostic(`候车 ${fewest} 至 ${most} 人`)
  assert.deepEqual(wrong.slice(0, 8), [])
  assert.ok(fewest >= 8 && most <= 110)
})

test('没有停站记录就只是等着：路过不停的站没有人走动，也没有人在车里', () => {
  const own = caseOf(LAKE, '16/heshahangcheng'), at = (nowS: number) => metroPeopleAt(own.crowd, null, nowS)
  assert.deepEqual(at(5), at(5000))
  assert.ok(at(5).length > 8 && at(5).every(({ stride, lateral }) => stride === 0 && Math.abs(lateral) > own.hall.sides[0]!.nearM + 0.75)) // 每座站至少有一侧
})

test('先下后上：有人出来，有人进去；关好门以后车里的人都收走，站台上少了上车的', () => {
  const own = caseOf(NORTH, '1/xujiahui'), before = metroPeopleAt(own.crowd, null, 0).length, visit = visitOf(own, { closeS: 112 }), inside = (nowS: number, v: MetroVisit) => metroPeopleAt(own.crowd, v, nowS).filter(({ lateral }) => Math.abs(lateral) < own.halfM)
  const early = inside(102.6, visitOf(own))
  assert.ok(early.length >= 3, '没有人要下车')
  assert.ok(inside(105, visitOf(own)).length < early.length, '没有先下')
  const boarded = new Set<string>()
  for (let nowS = 102.5; nowS < 112; nowS += 0.1) for (const { id } of inside(nowS, visitOf(own))) if (id.startsWith('w')) { assert.ok(nowS > 104.5, '没等先下'); boarded.add(id) }
  assert.ok(boarded.size > 10, `只有 ${boarded.size} 人上车`)
  assert.deepEqual(inside(115.1, visit), [])
  const after = metroPeopleAt(own.crowd, visit, 400).length
  assert.ok(after < before - 10, `上车前 ${before}，之后 ${after}`)
})

test('门关得早，赶不上的停在黄线后面，不硬挤', () => {
  const own = caseOf(NORTH, '1/xujiahui')
  for (const closeS of [102.6, 104, 105, 105.7]) {
    const visit = visitOf(own, { closeS }), left = metroPeopleAt(own.crowd, visit, 130)
    for (let nowS = closeS; nowS < closeS + 8; nowS += 0.1) assert.equal(wrongAt(own, visit, nowS, metroPeopleAt(own.crowd, visit, nowS)), null, `${closeS} ${nowS}`)
    assert.ok(left.length > metroPeopleAt(own.crowd, visitOf(own, { closeS: 130 }), 160).length, `${closeS} 没有人留下`)
  }
})

test('走得连贯：任何人每一瞬间都没有跳动，停偏了也是走过去对门', () => {
  for (const [id, station] of [[NORTH, '1/xujiahui'], ['3-shanghai-south-railway-station-to-north-jiangyang-road', '3/chifeng-road'], ['pujiang-shendu-highway-to-huizhen-road', 'pujiang/minrui-road']] as const) {
    const own = caseOf(id, station), visit = visitOf(own, { frontM: own.hall.stopM + 2.8 }), byId = (nowS: number) => new Map(metroPeopleAt(own.crowd, nowS < 100 ? null : visit, nowS).map((person) => [person.id, person]))
    let last = byId(99.9)
    for (let nowS = 100; nowS < 140; nowS += 0.05) {
      const now = byId(nowS)
      for (const [key, person] of now) { const was = last.get(key); if (was) assert.ok(Math.hypot(person.m - was.m, person.lateral - was.lateral) < 0.16, `${station} ${key} 在 ${nowS.toFixed(2)} 跳了一下`) }
      last = now
    }
  }
})

test('左右各自开门：只有开门的一侧上下；没有资料时两侧都行', () => {
  const both = all.flatMap(({ id, stops }) => stops.map(({ station }) => caseOf(id, station))).find(({ hall }) => hall.sides.length === 2)
  assert.ok(both)
  const moved = (side: DoorSide | null) => new Set(metroPeopleAt(both.crowd, visitOf(both, { side }), 105.5).filter(({ stride }) => stride > 0).map(({ lateral }) => Math.sign(lateral)))
  assert.deepEqual(moved('left'), new Set([-1]))
  assert.deepEqual(moved('right'), new Set([1]))
  assert.equal(moved(null).size, 2)
  assert.equal(moved('both').size, 2)
})

test('同一座站每次来都是同一批人站在同一处；不同的站不一样；环线多绕一圈也认得', () => {
  const places = (own: Case) => metroPeopleAt(own.crowd, null, 0).map(({ m, lateral }) => `${(m - own.hall.stopM).toFixed(2)} ${lateral.toFixed(2)}`).join()
  assert.equal(places(caseOf(INNER, '4/baoshan-road')), places(caseOf(INNER, '4/baoshan-road')))
  assert.notEqual(places(caseOf(INNER, '4/baoshan-road')), places(caseOf(INNER, '4/hailun-road')))
  const path = styledPath(INNER), { index, m } = routes.route(INNER).stop('4/baoshan-road'), later = hallOf(path, index, m + routes.route(INNER).lengthM), visit = { frontM: later.stopM + 1, side: 'right', alignS: 9, openS: null, closeS: null } as const
  assert.equal(visitAt([visit], later), visit)
  assert.equal(visitAt([visit], hallOf(path, index, m)), null)
})

// ---- 停站记录 ----

test('开关门用时和仿真的规则一致', () => assert.deepEqual(DOOR_TIMES, { openS: METRO_RULES.doorOpenS, closeS: METRO_RULES.doorCloseS }))

/** 两站只隔 60 m，一直按着慢速对位就能到 */
function drive(): { readonly run: MetroRun; frames(count: number): void; hold(action: 'close' | 'openLeft' | 'creep', count: number): void } {
  const quiet = () => undefined, run = createMetroRun({ plan: { stations: ['a', 'b', 'c'], stopsM: [0, 60, 2000], passes: [] }, sides: ['left', 'right', null], assist: true, onEvent: quiet, onPause: quiet, onView: quiet, onAssist: quiet })
  let ms = 0
  const frames = (count: number): void => { for (let i = 0; i < count; i++) run.frame(ms += 20) }
  frames(1)
  return { run, frames, hold(action, count) { run.press(action, 'test', ms); frames(count); run.release(action, 'test', ms); frames(2) } }
}
test('停站记录：从开门、关门动作来；重开这一段回到当时，重开整趟从头来；暂停时不变', () => {
  const { run, frames, hold } = drive()
  assert.deepEqual(run.visits.map(({ frontM, side, openS, closeS, isStart }) => ({ frontM, side, openS, closeS, isStart })), [{ frontM: 0, side: 'left', openS: 0, closeS: null, isStart: true }])
  hold('close', 1)
  frames(200)
  const first = run.visits
  assert.ok(run.now.door.locked && first.length === 1)
  assert.ok((first[0]?.closeS ?? Infinity) <= 0.1)
  hold('creep', 3000)
  hold('openLeft', 1)
  assert.equal(run.now.door.state, 'opening')
  assert.deepEqual([run.visits.length, run.visits[1]?.openS, run.visits[1]?.side], [2, null, 'right'])
  assert.ok(Math.abs((run.visits[1]?.frontM ?? 0) - 60) < 0.1)
  frames(150)
  const opened = run.visits[1]
  assert.ok(opened && opened.openS !== null && Math.abs(opened.openS - opened.alignS - DOOR_TIMES.openS) < 0.05)
  const at = run.visits
  run.pause('player')
  frames(100)
  assert.equal(run.visits, at)
  run.resume()
  run.restartSection()
  assert.deepEqual(run.visits, first)
  run.restartTrip()
  assert.equal(run.visits.length, 1)
  assert.equal(run.visits[0]?.closeS, null)
})
