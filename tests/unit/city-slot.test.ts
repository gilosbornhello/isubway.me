import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCityUniforms, SLOT_POINTS } from '../../src/world/city-material.ts'
import { sortSlot } from '../../src/world/city-slot.ts'

// 像素只查自己那一格里的几段。拿逐段全查的答案来对，一处也不能漏。着色器里的写法见 city-material.ts。

const outOf = (px: number, pz: number, qx: number, qz: number, x: number, z: number): number => { const dx = qx - px, dz = qz - pz, long = Math.hypot(dx, dz); return long < 0.01 ? -1e5 : ((x - px) * dz - (z - pz) * dx) / long }

test('直的、弯的、窄了又宽的、只开一截的：查一格和段段都查，答案一样', () => {
  for (const [bend, open] of [[0, 0], [1 / 300, 0], [-1 / 180, 0], [1 / 90, 0], [1 / 250, 11]] as const) {
    const uniforms = createCityUniforms(), { slot, slotLine, slotReach, slotSpan } = uniforms
    let x = 5000, z = -3000, heading = 0.7
    for (const [i, spot] of slot.value.entries()) { spot.set(x, z, i < open ? 0 : 4 + 6 * Math.abs(Math.sin(i * 0.5)), heading); x += Math.sin(heading) * 12.6; z -= Math.cos(heading) * 12.6; heading += bend * 12.6 }
    sortSlot(uniforms)
    const isIn = (i: number, px: number, pz: number): boolean => {
      const a = slot.value[i - 1], b = slot.value[i]
      if (!a || !b || (a.z <= 0 && b.z <= 0)) return false
      const ax = Math.cos(a.w) * a.z, az = Math.sin(a.w) * a.z, bx = Math.cos(b.w) * b.z, bz = Math.sin(b.w) * b.z
      return Math.max(outOf(a.x - ax, a.y - az, b.x - bx, b.y - bz, px, pz), outOf(b.x + bx, b.y + bz, a.x + ax, a.y + az, px, pz), outOf(b.x - bx, b.y - bz, b.x + bx, b.y + bz, px, pz) - 0.02, outOf(a.x + ax, a.y + az, a.x - ax, a.y - az, px, pz) - 0.02) < 0
    }
    let inside = 0, asked = 0
    for (let k = 0; k < 40_000; k++) {
      const near = slot.value[k % SLOT_POINTS], px = (near?.x ?? 0) + ((k * 0.618) % 1 - 0.5) * 40, pz = (near?.y ?? 0) + ((k * 0.381966) % 1 - 0.5) * 40
      const all = slot.value.some((_, i) => i > 0 && isIn(i, px, pz))
      const line = slotLine.value, reach = slotReach.value, fx = px - line.x, fz = pz - line.y, aside = fz * line.z - fx * line.w, cell = Math.floor(Math.max(0, Math.min(SLOT_POINTS - 1, (fx * line.z + fz * line.w - reach.z) * reach.w))), span = slotSpan.value[cell]
      let some = false
      if (span && aside >= reach.x && aside <= reach.y) for (let i = span.x; i <= span.y; i++) { asked++; some ||= isIn(i, px, pz) }
      assert.equal(some, all, `${px}, ${pz}`)
      if (all) inside++
    }
    assert.ok(inside > 1000)
    assert.ok(asked / 40_000 < 8, `平均还要查 ${(asked / 40_000).toFixed(1)} 段`)
  }
})
test('合上以后，一段也不查', () => {
  const uniforms = createCityUniforms()
  sortSlot(uniforms)
  assert.ok(uniforms.slotReach.value.x > uniforms.slotReach.value.y)
})
