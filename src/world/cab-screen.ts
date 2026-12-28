import { Color, Group, Mesh, PlaneGeometry, type BufferGeometry, type Material } from 'three'
import { createSolids, roundedRect, slab } from './cab.ts'
import { createTextQuads, dialMaxKmh, digitRow, GAUGE_COLORS, needleAngle, scaleOf, setDigits, stepsOf, type GaugeMaterials, type GaugeReading, type SpeedGauge, type TextQuad } from './gauges.ts'
import type { Glyphs } from './materials.ts'

// 屏幕式速度表：车速、允许速度、目标速度和到目标点的距离。版面是自己排的示意，不照任何一种车载屏。
// 坐标和双针表相同，装在台面同一个位置。

/** 见 metro-auto.ts 的 aimOf。没有目标时为 null */
export interface ScreenAim { readonly kmh: number; readonly target: { readonly kmh: number; readonly aheadM: number } | null }
export interface ScreenReading extends GaugeReading { readonly topKmh?: number; readonly aim?: ScreenAim }

const FACE = { x: -0.009, y: -0.009, widthM: 0.318, heightM: 0.226 } as const
const RING = { x: 0.042, y: 0.004, outerM: 0.094, tickM: 0.011 } as const
const BAR = { x: -0.112, bottom: -0.1, heightM: 0.142, widthM: 0.013 } as const
/** 距离条越近越细：两头差得远，用平方根来分 */
const BAR_M = 1000
const MARKS_M = [0, 50, 200, 500, 1000] as const
const barY = (aheadM: number): number => BAR.heightM * Math.sqrt(Math.min(1, Math.max(0, aheadM) / BAR_M))
const Z = { print: 0.0004, limit: 0.0008, target: 0.0011, speed: 0.0014 } as const
const AMBER = 0xffb02e

function printOf(glyphs: Glyphs, maxKmh: number): TextQuad[] {
  const solid = glyphs.of('solid'), print = new Color(GAUGE_COLORS.print), quiet = new Color(GAUGE_COLORS.quiet), z = Z.print, steps = stepsOf(maxKmh), numberKmh = Math.max(20, steps.number)
  const at = (kmh: number, radiusM: number) => { const angle = needleAngle(kmh, maxKmh); return { x: RING.x + radiusM * Math.sin(angle), y: RING.y + radiusM * Math.cos(angle), z } }
  // 圆弧由一小段一小段拼成，刻度朝里
  const arc = Array.from({ length: 48 }, (_, i): TextQuad => { const kmh = (i + 0.5) / 48 * maxKmh; return { glyph: solid, ...at(kmh, RING.outerM), widthM: 0.0084, heightM: 0.0016, turn: needleAngle(kmh, maxKmh), color: quiet } })
  const ticks = scaleOf(maxKmh).filter((kmh) => kmh % steps.long === 0).map((kmh): TextQuad => ({ glyph: solid, ...at(kmh, RING.outerM - RING.tickM / 2), widthM: 0.0018, heightM: RING.tickM, turn: needleAngle(kmh, maxKmh), color: print }))
  const numbers = scaleOf(maxKmh).filter((kmh) => kmh % numberKmh === 0).flatMap((kmh) => {
    const { x, y } = at(kmh, RING.outerM - 0.022), letters = [...String(kmh)]
    return digitRow(glyphs, letters.length, x, y, 0.0125, print, z).map((quad, i): TextQuad => ({ ...quad, glyph: glyphs.of(`digit-${letters[i] ?? '0'}`) }))
  })
  const marks = MARKS_M.flatMap((aheadM) => {
    const y = BAR.bottom + barY(aheadM), letters = [...String(aheadM)]
    return [{ glyph: solid, x: BAR.x - 0.0105, y, z, widthM: 0.006, heightM: 0.0012, color: quiet }, ...digitRow(glyphs, letters.length, BAR.x - 0.0165 - letters.length * 0.0029, y, 0.0098, quiet, z).map((quad, i): TextQuad => ({ ...quad, glyph: glyphs.of(`digit-${letters[i] ?? '0'}`) }))]
  })
  return [
    ...arc, ...ticks, ...numbers, ...marks,
    { glyph: solid, x: BAR.x, y: BAR.bottom + BAR.heightM / 2, z, widthM: BAR.widthM, heightM: BAR.heightM, color: new Color(0x1d2629) },
    { glyph: glyphs.of('target-distance'), x: -0.127, y: 0.086, z, color: quiet },
    { glyph: glyphs.of('target-speed'), x: 0.012, y: -0.098, z, color: quiet },
    { glyph: glyphs.of('unit'), x: RING.x, y: RING.y - 0.031, z, color: quiet },
  ]
}

export function createScreenGauge(materials: GaugeMaterials, glyphs: Glyphs): SpeedGauge {
  const object = new Group(), geometries = new Set<BufferGeometry>(), solids = createSolids()
  const add = (name: string, geometry: BufferGeometry, material: Material): Mesh<BufferGeometry> => {
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    geometries.add(geometry)
    object.add(mesh)
    return mesh
  }
  const frame = roundedRect(FACE.widthM + 0.014, FACE.heightM + 0.014, 0.012)
  frame.holes.push(roundedRect(FACE.widthM - 0.004, FACE.heightM - 0.004, 0.006))
  solids.add('dark', 0x1c2225, slab(frame, 0.011, 0.002), { x: FACE.x, y: FACE.y, z: 0.007 })
  // 框和屏幕底是同一种不反光的黑，框高出来一圈
  for (const mesh of solids.build({ plastic: materials.dark, metal: materials.dark, rubber: materials.dark, dark: materials.dark })) { mesh.name = 'bezel'; geometries.add(mesh.geometry); object.add(mesh) }
  add('face', new PlaneGeometry(FACE.widthM, FACE.heightM).translate(FACE.x, FACE.y, 0), materials.dark)
  let maxKmh = dialMaxKmh(0)
  const print = add('print', createTextQuads(printOf(glyphs, maxKmh)), materials.text)
  const amber = new Color(AMBER), white = new Color(0xf6f8f4)
  const readout = add('readout', createTextQuads([
    ...digitRow(glyphs, 3, RING.x, RING.y + 0.001, 0.042, white, Z.print), ...digitRow(glyphs, 3, 0.069, -0.098, 0.02, amber, Z.print), ...digitRow(glyphs, 4, -0.127, 0.064, 0.0205, amber, Z.print),
    // 一万米以上的第五位，排在那四位左边。磁浮一站三十公里，停在 9999 会让人以为快到了
    ...digitRow(glyphs, 1, -0.1581, 0.064, 0.0205, amber, Z.print),
  ]), materials.text)
  /** 绕圆心转的一条，朝正上方画 */
  const hand = (name: string, fromM: number, toM: number, widthM: number, hex: number, z: number): Mesh => {
    const mesh = add(name, createTextQuads([{ glyph: glyphs.of('solid'), x: 0, y: (fromM + toM) / 2, z, widthM, heightM: toM - fromM, color: new Color(hex) }]), materials.text)
    mesh.position.set(RING.x, RING.y, 0)
    return mesh
  }
  const limit = hand('needle-limit', RING.outerM - 0.004, RING.outerM + 0.009, 0.005, GAUGE_COLORS.limit, Z.limit)
  const target = hand('needle-target', RING.outerM - 0.013, RING.outerM + 0.005, 0.0042, AMBER, Z.target)
  const speed = hand('needle-speed', 0.044, RING.outerM - 0.002, 0.0046, 0xf6f8f4, Z.speed)
  const bar = add('target-bar', createTextQuads([{ glyph: glyphs.of('solid'), x: 0, y: 0.5, z: Z.limit, widthM: BAR.widthM - 0.003, heightM: 1, color: amber }]), materials.text)
  bar.position.set(BAR.x, BAR.bottom, 0)

  function setDial(next: number): void {
    maxKmh = next
    geometries.delete(print.geometry)
    print.geometry.dispose()
    print.geometry = createTextQuads(printOf(glyphs, next))
    geometries.add(print.geometry)
  }
  return {
    object,
    update({ speedKmh, limitKmh, topKmh = limitKmh, aim }: ScreenReading) {
      if (dialMaxKmh(topKmh) !== maxKmh) setDial(dialMaxKmh(topKmh))
      const ahead = aim?.target ?? null
      speed.rotation.z = -needleAngle(speedKmh, maxKmh)
      limit.rotation.z = -needleAngle(limitKmh, maxKmh)
      target.visible = aim !== undefined
      // 黄条指现在该开多快，随着靠近停车点自己往下走
      target.rotation.z = -needleAngle(aim?.kmh ?? 0, maxKmh)
      bar.visible = ahead !== null && ahead.aheadM > 0
      if (ahead) bar.scale.y = Math.max(1e-4, barY(ahead.aheadM))
      setDigits(readout.geometry, glyphs, 0, 3, String(Math.round(speedKmh)))
      setDigits(readout.geometry, glyphs, 3, 3, ahead ? String(Math.round(ahead.kmh)) : '')
      const metres = ahead ? String(Math.max(0, Math.round(ahead.aheadM))) : ''
      setDigits(readout.geometry, glyphs, 6, 4, metres)
      setDigits(readout.geometry, glyphs, 10, 1, metres.slice(0, -4))
    },
    dispose() { for (const geometry of geometries) geometry.dispose() },
  }
}
