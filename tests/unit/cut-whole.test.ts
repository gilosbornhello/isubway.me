import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCityUniforms } from '../../src/world/city-material.ts'
import { deckMaterial } from '../../src/world/street-deck.ts'
import { isCutThrough, Kit, kitMaterial, spanOf } from '../../src/world/street-kit.ts'
import { VEHICLES } from '../../src/world/street-models.ts'

// 从车外看时，列车上方的桥面剖开。桥上成件的东西碰到剖切范围就整件不画，碰不到就整件留着；路面和栏板照旧切开。

const TOP_M = 9, WIDE_M = 34
/** 列车沿 x 从 -80 到 80，剖切面高 9 m，两边各 34 m */
function opened(wideM = WIDE_M) {
  const uniforms = createCityUniforms()
  uniforms.cover.value.forEach((p, i) => p.set(80 - i * 80, 0))
  uniforms.coverM.value.set(TOP_M, wideM)
  return uniforms
}
const at = (x: number, y: number, z: number, turnRad = 0) => ({ x, y, z, turnRad })
/** 着色器剖桥面用的那条规则，照抄一遍 */
const isOpen = (x: number, y: number, z: number): boolean => y > TOP_M && Math.hypot(Math.max(0, Math.abs(x) - 80), z) < WIDE_M

test('一辆车碰到剖切范围就算碰到：只伸进去一个角也算；差一点没碰到、整辆在剖切面底下、没有剖开的都留着', () => {
  const uniforms = opened(), car = spanOf(VEHICLES.sedan), [highM, longM, wideM] = car
  assert.ok(highM > 1.2 && highM < 2.2 && longM > 1.8 && longM < 3 && wideM > 0.7 && wideM < 1.2, car.join())
  // 桥面比剖切面低一点，车顶高出来：以前正是这种车被削成底盘
  assert.ok(isCutThrough(uniforms, at(0, TOP_M - 0.5, 10), car))
  assert.ok(!isCutThrough(uniforms, at(0, TOP_M - highM - 0.01, 10), car))
  assert.ok(isCutThrough(uniforms, at(0, TOP_M, WIDE_M + wideM - 0.05), car))
  assert.ok(!isCutThrough(uniforms, at(0, TOP_M, WIDE_M + wideM + 0.05), car))
  assert.ok(isCutThrough(uniforms, at(0, TOP_M, WIDE_M + wideM + 0.05, Math.PI / 2), car), '横过来就伸进去了')
  assert.ok(isCutThrough(uniforms, at(0, TOP_M, WIDE_M + 5), car, 8))
  assert.ok(!isCutThrough(opened(0), at(0, TOP_M, 0), car))
})

test('留着的车没有一个零件在剖开的范围里，所以不会有半辆', () => {
  const uniforms = opened()
  let kept = 0, gone = 0
  for (const kind of ['sedan', 'truck', 'bus', 'bike'] as const) for (let x = -130; x <= 130; x += 6.5) for (let z = -48; z <= 48; z += 1.7) for (const y of [5, 7.6, 8.4, 9.2, 14]) {
    const pose = at(x, y, z, (x + z) * 0.37)
    if (isCutThrough(uniforms, pose, spanOf(VEHICLES[kind]))) { gone++; continue }
    kept++
    const kit = new Kit()
    kit.place(VEHICLES[kind], pose)
    for (const { data, count } of [kit.boxes, kit.drums]) for (let i = 0; i < count; i++) {
      const [px = 0, py = 0, pz = 0, turn = 0, long = 0, high = 0, wide = 0] = data.subarray(i * 16, i * 16 + 7), c = Math.cos(turn), s = Math.sin(turn)
      for (const a of [-long / 2, long / 2]) for (const b of [-wide / 2, wide / 2]) assert.ok(!isOpen(px + a * c - b * s, py + high - 1e-3, pz + a * s + b * c), `${kind} ${x} ${y} ${z}`)
    }
  }
  assert.ok(kept > 1000 && gone > 1000, `${kept} ${gone}`)
})

test('零件不再逐个像素削掉，桥面照旧剖开', () => {
  const uniforms = createCityUniforms()
  for (const isDrum of [false, true]) assert.doesNotMatch(kitMaterial(uniforms, isDrum).fragmentShader, /openCover/)
  assert.match(deckMaterial(uniforms).fragmentShader, /openCover\(vDeckY\)/)
})
