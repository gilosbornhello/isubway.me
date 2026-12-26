import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fleetOf, shapeOf } from '../../src/line/metro-fleet.ts'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { createExterior, slotAlong, WAY_QUADS, type ExteriorPath } from '../../src/world/exterior.ts'
import { MATE_QUADS } from '../../src/world/exterior-way.ts'
import { isTrough, troughSidesM } from '../../src/world/exterior-path.ts'
import { hallOf } from '../../src/world/station-hall.ts'
import { IN, network, routes } from './metro-platforms.shared.ts'
import { intrusions, matedPath } from './rail-mate.shared.ts'
import { styledPath } from './station-layout.shared.ts'

// 对向轨道：中线照反方向交路的资料，桥面、挡墙、站台都让开它；本线自己一处不动。
const ids = network.routes.filter(({ line }) => line !== 'maglev').map(({ id }) => id), paths = new Map(ids.map((id) => [id, matedPath(id)]))
const pathOf = (id: string): ExteriorPath => paths.get(id) ?? assert.fail(id)
const isOpen = ({ groundY, frame }: ExteriorPath, m: number) => groundY - frame.at(m).y < 5

test('露天段每 20 m 一点：对向中线离资料不到 0.3 m，资料里挨着的地方没有漏画', (t) => {
  let count = 0, missed = 0, worst = 0
  for (const id of ids) {
    const path = pathOf(id), route = routes.route(id), opposite = routes.route(route.info.opposite)
    for (let m = 0; m <= route.lengthM; m += 20) {
      if (!isOpen(path, m)) continue
      const offM = path.mate?.offsetAt(m) ?? null, own = path.frame.at(m)
      if (offM === null) {
        const isBlocked = path.stopsM.some((stopM, i) => { const stop = path.mate?.stopAt(i, stopM); return stop?.kind === 'blocked' && m >= stop.fromM && m <= stop.toM })
        if (!isBlocked && opposite.project(own.x, own.z).offsetM < 20) missed++
        continue
      }
      const at = path.mate?.frame.at(m) ?? assert.fail(), there = opposite.project(at.x, at.z), awayM = Math.abs(there.offsetM)
      if (!opposite.loop && (there.m < 1 || there.m > opposite.lengthM - 1)) continue // 资料到头以后是顺着画直的
      count++
      worst = Math.max(worst, awayM)
      assert.ok(awayM <= 0.3 + (path.mate?.easedAt(m) ?? 0), `${id} ${m} 差 ${awayM}`)
      if (path.mate?.isShared(m)) assert.ok(Math.abs(at.y - own.y) < 1e-6, `${id} ${m} 共用一座桥却不齐平`)
    }
  }
  t.diagnostic(`${count} 点，最大差 ${worst.toFixed(3)} m，漏 ${missed} 点`)
  assert.ok(count > 10_000 && missed <= count * 0.01, `漏了 ${missed}`)
})

test('标高顺着坡接上，不跳台阶；本线的中线、标高、停车点原样', () => {
  for (const id of ids) {
    const path = pathOf(id), plain = styledPath(id), { lengthM } = routes.route(id)
    assert.deepEqual(path.stopsM, plain.stopsM)
    let last: number | null = null
    for (let m = 0; m <= lengthM; m += 5) {
      const own = path.frame.at(m), old = plain.frame.at(m)
      assert.ok(own.x === old.x && own.y === old.y && own.z === old.z && own.heading === old.heading)
      if (path.mate?.offsetAt(m) == null || !isOpen(path, m)) { last = null; continue }
      const upM = path.mate.frame.at(m).y - own.y
      if (last !== null) assert.ok(Math.abs(upM - last) < 0.25, `${id} ${m} 跳了 ${upM - last}`)
      last = upM
    }
  }
})

test('站台：开门侧和靠本线的边不变；上下客的站台不窄于 3 m，离对向中线不小于 1.6 m', () => {
  for (const id of ids) {
    const path = pathOf(id), plain = styledPath(id)
    path.stopsM.forEach((stopM, i) => {
      if (!path.looks?.[i]?.design) return
      const hall = hallOf(path, i, stopM), old = hallOf(plain, i, stopM), stop = path.mate?.stopAt(i, stopM), name = `${id} ${i}`
      assert.deepEqual(hall.sides.map(({ side, nearM }) => [side, nearM]), old.sides.map(({ side, nearM }) => [side, nearM]), name)
      if (hall.isUnder || !stop || stop.kind === 'blocked') return
      for (const { side, nearM, farM } of hall.sides) {
        assert.ok(farM - nearM >= 3, `${name} 只有 ${farM - nearM}`)
        for (let m: number = stop.fromM; m <= stop.toM; m += 6) { const offM: number | null = path.mate?.offsetAt(m) ?? null; if (offM !== null && offM * side > 0) assert.ok(offM * side - farM >= 1.6, `${name} ${m}`) }
      }
    })
  }
})

test('两股道的限界里没有栏板、柱子、站台边、站台上的东西；块数装得下', (t) => {
  let most = 0, seen = 0
  const wanted = ['1-', '3-', '5-', '6-', '8-', '9-', '11-', '16-', '17-', 'pujiang'].flatMap((name) => ids.filter((id) => id.startsWith(name)).slice(0, 2))
  for (const id of wanted) {
    const path = pathOf(id), shape = shapeOf(fleetOf(id)), exterior = createExterior({ path, vehicle: shape, uniforms: createCityUniforms() }), { stops } = routes.route(id).info
    stops.forEach(({ m, station }, i) => {
      const next = stops[i + 1]
      for (const at of [m, ...(next ? [(m + next.m) / 2] : [])]) {
        if (!isOpen(path, at) || (seen++ % 3 !== 0 && at !== m)) continue
        exterior.update({ frontM: at, doorProgress: 0, origin: path.frame.at(at), ...IN })
        most = Math.max(most, exterior.way.geometry.drawRange.count / 6)
        const bad = [exterior.way, ...exterior.halls.filter(({ visible }) => visible)].flatMap((mesh) => intrusions(mesh, path, at))
        assert.equal(bad.length, 0, `${id} ${station} ${at}：${JSON.stringify(bad.slice(0, 4))}`)
      }
    })
    exterior.dispose()
  }
  t.diagnostic(`${seen} 处，最多 ${most} 块`)
  assert.ok(most < (WAY_QUADS + MATE_QUADS) * 0.85, `最多 ${most}`)
})

test('引道的挡墙和路面开口都包住两股道，进洞以后路面合上', () => {
  let count = 0
  for (const id of ids) {
    const path = pathOf(id), { lengthM } = routes.route(id)
    for (let m = 6; m < lengthM; m += 30) {
      const offM = path.mate?.offsetAt(m) ?? null
      if (!isTrough(path, m) || offM === null || !path.mate?.isShared(m) || path.frame.at(m).y > path.groundY - 0.2) continue
      count++
      const [left, right] = troughSidesM(path, m), spot = slotAlong(path, m, m + 0.1, 0, 2)[0] ?? assert.fail(), at = path.mate?.frame.at(m) ?? assert.fail()
      assert.ok(offM - 1.6 > -left && offM + 1.6 < right, `${id} ${m} 挡墙 ${left} ${right}，对向在 ${offM}`)
      assert.ok(Math.hypot(at.x - spot.x, at.z - spot.z) + 1.6 < spot.halfM, `${id} ${m} 路面盖住了对向轨道`)
    }
  }
  assert.ok(count > 50, `${count} 处`)
})
