import { AddEquation, BufferAttribute, BufferGeometry, Color, CustomBlending, Mesh, MeshBasicMaterial, Object3D, OneFactor, SpotLight, ZeroFactor } from 'three'
import type { Area, CabRoom } from './cab.ts'
import { readingLampOf, WING_Y } from './cab-parts-room.ts'

// 天黑和进洞以后的灯：按钮护圈和手柄槽的背光、表前台面上的一点反光、右前方的阅读灯。
// 只跟外面有多亮走，没有时间，所以不会闪。露天的白天只留表罩玻璃上两道淡淡的反光。

type Rgb = readonly [number, number, number]
type Point = readonly [x: number, y: number, z: number]
const rgb = (hex: number, strength: number): Rgb => { const { r, g, b } = new Color(hex); return [r * strength, g * strength, b * strength] }
const COOL = 0xbfe3da, WARM = 0xffdfae
const BLACK: Rgb = [0, 0, 0]

/** 收集发光的面，每个顶点自己有颜色，黑的就是不加 */
function createGlowPen() {
  const at: number[] = [], color: number[] = []
  const face = (points: readonly Point[], tints: readonly Rgb[]): void => { for (const i of [0, 1, 2, 0, 2, 3]) { at.push(...points[i] ?? []); color.push(...tints[i] ?? BLACK) } }
  return {
    face,
    count: (): number => color.length,
    /** 椭圆的一摊光，中间亮，边上没有。place 把 -1..1 的位置放到空间里 */
    pool(tint: Rgb, place: (a: number, b: number) => Point): void {
      const rings = [0, 0.35, 0.65, 1], sides = 16, level = (r: number): Rgb => { const k = (1 - r * r) ** 2; return [tint[0] * k, tint[1] * k, tint[2] * k] }
      for (let ring = 1; ring < rings.length; ring++) for (let i = 0; i < sides; i++) {
        const [from = 0, to = 0] = [rings[ring - 1], rings[ring]], a = i / sides * 2 * Math.PI, b = (i + 1) / sides * 2 * Math.PI
        face([place(Math.cos(a) * from, Math.sin(a) * from), place(Math.cos(a) * to, Math.sin(a) * to), place(Math.cos(b) * to, Math.sin(b) * to), place(Math.cos(b) * from, Math.sin(b) * from)], [level(from), level(to), level(to), level(from)])
      }
    },
    /** 台面上一圈细细的光：里边亮，往外 fadeM 淡掉 */
    ring({ x, y, widthM, heightM }: Area, z: number, fadeM: number, tint: Rgb): void {
      const w = widthM / 2, h = heightM / 2, inner: readonly Point[] = [[x - w, y - h, z], [x + w, y - h, z], [x + w, y + h, z], [x - w, y + h, z]]
      const outer = inner.map(([px, py]): Point => [px + Math.sign(px - x) * fadeM, py + Math.sign(py - y) * fadeM, z])
      for (let i = 0; i < 4; i++) { const k = (i + 1) % 4, a = inner[i], b = outer[i], c = outer[k], d = inner[k]; if (a && b && c && d) face([a, b, c, d], [tint, BLACK, BLACK, tint]) }
    },
    build(): BufferGeometry { return new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(at), 3)).setAttribute('color', new BufferAttribute(new Float32Array(color), 3)) },
  }
}

export interface CabGlow {
  /** 装在台面上，跟着台面走。灯光和表罩的反光合在一张网格里 */
  readonly desk: Mesh<BufferGeometry>
  /** 阅读灯的灯口，和一盏真照着记录夹的灯 */
  readonly room: readonly Object3D[]
  /** 0 白天露天，1 夜里或洞里 */
  set(dark: number): void
  dispose(): void
}
/** 阅读灯多亮，推定，按观感取：看得清纸，不抢仪表 */
const LAMP_CD = 1.5

/** wells 是有背光的按钮，slot 是手柄槽。没有台翼的车头没有阅读灯 */
export function createCabGlow(room: CabRoom, wells: readonly Area[], slot: Area): CabGlow {
  // 只加颜色，不动透明度那一路：台面的字靠它当记号，见 materials.ts 的 CRISP
  const material = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor })
  const deskMaterial = material.clone(), desk = createGlowPen(), z = 0.0036
  for (const well of wells) desk.ring(well, z, 0.0055, rgb(COOL, 0.2))
  desk.ring(slot, 0.0073, 0.007, rgb(COOL, 0.16))
  // 表的光落在它下面的台身和两侧铝板的边上
  desk.pool(rgb(COOL, 0.045), (a, b) => [-0.009 + a * 0.2, -0.134 + b * 0.02, z])
  const lit = desk.count()
  // 表罩玻璃：两道斜的反光，一宽一窄，不管天黑天亮都在
  for (const [fromM, wideM, strength] of [[-0.075, 0.07, 0.026], [0.012, 0.024, 0.018]] as const) {
    const sheen = rgb(0xcfe0e6, strength), middleM = fromM + wideM / 2, at = (x: number, y: number): Point => [x + y * 0.42, y, 0.0195]
    // 中间亮，两边和下头都淡到没有
    for (const edgeM of [fromM, fromM + wideM]) desk.face([at(middleM, -0.07), at(edgeM, -0.07), at(edgeM, 0.07), at(middleM, 0.07)], [BLACK, BLACK, BLACK, sheen])
  }
  const deskMesh = new Mesh<BufferGeometry>(desk.build(), deskMaterial), tint = deskMesh.geometry.getAttribute('color'), full = Float32Array.from(tint.array)
  let shown = 1
  deskMesh.name = 'desk-glow'
  const parts: Object3D[] = [], { from, to } = readingLampOf(room), hasLamp = !room.build, light = new SpotLight(WARM, 0, 2.4, 0.3, 0.75, 1.6)
  if (hasLamp) {
    const lens = createGlowPen()
    lens.pool(rgb(WARM, 0.9), (a, b) => [from.x + 0.02 + a * 0.021, from.y - 0.05, from.z + b * 0.021])
    lens.pool(rgb(WARM, 0.035), (a, b) => [to.x + a * 0.2, WING_Y + 0.0012, to.z + b * 0.2])
    const mesh = new Mesh<BufferGeometry>(lens.build(), material)
    mesh.name = 'lamp-glow'
    light.position.set(from.x, from.y - 0.05, from.z)
    light.target.position.set(to.x, to.y, to.z)
    parts.push(mesh, light, light.target)
  }
  return {
    desk: deskMesh, room: parts,
    set(dark) {
      material.color.setScalar(dark)
      light.intensity = LAMP_CD * dark
      for (const mesh of parts) if (mesh instanceof Mesh) mesh.visible = dark > 0.01
      if (dark === shown) return
      shown = dark
      for (let i = 0; i < lit; i++) tint.array[i] = (full[i] ?? 0) * dark
      tint.needsUpdate = true
    },
    dispose() { material.dispose(); deskMaterial.dispose(); light.dispose() },
  }
}
