import { BufferAttribute, BufferGeometry, CircleGeometry, Color, ExtrudeGeometry, Group, LatheGeometry, Mesh, Shape, Vector2, type Material, type Object3D } from 'three'
import type { Glyph, Glyphs } from './materials.ts'

// 双针速度表，见 docs/02 第 11.4 节。红色外针是允许速度，黄色内针是实际速度。
// 坐标：表心为原点，y 朝上，z 朝司机，单位 m。角度直接由读数算出，不缓动。

export const GAUGE = { maxKmh: 90, sweepDeg: 240, faceM: 0.112, outerM: 0.124 } as const
/** 每隔多少一条刻度、一条长刻度、一个数。磁浮的表到 450，照地铁那样每 5 一条就糊成一片 */
export const stepsOf = (maxKmh: number): { readonly tick: number; readonly long: number; readonly number: number } => (maxKmh > 180 ? { tick: 10, long: 50, number: 50 } : { tick: 5, long: 10, number: maxKmh < 100 ? 10 : 20 })
/** 刻度，0 在左下，顺时针到右下 */
export const scaleOf = (maxKmh: number): number[] => { const { tick } = stepsOf(maxKmh); return Array.from({ length: maxKmh / tick + 1 }, (_, i) => i * tick) }
export const SCALE_KMH = scaleOf(GAUGE.maxKmh)
/** 上限到 80 的车用原来的表，更快的换大刻度，红针不会顶到头。180 给 160 的市域车，450 给磁浮 */
export const dialMaxKmh = (limitKmh: number): number => (limitKmh <= 80 ? GAUGE.maxKmh : limitKmh <= 100 ? 120 : limitKmh < 140 ? 140 : limitKmh < 180 ? 180 : 450)
/** 会出现的速度码，见 docs/01 第 4.1 节 */
export const CODES_KMH = [0, 20, 30, 45, 55, 65, 80] as const

/** 从正上方起顺时针，弧度 */
export function needleAngle(kmh: number, maxKmh: number = GAUGE.maxKmh): number {
  if (Number.isNaN(kmh)) throw new RangeError('速度不是数')
  return (Math.min(maxKmh, Math.max(0, kmh)) / maxKmh - 0.5) * GAUGE.sweepDeg * Math.PI / 180
}

// ---- 印在面板上的字：一块一个字格，都取自同一张图集，一次画完 ----

export interface TextQuad {
  readonly glyph: Glyph
  readonly x: number; readonly y: number; readonly z?: number
  /** 不给就用字格自己的大小 */
  readonly widthM?: number; readonly heightM?: number
  /** 顺时针转多少，弧度 */
  readonly turn?: number
  readonly color?: Color
}
const WHITE = new Color(0xffffff)
/** 左上、左下、右下、右上 */
const CORNERS = [[-0.5, 0.5], [-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]] as const

export function createTextQuads(quads: readonly TextQuad[]): BufferGeometry {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = []
  quads.forEach(({ glyph, x, y, z = 0, widthM = glyph.widthM, heightM = glyph.heightM, turn = 0, color = WHITE }, i) => {
    const cos = Math.cos(turn), sin = Math.sin(turn)
    for (const [a, b] of CORNERS) {
      positions.push(x + a * widthM * cos + b * heightM * sin, y + b * heightM * cos - a * widthM * sin, z)
      normals.push(0, 0, 1)
      colors.push(color.r, color.g, color.b)
    }
    indices.push(...[0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner))
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normals), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(quads.length * 8), 2))
  geometry.setIndex(indices)
  quads.forEach(({ glyph }, i) => setGlyph(geometry, i, glyph))
  return geometry
}

/** 换第 index 块上的字。没变就不重传 */
export function setGlyph(geometry: BufferGeometry, index: number, { u0, v0, u1, v1 }: Glyph): void {
  const { uv } = geometry.attributes, at = index * 4
  if (!(uv instanceof BufferAttribute) || (uv.getX(at) === Math.fround(u0) && uv.getY(at) === Math.fround(v0))) return
  for (const [corner, [u, v]] of ([[u0, v0], [u0, v1], [u1, v1], [u1, v0]] as const).entries()) uv.setXY(at + corner, u, v)
  uv.needsUpdate = true
}

/** 把字符串右对齐写进从 from 起的 length 格 */
export function setDigits(geometry: BufferGeometry, glyphs: Glyphs, from: number, length: number, value: string): void {
  const words = value.padStart(length, ' ').slice(-length)
  for (let i = 0; i < length; i++) {
    const letter = words[i] ?? ' '
    setGlyph(geometry, from + i, glyphs.of(letter === ' ' ? 'blank' : `digit-${letter}`))
  }
}

/** 一排等距的字格，centreX 是正中 */
export function digitRow(glyphs: Glyphs, length: number, centreX: number, y: number, heightM: number, color: Color, z = 0): TextQuad[] {
  const { widthM, heightM: fullM } = glyphs.of('digit-0'), width = widthM * heightM / fullM
  return Array.from({ length }, (_, i) => ({ glyph: glyphs.of('blank'), x: centreX + (i - (length - 1) / 2) * width, y, z, widthM: width, heightM, color }))
}

// ---- 表 ----

export interface GaugeMaterials {
  readonly metal: Material
  /** 不反光的深色盘面 */
  readonly dark: Material
  /** 图集上的字，带顶点颜色 */
  readonly text: Material
  readonly lens: Material
  /** 不给时用 text，几何测试不需要区分 */
  readonly limit?: Material
  readonly speed?: Material
}
/** topKmh 是这列车的车速上限，定表盘量程；不给就按 limitKmh */
export interface GaugeReading { readonly speedKmh: number; readonly limitKmh: number; readonly topKmh?: number }
export interface SpeedGauge {
  readonly object: Object3D
  update(reading: GaugeReading): void
  /** 只放几何体，材质是共用的 */
  dispose(): void
}

export const GAUGE_COLORS = { limit: 0xff4a36, speed: 0xffd43c, print: 0xe9ece6, quiet: 0x9aa39f, steel: 0xc3cacb } as const
/** 刻度占的半径。红针压在刻度外沿，黄针和数字在里面 */
const TICK = { outerM: 0.101, longM: 0.014, shortM: 0.009 } as const
const LIMIT = { fromM: 0.0755, toM: 0.1035, halfWidthM: 0.0075 } as const
const SPEED = { tailM: -0.02, toM: 0.0735, halfWidthM: 0.0042 } as const
/** 180 的表上，160 正好横在红针尖里面，数字往里收一点才不被盖住 */
const NUMBER = { radiusM: 0.0655, fastRadiusM: 0.0605, heightM: 0.0155 } as const
/** 两针离盘面都很近：斜着看时，离得越远指得越偏 */
const Z = { print: 0.0004, limit: 0.0009, speed: 0.0021, lens: 0.0135 } as const
const NEEDLE_THICK_M = 0.0011

/** 表圈断面，从盘面边缘往外：内斜面、顶面、圆倒角、外壁 */
const BEZEL: readonly (readonly [radiusM: number, z: number])[] = [
  [0.1105, 0.001], [0.1115, 0.0145], [0.1135, 0.0175], [0.1155, 0.0186], [0.1185, 0.0186], [0.1212, 0.0174], [0.1232, 0.0148], [GAUGE.outerM, 0.011], [GAUGE.outerM, -0.004],
]

/** 绕 z 轴的旋转体，本色钢。断面从上往下、从里往外给，正面才朝外 */
function turned(section: readonly (readonly [radiusM: number, z: number])[], segments: number): BufferGeometry {
  const geometry = new LatheGeometry(section.map(([radius, z]) => new Vector2(radius, -z)), segments).rotateX(-Math.PI / 2)
  const { r, g, b } = new Color(GAUGE_COLORS.steel), count = geometry.attributes.position?.count ?? 0
  return geometry.setAttribute('color', new BufferAttribute(new Float32Array(Array.from({ length: count }, () => [r, g, b]).flat()), 3))
}

function createNeedle(outline: readonly (readonly [number, number])[], z: number): BufferGeometry {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)))
  return new ExtrudeGeometry(shape, { depth: NEEDLE_THICK_M, bevelEnabled: false }).translate(0, 0, z)
}

export function createSpeedGauge(materials: GaugeMaterials, glyphs: Glyphs): SpeedGauge {
  const object = new Group(), geometries: BufferGeometry[] = []
  const add = (name: string, geometry: BufferGeometry, material: Material): Mesh => {
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    geometries.push(geometry)
    object.add(mesh)
    return mesh
  }
  add('face', new CircleGeometry(GAUGE.faceM, 72), materials.dark)
  add('bezel', turned(BEZEL, 96), materials.metal)
  let maxKmh: number = GAUGE.maxKmh
  const print = add('print', createTextQuads(printOf(glyphs, maxKmh)), materials.text), readout = add('readout', createTextQuads(readoutOf(glyphs, maxKmh)), materials.text)
  /** 换刻度：旧的字和刻度当场放掉 */
  function setDial(next: number): void {
    maxKmh = next
    for (const [mesh, quads] of [[print, printOf(glyphs, next)], [readout, readoutOf(glyphs, next)]] as const) {
      geometries.splice(geometries.indexOf(mesh.geometry), 1)
      mesh.geometry.dispose()
      mesh.geometry = createTextQuads(quads)
      geometries.push(mesh.geometry)
    }
  }
  const limit = add('needle-limit', createNeedle([[-LIMIT.halfWidthM, LIMIT.fromM], [LIMIT.halfWidthM, LIMIT.fromM], [0.0006, LIMIT.toM], [-0.0006, LIMIT.toM]], Z.limit), materials.limit ?? materials.text)
  const speed = add('needle-speed', createNeedle([[-SPEED.halfWidthM, SPEED.tailM], [SPEED.halfWidthM, SPEED.tailM], [0.0007, SPEED.toM], [-0.0007, SPEED.toM]], Z.speed), materials.speed ?? materials.text)
  add('hub', turned([[0, 0.0072], [0.0105, 0.0065], [0.0125, 0.0045], [0.0125, 0.0005]], 32), materials.metal)
  add('lens', new CircleGeometry(0.1112, 72).translate(0, 0, Z.lens), materials.lens).renderOrder = 2

  return {
    object,
    update({ speedKmh, limitKmh, topKmh = limitKmh }) {
      if (dialMaxKmh(topKmh) !== maxKmh) setDial(dialMaxKmh(topKmh))
      const count = digitsOf(maxKmh)
      speed.rotation.z = -needleAngle(speedKmh, maxKmh)
      limit.rotation.z = -needleAngle(limitKmh, maxKmh)
      setDigits(readout.geometry, glyphs, 0, count, String(Math.round(speedKmh)))
      setDigits(readout.geometry, glyphs, count, count, String(limitKmh))
    },
    dispose() { for (const geometry of geometries) geometry.dispose() },
  }
}

/** 表盘下方的两个读数：到 90 的表两位数，更大的三位数，字小一点 */
const digitsOf = (maxKmh: number): number => (maxKmh < 100 ? 2 : 3)
function readoutOf(glyphs: Glyphs, maxKmh: number): TextQuad[] {
  const count = digitsOf(maxKmh), [x, y, heightM] = count === 2 ? [0.0215, -0.0505, 0.026] : [0.0245, -0.0525, 0.022]
  return [...digitRow(glyphs, count, -x, y, heightM, new Color(GAUGE_COLORS.speed), Z.print), ...digitRow(glyphs, count, x, y, heightM, new Color(GAUGE_COLORS.limit), Z.print)]
}

/** 盘面上不动的东西。刻度排在最前面 */
function printOf(glyphs: Glyphs, maxKmh: number): TextQuad[] {
  const solid = glyphs.of('solid'), print = new Color(GAUGE_COLORS.print), quiet = new Color(GAUGE_COLORS.quiet), steps = stepsOf(maxKmh)
  const needleAt = (kmh: number) => needleAngle(kmh, maxKmh)
  const at = (kmh: number, radius: number) => ({ x: radius * Math.sin(needleAt(kmh)), y: radius * Math.cos(needleAt(kmh)), z: Z.print })
  const ticks = scaleOf(maxKmh).map((kmh): TextQuad => {
    const lengthM = kmh % steps.long ? TICK.shortM : TICK.longM
    return { glyph: solid, ...at(kmh, TICK.outerM - lengthM / 2), widthM: kmh % steps.long ? 0.0014 : 0.0024, heightM: lengthM, turn: needleAt(kmh), color: print }
  })
  const numbers = scaleOf(maxKmh).filter((kmh) => kmh % steps.number === 0).flatMap((kmh) => {
    const centre = at(kmh, maxKmh > 140 ? NUMBER.fastRadiusM : NUMBER.radiusM), letters = [...String(kmh)]
    return digitRow(glyphs, letters.length, centre.x, centre.y, NUMBER.heightM, print, Z.print).map((quad, i): TextQuad => ({ ...quad, glyph: glyphs.of(`digit-${letters[i] ?? '0'}`) }))
  })
  return [
    ...ticks, ...numbers,
    { glyph: glyphs.of('unit'), x: -0.0215, y: -0.0735, z: Z.print, color: quiet },
    { glyph: glyphs.of('limit'), x: 0.0215, y: -0.0735, z: Z.print, color: quiet },
    { glyph: solid, x: 0, y: -0.056, z: Z.print, widthM: 0.0008, heightM: 0.036, color: quiet },
  ]
}
