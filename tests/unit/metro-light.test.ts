import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Matrix4, type BufferGeometry, type Mesh } from 'three'
import { createRideLight, lampWash, lightsAlong, pulseOf, roomLevel, skyAt, trussShade, type RideLights } from '../../src/world/ride-light.ts'
import { isTrough, type ExteriorPath } from '../../src/world/exterior.ts'
import { IN, network, routes } from './metro-platforms.shared.ts'
import { exteriorAt, styledPath } from './station-halls.shared.ts'

// 全网的灯按里程算：洞在哪里、日光照进多深、隧道灯和站灯各在哪。19 条线、每个方向都量一遍。

const WINDOW = { behindM: 60, aheadM: 450 } as const
const around = (path: ExteriorPath, m: number): RideLights => lightsAlong(path, { fromM: m - WINDOW.behindM, toM: m + WINDOW.aheadM })
const depthAt = ({ frame, groundY }: ExteriorPath, m: number) => groundY - frame.at(m).y
const isCovered = (path: ExteriorPath, m: number) => depthAt(path, m) > 1.2 && !isTrough(path, m)
/** 磁浮线单列，不能驾驶 */
const DRIVEN = network.routes.filter(({ line }) => line !== 'maglev')
const LINE_1 ='1-xinzhuang-to-fujin-road', LINE_3 = '3-shanghai-south-railway-station-to-north-jiangyang-road'

test('19 条线 44 个方向：洞里暗、洞外是日光，洞口一米一米地过渡，不跳', () => {
  assert.equal(DRIVEN.length, 44)
  assert.equal(new Set(DRIVEN.map(({ line }) => line)).size, 19)
  let portals = 0
  for (const { id } of DRIVEN) {
    const path = styledPath(id), { lengthM } = routes.route(id)
    for (let from = 0; from < lengthM; from += 420) {
      const { covered } = around(path, from)
      for (let m = from; m < Math.min(lengthM, from + 420); m += 7) {
        const sky = skyAt(m, covered), own = isCovered(path, m)
        if (!own) assert.ok(sky > 0.9, `${id} ${m} 露天却暗了 ${sky}`)
        else if (!covered.some(({ fromM, toM }) => Math.min(m - fromM, toM - m) < 60)) assert.ok(sky < 0.03, `${id} ${m} 洞里太亮 ${sky}`)
        assert.ok(Math.abs(skyAt(m + 1, covered) - sky) < 0.07, `${id} ${m} 一米里跳了`)
      }
      portals += covered.length
    }
  }
  assert.ok(portals > 100)
})

test('全程高架的一段没有洞，也没有隧道灯：不会把日光压暗', () => {
  const path = styledPath(LINE_3), m = routes.route(LINE_3).stop('3/hongkou-football-stadium').m, { covered, rooms } = around(path, m)
  assert.deepEqual([covered, rooms], [[], []])
  const light = createRideLight()
  light.update({ path, frontM: m, origin: path.frame.at(m), isCab: true, speedMs: 20 })
  assert.equal(light.eyeSky, 1)
  assert.ok(light.lamps.lampAt.value.every(({ w }) => w === 0))
})

/** 画出来的隧道灯：离车头多远。灯体两头都算，取整到最近的灯距 */
function drawnLamps(id: string, m: number): number[] {
  const path = styledPath(id), exterior = exteriorAt(path, id), origin = path.frame.at(m)
  exterior.update({ frontM: m, doorProgress: 0, origin, ...IN })
  const { geometry } = exterior.way as Mesh<BufferGeometry>, chain = geometry.getAttribute('chainM'), look = geometry.getAttribute('finish'), out = new Set<number>()
  for (let i = 0; i < geometry.drawRange.count / 6 * 4; i++) if (look.getY(i) === 1 && look.getZ(i) === 1) out.add(Math.round(chain.getX(i) / 10) * 10)
  exterior.dispose()
  return [...out].sort((a, b) => a - b)
}
test('照进驾驶室的灯和看得见的隧道灯是同一批：站里、露天都没有', () => {
  for (const [id, station, byM] of [[LINE_1, '1/xujiahui', -300], ['4-inner', '4/century-avenue', -260], ['18-south-changjiang-road-to-hangtou', '18/fudan-university', -200]] as const) {
    const own = network.routes.find((route) => route.id === id) ?? network.routes.find((route) => route.id.startsWith(id.slice(0, 3)) && route.stops.some((stop) => stop.station === station)) ?? assert.fail(id)
    const path = styledPath(own.id), m = routes.route(own.id).stop(station).m + byM, light = createRideLight(), origin = path.frame.at(m)
    light.update({ path, frontM: m, origin, isCab: true, speedMs: 20 })
    const { lampAt, lampFromM } = light.lamps, lit = lampAt.value.flatMap(({ w }, i) => (w > 0 ? [lampFromM.value + i * 10] : [])), drawn = drawnLamps(own.id, m)
    const inView = (at: number) => at > m - 30 && at < m + 400
    assert.ok(drawn.filter(inView).length > 8, own.id)
    assert.deepEqual(lit.filter(inView), drawn.filter(inView), own.id)
    // 位置也要对得上：换到线路断面里，在左边、车窗以上
    lampAt.value.forEach(({ x, y, z, w }, i) => {
      if (w === 0) return
      const at = path.frame.at(lampFromM.value + i * 10), [px, py, pz] = at.place(-2.12, 3.42)
      assert.ok(Math.hypot(px - origin.x - x, py - origin.y - y, pz - origin.z - z) < 1e-3)
    })
  }
})

test('隧道里有层次：灯旁最亮，两灯正中最暗，拱腰比道床亮；减少闪烁后几乎不起伏', () => {
  const wall = (toLampM: number, steady = 0) => lampWash(true, -0.55, toLampM, steady), bed = (toLampM: number) => lampWash(false, 1, toLampM, 0)
  assert.ok(wall(0) > wall(5) * 2.5, `${wall(0)} ${wall(5)}`)
  assert.ok(wall(0) > bed(0) && bed(0) > bed(5))
  for (let d = 0; d < 5; d += 0.25) assert.ok(wall(d) >= wall(d + 0.25), `${d} m 处反而变亮`)
  assert.ok(Math.abs(wall(0, 0.95) - wall(5, 0.95)) < 0.15 * (wall(0) - wall(5)))
})

test('起伏跟着车速收：慢时看得清一盏盏扫过，快到一秒三下以上就抹匀；玩家勾了减少闪烁，任何速度都抹匀', () => {
  assert.equal(pulseOf(60 / 3.6, false), 0)
  assert.ok(pulseOf(120 / 3.6, false) > 0.5)
  for (const kmh of [0, 40, 80, 120]) assert.ok(pulseOf(kmh / 3.6, true) >= 0.95)
})

test('站有亮有暗，各站不一样，但都在看得清的范围里；没有造型时是平常亮度', () => {
  const seen = new Set<string>()
  for (const { id } of DRIVEN) for (const [i, { design }] of (styledPath(id).looks ?? []).entries()) {
    if (!design) continue
    const { level, tint } = roomLevel(design.style)
    assert.ok(level >= 0.75 && level <= 1.12, `${id} ${i} ${level}`)
    assert.ok(tint.every((c) => c > 0.85 && c <= 1.05))
    seen.add(level.toFixed(2))
  }
  assert.ok(seen.size > 4)
  assert.deepEqual(roomLevel(undefined), { level: 1, tint: [1, 0.99, 0.96] })
})

test('车灯沿着轨道照：弯道上对着前方的轨道，不是直着射进墙里；折返换了方向也一样', () => {
  let bends = 0
  for (const { id } of DRIVEN) {
    const path = styledPath(id), light = createRideLight(), { lengthM } = routes.route(id)
    for (let m = 300; m < lengthM - 300; m += 900) {
      const origin = path.frame.at(m), ahead = path.frame.at(m + 45)
      light.update({ path, frontM: m, origin, isCab: true, speedMs: 10 })
      const { headAt, headTo } = light.uniforms, [x, y, z] = [ahead.x - origin.x - headAt.value.x, ahead.y - origin.y - headAt.value.y, ahead.z - origin.z - headAt.value.z], long = Math.hypot(x, y, z)
      assert.ok((x * headTo.value.x + y * headTo.value.y + z * headTo.value.z) / long > 0.9995, `${id} ${m}`)
      if (Math.abs(ahead.heading - origin.heading) > 0.08) bends++
    }
  }
  assert.ok(bends > 20)
})

test('闵浦二桥：两个方向都在下层桁架里一明一暗，出了桥照旧；减少闪烁后不起伏', () => {
  const carries = ({ x }: { readonly x: number }) => x > 100 && x < 400, base = styledPath(LINE_3)
  const path: ExteriorPath = { ...base, frame: { fromM: -Infinity, toM: Infinity, at: (m) => ({ ...base.frame.at(0), x: m, y: 11, z: 0 }) }, carries, trussPanelM: 15 }
  const { trusses } = lightsAlong(path, { fromM: 0, toM: 500 }), at = (m: number, steady = 0) => trussShade(m, trusses[0], steady), inside = Array.from({ length: 60 }, (_, i) => at(200 + i))
  assert.equal(trusses.length, 1)
  assert.ok(Math.abs((trusses[0]?.fromM ?? 0) - 100) < 1 && Math.abs((trusses[0]?.toM ?? 0) - 400) < 1)
  assert.equal(at(50), 1)
  assert.ok(Math.max(...inside) < 0.9 && Math.max(...inside) - Math.min(...inside) > 0.08)
  const even = Array.from({ length: 60 }, (_, i) => at(200 + i, 1))
  assert.ok(Math.max(...even) - Math.min(...even) < 1e-6)
})

test('灯换到驾驶室里：进站前一段段扫过来，站里换成站灯；坐标跟着车走，表长不变', () => {
  const path = styledPath(LINE_1), stopM = routes.route(LINE_1).stop('1/xujiahui').m, light = createRideLight(), show = (m: number) => {
    const origin = path.frame.at(m)
    light.update({ path, frontM: m, origin, isCab: true, speedMs: 15 })
    light.toCab(new Matrix4(), m - 1)
    return light.cab
  }
  const tunnel = show(stopM - 500), nearest = Math.min(...tunnel.lampAt.value.flatMap(({ x, y, z, w }) => (w ? [Math.hypot(x, y, z)] : [])))
  assert.ok(nearest < 8, `${nearest}`)
  const beyond = ({ areaAt, areaAxis, areaHalfM }: typeof tunnel) => { const [area] = areaAt.value; return area ? Math.abs(area.dot(areaAxis.value)) - areaHalfM.value : NaN }
  assert.ok(beyond(tunnel) > 100)
  assert.ok(beyond(show(stopM)) < 0)
})
