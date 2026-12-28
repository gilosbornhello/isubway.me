import { InstancedMesh, Matrix4, Sphere, Vector3, type Material } from 'three'
import type { ExteriorPath } from './exterior-path.ts'
import type { PlacedCar } from './exterior-train.ts'
import type { Section, Vec3 } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { contactHeightAt, THIRD_RAIL, thirdRailAt, TOP_RAIL } from './power-draw.ts'
import { drawnInOf } from './rail-gauge.ts'
import type { TrainLayout } from './station.ts'
import { createSurfaceMesh, type Corner, type Pen } from './track-mesh.ts'

// 车上看得见的受流装置：接触网线路的受电弓，第三轨线路的集电靴。造型和尺寸是中性示意。

const LOOK = { arm: finish(0x8b9496, 0.5), strip: finish(0x2a2d2e, 0.6), base: finish(0x50585a, 0.7), shoe: finish(0x34393a, 0.6), holder: finish(0xb5774a, 0.7) } as const
const NO_MAP = [0, 0] as const

/**
 * 哪几节车顶上有受电弓，从车头数，0 起。
 * 8 节照阿尔斯通公布的 1 号线编组 Tc-Mp-M=Mp-M=M-Mp-Tc，4 节、6 节照车型条目的 Tc-Mp-…-Mp-Tc，7 节照 08C02、08C03 条目，在第 2、6 节。
 */
const PANTOGRAPH_CARS: Readonly<Record<number, readonly number[]>> = { 4: [1, 2], 6: [1, 4], 7: [1, 5], 8: [1, 3, 6] }
export const pantographCars = (cars: number): readonly number[] => PANTOGRAPH_CARS[cars] ?? [Math.min(1, cars - 1)]

type Block = (pen: Pen, x: readonly [number, number], y: readonly [number, number], z: readonly [number, number], face: Finish) => void
/** 一个转向架两侧各一只集电靴，贴着第三轨的底面，或压在顶面上。坐标同整节车：x 向右，y 离轨面，z 往后 */
export function drawShoes(pen: Pen, bogieZ: number, block: Block, path: ExteriorPath): void {
  const lateralM = thirdRailAt(path), { contactM } = THIRD_RAIL, inM = drawnInOf(path)
  for (const side of [-1, 1]) {
    const across = (from: number, to: number) => [Math.min(side * from, side * to), Math.max(side * from, side * to)] as const
    if (path.isTopContact) {
      // 托架在防护板内侧就停住，只有一块薄靴从板和轨之间伸进去，压在轨顶
      const { contactM: topM, boardHalfM } = TOP_RAIL, inner = lateralM - boardHalfM - 0.03
      block(pen, across(1.08 - inM, inner), [topM + 0.02, 0.46], [bogieZ - 0.24, bogieZ + 0.24], LOOK.holder)
      block(pen, across(inner - 0.04, lateralM + 0.045), [topM + 0.002, topM + 0.03], [bogieZ - 0.13, bogieZ + 0.13], LOOK.shoe)
      continue
    }
    block(pen, across(1.08 - inM, 1.22 - inM), [contactM - 0.03, 0.46], [bogieZ - 0.24, bogieZ + 0.24], LOOK.holder)
    block(pen, across(1.2 - inM, lateralM + 0.05), [contactM - 0.045, contactM - 0.005], [bogieZ - 0.13, bogieZ + 0.13], LOOK.shoe)
  }
}

/** 斜着的方杆，高度按 0 至 1 记，摆的时候拉到接触线那么高 */
function rod(pen: Pen, a: Vec3, b: Vec3, halfX: number, halfY: number, face: Finish): void {
  const ring = ([x, y, z]: Vec3): readonly [Vec3, Vec3, Vec3, Vec3] => [[x - halfX, y + halfY, z], [x + halfX, y + halfY, z], [x + halfX, y - halfY, z], [x - halfX, y - halfY, z]]
  const from = ring(a), to = ring(b), normals = [[0, 1, 0], [1, 0, 0], [0, -1, 0], [-1, 0, 0]] as const
  normals.forEach((normal, i) => {
    const j = (i + 1) % 4, p = from[i], q = from[j], r = to[j], s = to[i], corner = (at: Vec3): Corner => ({ at, normal, uv: NO_MAP, light: NO_MAP })
    if (p && q && r && s) pen(corner(p), corner(q), corner(r), corner(s), face)
  })
}
/** 单臂受电弓：底架、下臂、上臂、弓头两条滑板。车顶为 0，滑板顶为 1 */
function drawPantograph(pen: Pen): void {
  for (const z of [-0.7, 0.7]) rod(pen, [-0.62, 0.06, z], [-0.62, 0.06, z + 0.09], 0.05, 0.06, LOOK.base)
  for (const x of [-0.55, 0.55]) rod(pen, [x, 0.08, -0.75], [x, 0.08, 0.75], 0.04, 0.05, LOOK.base)
  for (const z of [-0.72, 0.68]) for (let x = -0.45; x < 0.5; x += 0.3) rod(pen, [x, 0.08, z], [x, 0.08, z + 0.07], 0.15, 0.04, LOOK.base)
  for (const x of [-0.12, 0.12]) rod(pen, [x, 0.1, 0.65], [x * 0.6, 0.52, -0.62], 0.035, 0.035, LOOK.arm)
  for (const x of [-0.1, 0.1]) rod(pen, [x * 0.6, 0.52, -0.62], [x * 3, 0.92, 0.12], 0.025, 0.03, LOOK.arm)
  for (const z of [-0.06, 0.24]) {
    for (let x = -0.4; x < 0.5; x += 0.4) rod(pen, [x, 0.95, z], [x, 0.95, z + 0.06], 0.2, 0.05, LOOK.strip)
    for (const side of [-1, 1]) rod(pen, [side * 0.7, 0.86, z], [side * 0.7, 0.86, z + 0.05], 0.1, 0.05, LOOK.arm)
  }
}

/** 收着时弓头离车顶多高，推定 */
const FOLDED_M = 0.32
const PANTOGRAPH_QUADS = 128
export interface Pantographs { readonly mesh: InstancedMesh; place(cars: readonly PlacedCar[], frontM: number): void; dispose(): void }
/** 全列共用一份形体，一次画完。弓头总是顶着接触线，洞里低、露天高 */
export function createPantographs(path: ExteriorPath, layout: TrainLayout, roofM: number, material: Material, folded?: readonly number[]): Pantographs {
  const surface = createSurfaceMesh(PANTOGRAPH_QUADS, material), own = folded ?? pantographCars(layout.cars.length), mesh = new InstancedMesh(surface.mesh.geometry, material, own.length)
  surface.refill({ x: 0, y: 0, z: 0 } as Section, new Sphere(), drawPantograph)
  mesh.name = folded ? 'folded-pantographs' : 'pantographs'
  mesh.frustumCulled = false
  const lift = new Matrix4(), size = new Vector3()
  return {
    mesh,
    place(cars, frontM) {
      own.forEach((index, i) => {
        const car = cars[index], at = layout.cars[index]
        if (!car || !at) return
        const wireM = folded ? roofM + FOLDED_M : contactHeightAt(path, frontM - (at.frontM + at.rearM) / 2)
        mesh.setMatrixAt(i, lift.makeTranslation(0, roofM, 0).scale(size.set(1, wireM - roofM, 1)).premultiply(car.matrix))
      })
      mesh.instanceMatrix.needsUpdate = true
    },
    dispose() {
      mesh.geometry.dispose()
      mesh.dispose()
    },
  }
}
