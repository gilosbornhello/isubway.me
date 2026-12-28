import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { laidBeside, laidTracks, type Flat, type LaidTrack, type Rails, type RoundPack } from '../../src/line/round-tracks.ts'
import { unpackLine } from '../../src/line/shanghai-geo.ts'
import { createShanghaiRoutes } from '../../src/line/shanghai-route.ts'
import type { MetroRoute, ShanghaiNetwork } from '../../src/line/shanghai-schema.ts'
import type { TrackRise } from '../../src/line/track-rise.ts'
import { spotOn } from '../../src/world/street-net.ts'
import { buildPack, writePack, type StopSpots } from '../../tools/round-tracks.ts'

const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../data/${path}`, import.meta.url), 'utf8'))
const net = read('shanghai/network.json') as ShanghaiNetwork, allOf = (from: Rails): LaidTrack[] => from.tracks.map((_, i) => laidTracks(from)(i)), raw = allOf({ tracks: [...net.tracks] }), round = allOf(net)
const lengthOf = (own?: LaidTrack): number => own?.at.at(-1) ?? 0, DEG = 180 / Math.PI
const wrap = (rad: number): number => rad - 2 * Math.PI * Math.round(rad / (2 * Math.PI))

interface Leg { readonly fromM: number; readonly toM: number; readonly rad: number }
/** 一条交路上每一小段的朝向，连续展开 */
function legsOf(lines: readonly LaidTrack[], { tracks }: Pick<MetroRoute, 'tracks'>): Leg[] {
  const out: Leg[] = []
  let startM = 0, last: (Flat & { m: number }) | undefined
  for (const index of tracks) {
    lines[index]?.points.forEach((p, i) => {
      const m = startM + (lines[index]?.at[i] ?? 0)
      if (last && m <= last.m) return
      if (last) { const rad = Math.atan2(p.x - last.x, last.z - p.z), before = out.at(-1)?.rad ?? rad; out.push({ fromM: last.m, toM: m, rad: before + wrap(rad - before) }) }
      last = { ...p, m }
    })
    startM += lengthOf(raw[index])
  }
  return out
}

/**
 * 4 米内最多转多少度。先看原线在这里有多弯：前后各 besideM 的平均朝向差多少，折成 4 米该转几度，
 * 就是这一处的半径该有的转角；圆顺后的线最多是它的 times 倍再加 moreDeg。原线直的地方，折一下超过 moreDeg 就算退回去了。
 * 不论多弯都不许过 mostDeg。浦江线在车辆段和站前的弯，原线半径就只有四五十米，另算。
 */
const TURN = { overM: 4, besideM: 40, times: 2.5, moreDeg: 1.4, mostDeg: { usual: 2.6, pujiang: 5.4 } } as const

test('全网任意 4 米内的转角不超过该处半径定的门槛，折线回不来', () => {
  const bad: string[] = [], worst = { usual: 0, pujiang: 0 }
  let rawOver = 0
  for (const route of net.routes) for (const [lines, isRaw] of [[round, false], [raw, true]] as const) {
    const base = legsOf(raw, route), own = legsOf(lines, route), sums = [0], lengthM = base.at(-1)?.toM ?? 0, W = TURN.besideM, kind = route.line === 'pujiang' ? 'pujiang' : 'usual'
    base.forEach(({ fromM, toM, rad }) => sums.push((sums.at(-1) ?? 0) + rad * (toM - fromM)))
    const sumTo = (m: number): number => { let low = 0, high = base.length - 1; while (low < high) { const middle = (low + high + 1) >> 1; if ((base[middle]?.fromM ?? 0) <= m) low = middle; else high = middle - 1 } return (sums[low] ?? 0) + (base[low]?.rad ?? 0) * (m - (base[low]?.fromM ?? 0)) }
    const bendAt = (m: number): number => Math.max(...[-20, -10, 0, 10, 20].map((d) => { const at = Math.max(W, Math.min(lengthM - W, m + d)); return Math.abs(sumTo(at + W) - 2 * sumTo(at) + sumTo(at - W)) / W / W }))
    own.forEach((leg, i) => {
      let deg = 0
      for (let k = i + 1; (own[k]?.fromM ?? Infinity) < leg.toM + TURN.overM; k++) deg = Math.max(deg, Math.abs((own[k]?.rad ?? leg.rad) - leg.rad) * DEG)
      if (isRaw) { if (deg > TURN.mostDeg.usual) rawOver++; return }
      worst[kind] = Math.max(worst[kind], deg)
      if (deg > TURN.moreDeg && deg > TURN.moreDeg + TURN.times * TURN.overM * bendAt(leg.toM) * DEG) bad.push(`${route.id} ${leg.toM.toFixed(0)} 米转了 ${deg.toFixed(1)}°`)
    })
  }
  assert.deepEqual(bad, [])
  assert.ok(worst.usual <= TURN.mostDeg.usual && worst.pujiang <= TURN.mostDeg.pujiang, JSON.stringify(worst))
  assert.ok(rawOver > 3000, `同一把尺子量原线应当有几千处超过，只量出 ${rawOver} 处`)
})

/** 圆顺后离原线最多多远。上限先照 ROUND 收，并排的两股再拉平间距，会多出一点 */
// 站台拉直以后，弯只能往站台外挪，最多的都在站台头外 60 到 210 米
const OFF = { openM: 5, deepM: 9, meanM: 0.6 } as const
test('离地图原线不超过上限，里程、长度、停车点一样，前后两股接得上', () => {
  let sum = 0, count = 0
  round.forEach((own, index) => {
    const base = raw[index], lengthM = lengthOf(base), most = net.tracks[index]?.structure === 'underground' ? OFF.deepM : OFF.openM
    assert.ok(base && own.at.length === own.points.length && own.at.every((m, i) => m >= (own.at[i - 1] ?? 0)))
    assert.equal(lengthOf(own), lengthM)
    for (let m = 0; m <= lengthM; m += 10) {
      const p = spotOn(own, m), offM = Math.min(...base.points.map((b, i) => {
        const a = base.points[i - 1] ?? b, dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)))
        return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t)
      }))
      assert.ok(offM <= most, `第 ${index} 股 ${m} 米离原线 ${offM.toFixed(2)} 米`)
      sum += offM
      count++
    }
  })
  assert.ok(sum / count < OFF.meanM, `平均 ${(sum / count).toFixed(2)}`)
  const before = createShanghaiRoutes({ ...net, hash: undefined }), after = createShanghaiRoutes(net)
  for (const { id, tracks } of net.routes) {
    const a = before.route(id), b = after.route(id)
    assert.equal(b.lengthM, a.lengthM)
    assert.deepEqual(b.structures, a.structures)
    tracks.slice(1).forEach((index, i) => { const p = round[tracks[i] ?? -1]?.points.at(-1), q = round[index]?.points[0]; assert.ok(p && q && Math.hypot(p.x - q.x, p.z - q.z) < 0.02, `${id} 第 ${index} 股接不上`) })
  }
})

test('站台有效长度内是直线或半径 800 米以上的缓弯，不带折角；原来就直的最多挪 3 米', () => {
  const { platforms } = read('shanghai/track-rise.json') as TrackRise, before = createShanghaiRoutes({ ...net, hash: undefined }), after = createShanghaiRoutes(net), bad: string[] = []
  let still = 0, all = 0
  for (const route of net.routes) for (const service of route.through ? [undefined, 'express'] as const : [undefined]) {
    const was = before.route(route.id, service), now = after.route(route.id, service), legs = service ? [] : legsOf(raw, route), [behindM, aheadM] = platforms[route.line] ?? assert.fail(route.line)
    for (const { station } of now.info.stops) {
      const { m, aheadM: movedM } = now.stop(station)
      // 转角按 20 米量：存的点和取点都有几毫弧度的零头
      const from = Math.max(0, m - behindM), to = Math.min(now.endM, m + aheadM), name = `${route.id} ${station}`, turnAt = (at: number): number => { const [a, b, c] = [at - 20, at, at + 20].map((own) => now.poseAt(own)); return a && b && c ? Math.abs(wrap(Math.atan2(c.z - b.z, c.x - b.x) - Math.atan2(b.z - a.z, b.x - a.x))) : 0 }
      for (let at = from + 20; at <= to - 20; at += 4) if (turnAt(at) > 20 / 800 + 0.004) { bad.push(`${name} ${(at - m).toFixed(0)} 米处转 ${(turnAt(at) * DEG).toFixed(2)}°`); break }
      all++
      const stopM = m - movedM, rads = legs.filter((leg) => leg.toM > stopM - 265 && leg.fromM < stopM + 90).map(({ rad }) => rad)
      if (rads.length === 0 || stopM < 265 || stopM + 90 > was.lengthM || Math.max(...rads) - Math.min(...rads) > 0.01) continue
      still++
      for (let d = -behindM; d <= Math.min(aheadM, 90 - movedM); d += 10) { const p = was.poseAt(m + d), q = now.poseAt(m + d), offM = Math.hypot(p.x - q.x, p.z - q.z); if (offM > 3) bad.push(`${name} 挪了 ${offM.toFixed(1)} 米`) }
    }
  }
  assert.deepEqual(bad, [])
  assert.ok(still > 150 && all > 1100, `${still} ${all}`)
})

test('存的弯道和现在推出来的一样，别的城市照旧是地图上的线', () => {
  assert.equal(readFileSync(new URL('../../data/shanghai/track-round.json', import.meta.url), 'utf8'), writePack(buildPack(net, (read('shanghai/track-rise.json') as TrackRise).platforms, read('shanghai/stop-marks.json') as StopSpots)))
  assert.equal((read('shanghai/track-round.json') as RoundPack).tracks.length, net.tracks.length)
  const other = read('beijing/network.json') as ShanghaiNetwork
  assert.deepEqual(allOf(other), allOf({ tracks: [...other.tracks] }))
})

test('站里有车走的侧线跟着正线一起挪，不留在老线上', () => {
  const spots = new Map<string, Flat[]>(), keyOf = (x: number, z: number): string => `${Math.floor(x / 50)},${Math.floor(z / 50)}`
  for (const own of round) for (let m = 0; m <= lengthOf(own); m += 1) { const p = spotOn(own, m), key = keyOf(p.x, p.z), list = spots.get(key); if (list) list.push(p); else spots.set(key, [p]) }
  const awayM = ({ x, z }: Flat): number => Math.min(...[-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => (spots.get(keyOf(x + i * 50, z + j * 50)) ?? []).map((p) => Math.hypot(p.x - x, p.z - z)))))
  const far = (net.stationTracks ?? []).filter(({ usedBy }) => usedBy.length > 0).flatMap(({ station, points }) => laidBeside(net, points).filter((_, i) => i % 5 === 0).map((p) => ({ station, offM: awayM(p) }))).filter(({ offM }) => offM > 0.8)
  assert.deepEqual(far, [])
})

test('站里的侧线跟着挪以后不折：每 4 米最多比原线那里多转 3°，两头不跳', () => {
  const turnsOf = (points: readonly Flat[]) => points.flatMap((b, i) => { const a = points[i - 1], c = points[i + 1]; return a && c ? [{ ...b, deg: Math.abs(wrap(Math.atan2(c.z - b.z, c.x - b.x) - Math.atan2(b.z - a.z, b.x - a.x))) * DEG }] : [] })
  const bad = (net.stationTracks ?? []).flatMap(({ station, points }) => {
    const before = turnsOf(unpackLine(points).map(([x, y]) => ({ x: x / 100, z: -y / 100 })))
    return turnsOf(laidBeside(net, points)).filter(({ x, z, deg }) => deg > 3 + Math.max(0, ...before.filter((own) => Math.hypot(own.x - x, own.z - z) < 25).map((own) => own.deg))).map(({ deg }) => `${station} ${deg.toFixed(1)}`)
  })
  assert.deepEqual(bad, [])
})

test('圆顺后逐米往前走不跳：每米里程走 0.88 到 1.07 米，朝向每米变化不超过 1°；环线过起点也一样', () => {
  const routes = createShanghaiRoutes(net), bad: string[] = []
  for (const { id, through, loop } of net.routes) for (const route of [routes.route(id), ...(through ? [routes.route(id, 'express')] : [])]) {
    let last = route.poseAt(0)
    for (let m = 1; m <= route.lengthM + (loop ? 50 : 0); m++) {
      const pose = route.poseAt(m), stepM = Math.hypot(pose.x - last.x, pose.z - last.z), deg = Math.abs(pose.headingRad - last.headingRad) * DEG
      if (stepM < 0.88 || stepM > 1.07 || deg > 1) bad.push(`${id} ${m} 米走了 ${stepM.toFixed(3)}，转 ${deg.toFixed(2)}°`)
      last = pose
    }
  }
  assert.deepEqual(bad, [])
})

test('同一股钢轨在资料里存了两份的，圆顺后还是同一股', () => {
  const routes = createShanghaiRoutes(net), before = createShanghaiRoutes({ ...net, hash: undefined })
  let shared = 0
  for (const { id, opposite, through } of net.routes) for (const [was, now, wasOther, other] of [
    [before.route(id), routes.route(id), before.route(opposite), routes.route(opposite)],
    ...(through ? [[before.route(id), routes.route(id), before.route(id, 'express'), routes.route(id, 'express')] as const] : []),
  ] as const) {
    if (!net.berths?.some(({ route }) => route === id || route === opposite)) continue
    const spots = Array.from({ length: Math.floor(was.lengthM / 20) + 1 }, (_, i) => i * 20), same = spots.map((m) => { const p = was.poseAt(m), foot = wasOther.project(p.x, p.z); return foot.offsetM < 0.05 && Math.abs(Math.cos(p.headingRad - wasOther.poseAt(foot.m).headingRad)) > 0.98 })
    for (const [i, m] of spots.entries()) {
      // 前后 40 米都是同一股才算：只是交叉的、道岔处刚要分开的不算
      if (!same.slice(Math.max(0, i - 2), i + 3).every(Boolean)) continue
      shared++
      const q = now.poseAt(m), { offsetM } = other.project(q.x, q.z)
      assert.ok(offsetM < 0.08, `${id} ${m} 米离另一份 ${offsetM.toFixed(2)} 米`)
    }
  }
  assert.ok(shared > 1000, `${shared}`)
})

test('画出来的线在每个停车点、道岔点离地图原线不超过上限', () => {
  const routes = createShanghaiRoutes(net), before = createShanghaiRoutes({ ...net, hash: undefined }), far: string[] = []
  let stops = 0, forks = 0
  for (const { id, through } of net.routes) for (const service of through ? [undefined, 'express'] as const : [undefined]) {
    const was = before.route(id, service), now = routes.route(id, service), order = (service && through ? through.tracks : was.info.tracks)
    const check = (m: number, what: string): void => {
      const { x, z } = now.poseAt(m), { offsetM } = was.project(x, z), mostM = [m - 0.5, m + 0.5].some((at) => at >= 0 && at <= was.lengthM && was.poseAt(at).structure === 'underground') ? OFF.deepM : OFF.openM
      if (offsetM > mostM) far.push(`${id} ${service ?? ''} ${what} ${m.toFixed(0)} 米离原线 ${offsetM.toFixed(2)} 米`)
    }
    for (const { station, m } of now.info.stops) { stops++; check(m, station) }
    let atM = 0
    for (const index of order) { atM += lengthOf(raw[index]); forks++; check(Math.min(atM, was.lengthM), `第 ${index} 股末端`) }
  }
  assert.deepEqual(far, [])
  assert.ok(stops > 1100 && forks > 500, `${stops} ${forks}`)
})
