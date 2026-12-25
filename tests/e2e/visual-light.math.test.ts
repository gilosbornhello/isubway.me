import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Matrix4, Vector3 } from 'three'
import { ticks, without } from '../../src/world/frame.ts'
import { areaIrradiance, createLightField, LAMP, LAMP_SLOTS, lampIrradiance, lampMs, meanIrradiance, type LampSample } from '../../src/world/lights.ts'
import { bakeLight, CENTRE_HEIGHT_M, INNER_RADIUS_M, tubeRow } from '../../src/world/materials.ts'
import { frame, halls, near, vector } from './visual-tunnel.shared.ts'

// T12 灯光的算术，全部在 Node 里算。着色器里的同一套式子由 visual-light.shader.test.ts 对。

const lights = halls.map(({ fromM, toM }) => ({ fromM, toM, tint: [1, 1, 1] as const }))
const field = (count: 2 | 4 = 4) => {
  const made = createLightField({ frame, halls: lights })
  made.setCount(count)
  return made
}
/** 圆管内壁上一点，turn 从正上方顺时针几分之几圈 */
const wallAt = (turn: number) => {
  const angle = turn * 2 * Math.PI
  return { at: new Vector3(INNER_RADIUS_M * Math.sin(angle), CENTRE_HEIGHT_M + INNER_RADIUS_M * Math.cos(angle), 0), normal: new Vector3(-Math.sin(angle), -Math.cos(angle), 0) }
}
/** 笔直的一排灯，s = 0 处正好一盏 */
const straight = (sM: number): LampSample[] => Array.from({ length: 12 }, (_, i) => ({ alongM: (i - 5) * 10 - sM, at: new Vector3(LAMP.lateral, LAMP.height, -((i - 5) * 10 - sM)) }))

test('灯的里程：隧道里每 10 m 一盏，站内和放不下整盏的地方没有，和画出来的灯体一处不差', () => {
  const expected = without(frame, halls).flatMap((part) => ticks(part, LAMP.everyM)).filter((m) => m - 0.6 >= frame.fromM && m + 0.6 <= frame.toM && !halls.some(({ fromM, toM }) => m + 0.6 > fromM && m - 0.6 < toM))
  assert.deepEqual(lampMs(frame, halls), expected)
})

test('48 个灯位每帧按线形更新：跟着弯道走，站内是灭的，盖住镜头前后看得见的全部', () => {
  const made = field()
  for (const frontM of [11300, 12700, 13250, 12400]) {
    const origin = frame.at(frontM - 73)
    made.update(frontM, origin, 60)
    const { lampAt, lampFromM } = made.uniforms, lit = new Set(lampMs(frame, halls))
    assert.equal(lampAt.value.length, LAMP_SLOTS)
    assert.ok(lampFromM.value <= frontM - 60 - 20 && lampFromM.value + (LAMP_SLOTS - 1) * LAMP.everyM >= frontM + 360 + 10, `${frontM} 没盖住`)
    for (const [i, lamp] of lampAt.value.entries()) {
      const m = lampFromM.value + i * LAMP.everyM
      assert.equal(lamp.w, lit.has(m) ? 1 : 0, `${m} 亮灭`)
      if (m < frame.fromM || m > frame.toM) continue
      const expected = vector(frame.at(m).place(LAMP.lateral, LAMP.height)).sub(new Vector3(origin.x, origin.y, origin.z))
      near(expected.distanceTo(new Vector3(lamp.x, lamp.y, lamp.z)), 0, 1e-6, `${m} 灯位`)
    }
  }
})

test('解析结果和原来预先算好的灯影一致：灯下、灯间、道床，每处相差不超过一成', () => {
  // 旧图开过方、只到 PEAK 为止，灯正下方过曝的那几块不比
  const { data, width, height } = bakeLight(), BOUNCE = 0.0045, PEAK = 0.16
  let compared = 0
  for (const turn of [0.1, 0.3, 0.45, 0.5, 0.55, 0.7, 0.75]) for (const phase of [0.02, 0.2, 0.35, 0.5, 0.65, 0.8]) {
    const coded = (data[(Math.floor(tubeRow(turn) * height) * width + Math.floor(phase * width)) * 4] ?? NaN) / 255
    // 红色通道编码是 v(0.9 + 0.1v)，反解出 v
    const value = (-0.9 + Math.sqrt(0.81 + 0.4 * coded)) / 0.2, baked = value * value * (PEAK + BOUNCE) - BOUNCE
    const u = (Math.floor(phase * width) + 0.5) / width, row = (Math.floor(tubeRow(turn) * height) + 0.5) / height, exactTurn = (row - tubeRow(0)) / (tubeRow(1) - tubeRow(0))
    const { at, normal } = wallAt(exactTurn), now = lampIrradiance(straight(u * 10), at, normal, { count: 4, steady: 0 })
    if (value > 0.97) continue
    compared++
    near(now, baked, Math.max(0.1 * baked, 0.0012), `${turn} 圈 ${phase} 灯距`)
  }
  assert.ok(compared > 30, `只比了 ${compared} 处`)
})

test('灯一盏盏换进换出时亮度没有跳变，两盏四盏都是', () => {
  for (const count of [2, 4] as const) {
    let worst = 0, brightest = 0
    for (const turn of [0, 0.25, 0.5, 0.75, 0.86]) {
      const { at, normal } = wallAt(turn)
      let last = NaN
      for (let sM = 0; sM <= 20; sM += 0.001) {
        const now = lampIrradiance(straight(sM), at, normal, { count, steady: 0 })
        if (!Number.isNaN(last)) worst = Math.max(worst, Math.abs(now - last))
        brightest = Math.max(brightest, now)
        last = now
      }
    }
    // 灯离墙只有 16 cm，灯下本来就陡，1 mm 里约变 0.5%。换灯时要是断开，会远远超过它
    assert.ok(worst < brightest * 0.007, `${count} 盏：${worst} / ${brightest}`)
  }
})

test('减少闪烁：起伏明显变小，沿线平均亮度不变', () => {
  const { at, normal } = wallAt(0.5)
  const sweep = (steady: number) => Array.from({ length: 1000 }, (_, i) => lampIrradiance(straight(i / 100), at, normal, { count: 4, steady }))
  const about = (values: number[]) => ({ mean: values.reduce((a, b) => a + b) / values.length, swing: Math.max(...values) - Math.min(...values) })
  const usual = about(sweep(0)), calm = about(sweep(0.85)), flat = about(sweep(1))
  assert.ok(calm.swing < 0.2 * usual.swing, `起伏 ${calm.swing} / ${usual.swing}`)
  near(calm.mean, usual.mean, usual.mean * 0.04, '平均亮度')
  assert.ok(flat.swing < 1e-9)
  near(flat.mean, meanIrradiance(at.clone().sub(new Vector3(LAMP.lateral, LAMP.height, 0)).negate(), normal), 1e-9, '全平时就是沿线平均')
})

test('站内两盏区域光：站中间均匀，出了站口平稳地暗下去，没有台阶', () => {
  const made = field(), hall = halls[1] ?? assert.fail(), middleM = (hall.fromM + hall.toM) / 2, origin = frame.at(middleM)
  made.update(middleM, origin, 60)
  const up = new Vector3(0, 1, 0), at = (m: number) => areaIrradiance(made.uniforms, vector(frame.at(m).place(0, -0.18)).sub(new Vector3(origin.x, origin.y, origin.z)), up)
  const middle = at(middleM)
  assert.ok(middle > 1)
  for (let m = hall.fromM + 25; m < hall.toM - 25; m += 5) near(at(m), middle, middle * 0.06, `${m}`)
  let last = at(hall.fromM - 60)
  assert.ok(last < 0.01 * middle, `站外 60 m 还有 ${last}`)
  for (let m = hall.fromM - 60; m <= hall.fromM + 25; m += 0.1) {
    const now = at(m)
    assert.ok(now >= last - 1e-6 && now - last < 0.02 * middle, `${m} 处跳了 ${now - last}`)
    last = now
  }
})

test('驾驶室里的灯位和隧道里是同一批灯，只换了坐标', () => {
  const made = field(), frontM = 12700, origin = frame.at(12690)
  made.update(frontM, origin, 60)
  const cabFromWorld = new Matrix4().makeRotationY(0.4).setPosition(3, -2, 5)
  made.toCab(cabFromWorld, frontM - 1.6)
  const { uniforms, cab } = made
  for (const [i, lamp] of uniforms.lampAt.value.entries()) {
    const moved = new Vector3(lamp.x, lamp.y, lamp.z).applyMatrix4(cabFromWorld), inCab = cab.lampAt.value[i] ?? assert.fail()
    near(moved.distanceTo(new Vector3(inCab.x, inCab.y, inCab.z)), 0, 1e-9)
    assert.equal(inCab.w, lamp.w)
  }
  near(cab.lampFromM.value, uniforms.lampFromM.value - (frontM - 1.6), 1e-9, '从眼睛算起的里程')
})
