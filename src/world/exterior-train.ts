import { InstancedMesh, Matrix4, Sphere, Vector3, type BufferGeometry, type Material, type Object3D } from 'three'
import { drawFront, lampOf, type FrontCut, type FrontKind, type LampSpot } from './exterior-fronts.ts'
import type { ExteriorPath } from './exterior-path.ts'
import type { Section, TrackFrame, Vec3 } from './frame.ts'
import { finish, type Finish } from './materials.ts'
import { createPantographs, drawShoes } from './power-train.ts'
import { drawnInOf } from './rail-gauge.ts'
import { railKit } from './rail-kit.ts'
import { drawBogie, drawCooler, drawCoupling, drawDoorTrim, drawSideDisplay, drawSideLines, drawUnderfloor, type Panel } from './rail-car.ts'
import { createTrain, doorOf, skirtOf, TRAIN, type Car, type Door, type TrainLayout, type VehicleShape } from './station.ts'
import { createSurfaceMesh, type Corner, type Pen } from './track-mesh.ts'

// 车外看的整列车。车体、车门就是站台边看到的那一列，这里补上那时看不见的：前脸、车灯、右侧门窗、转向架和车顶设备。
// 前脸造型和设备位置都是中性推定，不仿任何真实涂装。

/** isTyred：胶轮车，走混凝土带和导向梁 */
export type ExteriorShape = VehicleShape & { readonly isTyred?: boolean; /** 车头是哪一类，不给就是三站任务那一种 */ readonly front?: FrontKind; readonly cut?: FrontCut; /** 收着不用的受电弓在第几节，从 1 数 */ readonly folded?: readonly number[]; /** 车头上的小号线号，只认数字 */ readonly mark?: string }
export interface PlacedCar { readonly matrix: Matrix4; readonly lengthM: number }
export interface ExteriorTrain {
  readonly objects: readonly Object3D[]
  /** 接触网供电的线才有，和车顶上收着不用的。也在 objects 里 */
  readonly pantographs: Object3D | null
  /** 左右各开多少，0 至 1。右侧只有 hasRightDoors 时才会动 */
  place(frontM: number, leftOpen: number, origin: Section, rightOpen?: number): void
  /** 由前到后，最近一次摆的位置 */
  cars(): PlacedCar[]
  dispose(): void
}

/** 漆面、玻璃和车底直接用站台边那列车的，同一列车在哪里看都是一种颜色；露天看着亮，是 exterior.ts 里的天光照出来的 */
const LOOK = {
  ...TRAIN, frame: finish(0x2b3032, 0.8), wheel: finish(0x6a6e70, 0.5),
  lamp: finish(0xfff6df, 0.4, 0, 1), tail: finish(0xd63a2e, 0.4, 0, 0.8), mask: finish(0x15191b, 0.3),
  /** 前后挡风玻璃：颜色和车窗一样，略糙一点点，着色器据此不把它当成亮着灯的车窗 */
  screen: finish(0x0d1213, 0.12),
  /** 隔着车厢看对面车门的玻璃 */
  beyond: finish(0x59666a, 0.5, 0, 0.08),
} as const
const NO_MAP = [0, 0] as const
/** 前脸伸出车体这么长。车辆包的全长比八节合计多 2.82 m，两头各分一半 */
const NOSE_M = 1.3
/** 转向架中心离车体中心、离车端至少多远，推定。轴距和轮径见 rail-car.ts */
const BOGIE = { centreM: 7.85, endM: 3.2 } as const
/** 胶轮车：每头一根轴，两只大胎；底下两对小轮夹着导向梁。都是推定 */
const TYRE = { radiusM: 0.5, widthM: 0.32, lateralM: 1.07, endM: 2.4, guideM: 0.25 } as const
/** 前脸按 3 m 宽的车画，窄车照比例收 */
const NOSE_HALF_M = 1.5

/** 磁浮车，车体由 rail-kit.ts 画 */
export const isBeamTrain = ({ isBeam }: { readonly isBeam?: true }): boolean => isBeam === true
export type LampShape = Pick<ExteriorShape, 'front' | 'widthM'> & Partial<ExteriorShape>
/** 三站任务那种前脸上的灯：内外沿、上下沿和各自伸出多少 */
const NOSE_LAMP = { x0: 0.68, x1: 1.14, y0: 1.27, y1: 1.45, out0M: 1.33, out1M: 1.34 } as const
/** 这种车的灯在哪里，已照车宽收好。光斑照这个放，不另写一份 */
export function lampSpotOf(shape: LampShape): LampSpot {
  const { front, widthM } = shape
  if (isBeamTrain(shape)) return railKit().lampOf(shape as ExteriorShape) // 有编组的就是整列车的形体
  const { x0, x1, y0, y1, out0M, out1M } = NOSE_LAMP, spot = front ? lampOf(front) : { lateralM: (x0 + x1) / 2, heightM: (y0 + y1) / 2, outM: (out0M + out1M) / 2 }
  return { ...spot, lateralM: spot.lateralM * widthM / 2 / NOSE_HALF_M }
}

type Point = Vec3
/** 四个点从正面看逆时针 */
export function panel(pen: Pen, [a, b, c, d]: readonly [Point, Point, Point, Point], face: Finish): void {
  const u = new Vector3(...c).sub(new Vector3(...a)), v = new Vector3(...d).sub(new Vector3(...b)), { x, y, z } = u.cross(v).normalize()
  const corner = (at: Point): Corner => ({ at, normal: [x, y, z], uv: NO_MAP, light: NO_MAP })
  pen(corner(a), corner(b), corner(c), corner(d), face)
}
/** 长方体，六面 */
export function block(pen: Pen, [x0, x1]: readonly [number, number], [y0, y1]: readonly [number, number], [z0, z1]: readonly [number, number], face: Finish): void {
  panel(pen, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], face)
  panel(pen, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], face)
  panel(pen, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], face)
  panel(pen, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], face)
  panel(pen, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], face)
  panel(pen, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], face)
}

/** 前脸：下半近乎直立，挡风玻璃往后仰，两侧收窄。坐标 z = 0 是车体端面，往外为负 */
function drawNose(pen: Pen, halfM: number, topM: number, lamp: Finish): void {
  /** 每层：高度、伸出多少、半宽 */
  const rows = [[0.42, 1.05, 1.22], [0.95, 1.28, 1.3], [1.72, NOSE_M, 1.32], [1.95, 1.22, 1.31], [3.05, 0.55, 1.3], [3.42, 0.2, 1.22], [topM, 0, 0.9]] as const
  const faces = [LOOK.under, LOOK.body, LOOK.teal, LOOK.screen, LOOK.mask, LOOK.roof]
  rows.slice(1).forEach(([y1, out1, w1], i) => {
    const [y0, out0, w0] = rows[i] ?? rows[0], face = faces[i] ?? LOOK.body, side = i === 3 ? LOOK.screen : face
    panel(pen, [[w0, y0, -out0], [-w0, y0, -out0], [-w1, y1, -out1], [w1, y1, -out1]], face)
    const base0 = i >= 5 ? 1.4 : halfM, base1 = i >= 4 ? 1.36 : halfM
    panel(pen, [[base0, y0, 0], [w0, y0, -out0], [w1, y1, -out1], [base1, y1, 0]], side)
    panel(pen, [[-w0, y0, -out0], [-base0, y0, 0], [-base1, y1, 0], [-w1, y1, -out1]], side)
  })
  panel(pen, [[-halfM, 0.42, 0], [halfM, 0.42, 0], [1.22, 0.42, -1.05], [-1.22, 0.42, -1.05]], LOOK.under)
  // 两组车灯嵌在深色灯罩里，中间一条雨刮
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -1.2 : 0.62, x1 = x0 + 0.58
    panel(pen, [[x1, 1.2, -1.31], [x0, 1.2, -1.31], [x0, 1.52, -1.325], [x1, 1.52, -1.325]], LOOK.mask)
    const { y0, y1, out0M, out1M } = NOSE_LAMP, [a, b] = side < 0 ? [-NOSE_LAMP.x1, -NOSE_LAMP.x0] : [NOSE_LAMP.x0, NOSE_LAMP.x1]
    panel(pen, [[b, y0, -out0M], [a, y0, -out0M], [a, y1, -out1M], [b, y1, -out1M]], lamp)
  }
  panel(pen, [[0.03, 1.98, -1.235], [-0.03, 1.98, -1.235], [0.3, 2.75, -0.765], [0.36, 2.75, -0.765]], LOOK.under)
}

function drawWheel(pen: Pen, x: number, z: number, { radiusM: r, widthM }: { readonly radiusM: number; readonly widthM: number }): void {
  const half = widthM / 2, count = 12
  const at = (k: number, side: number): Point => { const a = k / count * 2 * Math.PI; return [x + side * half, r + r * Math.sin(a), z + r * Math.cos(a)] }
  for (let k = 0; k < count; k++) panel(pen, [at(k, -1), at(k, 1), at(k + 1, 1), at(k + 1, -1)], LOOK.wheel)
  for (const side of [-1, 1]) for (let k = 0; k < count / 2 - 1; k++) {
    const a = at(k, side), b = at(k + 1, side), c = at(count - 2 - k, side), d = at(count - 1 - k, side)
    panel(pen, side > 0 ? [d, c, b, a] : [a, b, c, d], LOOK.wheel)
  }
}

function drawTyres(pen: Pen, lengthM: number): void {
  const { lateralM, endM, guideM } = TYRE
  for (const z of [endM - lengthM / 2, lengthM / 2 - endM]) {
    for (const side of [-1, 1]) {
      drawWheel(pen, side * lateralM, z, TYRE)
      for (const by of [-0.9, 0.9]) block(pen, [side * guideM - 0.07, side * guideM + 0.07], [0.01, 0.14], [z + by - 0.16, z + by + 0.16], LOOK.wheel)
    }
    block(pen, [-0.32, 0.32], [0.16, 0.34], [z - 1.2, z + 1.2], LOOK.frame)
  }
}

/** 一节车的附件，坐标与 drawCar 相同：x 向右，y 离轨面，z 往后 */
function drawDetails(pen: Pen, car: Car, doorsM: readonly number[], shape: ExteriorShape, hasRightDoors: boolean, path?: ExteriorPath): void {
  const { widthM, heightM: topM, isTyred = false } = shape, door = doorOf(shape)
  const lengthM = car.rearM - car.frontM, middleM = (car.frontM + car.rearM) / 2, halfM = widthM / 2, bogieM = Math.min(BOGIE.centreM, lengthM / 2 - BOGIE.endM)
  const put: Panel = (corners, face) => panel(pen, corners, face), doors = doorsM.map((m) => m - middleM)
  if (isTyred) drawTyres(pen, lengthM)
  else {
    for (const bogieZ of [-bogieM, bogieM]) {
      drawBogie(put, bogieZ, path ? drawnInOf(path) : 0)
      if (path?.supply === 'third-rail') drawShoes(pen, bogieZ, block, path)
    }
    drawUnderfloor(put, 2 * (bogieM - 2), halfM, skirtOf({ isTyred }))
  }
  for (const end of [-1, 1] as const) if (car.cab !== (end < 0 ? 'front' : 'rear')) drawCoupling(put, end, lengthM, halfM, shape.isSplit)
  for (const z of doors) drawDoorTrim(put, z, halfM, door)
  drawSideLines(put, doors, lengthM, halfM, door)
  const [first = 0, second = 0] = doors
  drawSideDisplay(put, (first + second) / 2, halfM)
  // 车端檐口以上原来是空的，站台上看不见；从上面看会漏出车里的灯
  for (const end of [-1, 1]) {
    const z = end * (lengthM / 2 - 0.27), across = [-halfM + 0.02, -halfM + 0.55, halfM - 0.55, halfM - 0.02], tops = [3.14, topM - 0.1, topM - 0.1, 3.14]
    across.slice(1).forEach((x1, i) => {
      const x0 = across[i] ?? x1, a: Point = [x0, 2.9, z], b: Point = [x1, 2.9, z], c: Point = [x1, tops[i + 1] ?? 3, z], d: Point = [x0, tops[i] ?? 3, z]
      panel(pen, end > 0 ? [a, b, c, d] : [b, a, d, c], LOOK.under)
    })
  }
  for (const z of [-lengthM * 0.26, lengthM * 0.26]) drawCooler(put, z, topM)
  // 右侧：原来是一条通长的窗，补上窗间墙和车门。不分侧时车门常闭，直接画死
  const x = halfM + 0.012, strip = (from: number, to: number, y0: number, y1: number, face: Finish, proudM = 0): void =>
    panel(pen, [[x + proudM, y0, to], [x + proudM, y0, from], [x + proudM, y1, from], [x + proudM, y1, to]], face)
  doors.forEach((z, i) => {
    strip(z - door.widthM / 2 - 0.55, z + door.widthM / 2 + 0.55, 1.93, 2.84, LOOK.body)
    if (hasRightDoors) {
      // 右侧车体是整面的，门洞画成亮着灯的一块，门扇在它外面滑开
      const from = z - door.widthM / 2, to = z + door.widthM / 2
      strip(from, to, door.bottomM, door.bottomM + 0.16, LOOK.floor, 0.008)
      strip(from, to, door.bottomM + 0.16, door.topM - 0.14, LOOK.inside, 0.008)
      strip(from, to, door.topM - 0.14, door.topM, LOOK.light, 0.008)
      // 透过门洞看见对面那扇门：两块玻璃、门缝，跟前一根立杆
      for (const by of [-1, 1]) strip(z + by * 0.33 - 0.2, z + by * 0.33 + 0.2, door.bottomM + 0.85, door.topM - 0.32, LOOK.beyond, 0.01)
      strip(z - 0.02, z + 0.02, door.bottomM + 0.16, door.topM - 0.14, LOOK.pole, 0.012)
    } else for (const side of [-1, 1]) {
      const from = Math.min(z, z + side * door.leafM), to = from + door.leafM
      strip(from + 0.015, to - 0.015, door.bottomM - 0.04, door.topM + 0.04, LOOK.leaf, 0.02)
      strip(from + 0.11, to - 0.11, 1.72, 2.84, LOOK.glass, 0.026)
      strip(from + 0.015, to - 0.015, 1.5, 1.555, LOOK.teal, 0.026)
    }
    if (i > 0) return
    // 车端到第一扇门之间没有窗
    strip(-lengthM / 2 + 0.3, z - door.widthM / 2, 1.93, 2.84, LOOK.body)
    const last = doors.at(-1) ?? z
    strip(last + door.widthM / 2, lengthM / 2 - 0.3, 1.93, 2.84, LOOK.body)
  })
  if (car.cab !== null) drawCabEnd(pen, car.cab, lengthM, shape)
}
/** 车头或车尾那一头的前脸，车灯照朝向分白、红。z = 0 在车中 */
export function drawCabEnd(pen: Pen, end: 'front' | 'rear', lengthM: number, { widthM, heightM: topM, front, mark, cut }: Pick<ExteriorShape, 'widthM' | 'heightM' | 'front' | 'mark' | 'cut'>): void {
  const halfM = widthM / 2, isFront = end === 'front', narrow = halfM / NOSE_HALF_M, nose: Pen = (a, b, c, d, face) => {
    const turned = ({ at: [ownX, py, pz], normal: [nx, ny, nz], uv, light }: Corner, px = ownX * narrow): Corner =>
      isFront ? { at: [px, py, pz - lengthM / 2], normal: [nx, ny, nz], uv, light } : { at: [-px, py, lengthM / 2 - pz], normal: [-nx, ny, -nz], uv, light }
    pen(turned(a), turned(b), turned(c), turned(d), face)
  }
  const lamp = isFront ? LOOK.lamp : LOOK.tail
  if (front) drawFront((corners, face) => panel(nose, corners, face), front, { halfM: NOSE_HALF_M, topM, mark, cut }, { ...LOOK, lamp })
  else drawNose(nose, NOSE_HALF_M, topM, lamp)
}

/** 右侧门扇离车身外皮，要在门洞那一块的外面 */
const RIGHT_LEAF_M = 0.045
/** 右侧会动的门：借左侧门扇的形体，转半圈装到右边 */
function createRightDoors(layout: TrainLayout, widthM: number, door: Door, leaf: BufferGeometry, material: Material) {
  const mesh = new InstancedMesh(leaf, material, layout.doors.length * 2), turn = new Matrix4().makeRotationY(Math.PI), shift = new Matrix4()
  mesh.name = 'doors-right'
  mesh.frustumCulled = false
  const spots = layout.doors.flatMap((m) => { const index = layout.cars.findIndex(({ frontM, rearM }) => m > frontM && m < rearM), car = layout.cars[index]; return car ? [{ index, z: m - (car.frontM + car.rearM) / 2 }] : [] })
  return {
    mesh,
    place(cars: readonly PlacedCar[], open: number): void {
      const slideM = door.widthM / 4 + door.slideM * Math.max(0, Math.min(1, open))
      spots.forEach(({ index, z }, i) => [-1, 1].forEach((by, j) => {
        const car = cars[index]
        if (car) mesh.setMatrixAt(i * 2 + j, shift.makeTranslation(widthM / 2 + RIGHT_LEAF_M, 0, z + by * slideM).multiply(turn).premultiply(car.matrix))
      }))
      mesh.instanceMatrix.needsUpdate = true
    },
  }
}

const DETAIL_QUADS = 640
/** hasRightDoors：右侧的门也会开。只有全网驾驶用。path 说明怎么供电，不给就不画受电弓和集电靴 */
export function createExteriorTrain(frame: TrackFrame, vehicle: ExteriorShape, material: Material, hasRightDoors = false, path?: ExteriorPath): ExteriorTrain {
  const kit = isBeamTrain(vehicle) ? railKit() : null, train = createTrain({ frame, vehicle, material, ...(kit && { draw: kit.drawCar }) }), { layout } = train, here = { x: 0, y: 0, z: 0 } as Section
  const kindOf = ({ cab }: Car) => cab ?? 'middle', kinds = [...new Set(layout.cars.map(kindOf))]
  const details = kinds.map((kind) => {
    const cars = layout.cars.flatMap((car, index) => (kindOf(car) === kind ? [{ car, index }] : [])), [first] = cars
    if (!first) throw new Error('编组是空的')
    const surface = createSurfaceMesh(DETAIL_QUADS, material), doors = layout.doors.filter((m) => m > first.car.frontM && m < first.car.rearM)
    surface.refill(here, new Sphere(), (pen) => (kit ? kit.drawDetails(pen, first.car, vehicle) : drawDetails(pen, first.car, doors, vehicle, hasRightDoors, path)))
    const mesh = new InstancedMesh(surface.mesh.geometry, material, cars.length)
    mesh.frustumCulled = false
    return { mesh, cars }
  })
  const pantographs = path?.supply === 'catenary' ? createPantographs(path, layout, vehicle.heightM, material) : path && vehicle.folded ? createPantographs(path, layout, vehicle.heightM, material, vehicle.folded.map((nth) => nth - 1)) : null
  const placed: PlacedCar[] = layout.cars.map(({ frontM, rearM }) => ({ matrix: new Matrix4(), lengthM: rearM - frontM }))
  const leaf = train.objects.find(({ name }) => name === 'doors'), right = hasRightDoors && leaf instanceof InstancedMesh ? createRightDoors(layout, vehicle.widthM, doorOf(vehicle), (leaf as InstancedMesh<BufferGeometry>).geometry, material) : null
  return {
    objects: [...train.objects, ...details.map(({ mesh }) => mesh), ...(right ? [right.mesh] : []), ...(pantographs ? [pantographs.mesh] : [])],
    pantographs: pantographs?.mesh ?? null,
    place(frontM, leftOpen, origin, rightOpen = 0) {
      train.place(frontM, leftOpen, origin)
      train.eachCar(frontM, origin, (index, matrix) => placed[index]?.matrix.copy(matrix))
      right?.place(placed, rightOpen)
      pantographs?.place(placed, frontM)
      for (const { mesh, cars } of details) {
        cars.forEach(({ index }, i) => { const spot = placed[index]; if (spot) mesh.setMatrixAt(i, spot.matrix) })
        mesh.instanceMatrix.needsUpdate = true
      }
    },
    cars: () => placed,
    dispose() {
      pantographs?.dispose()
      right?.mesh.dispose() // 形体是左侧门扇的，由 train 释放
      train.dispose()
      for (const { mesh } of details) {
        mesh.geometry.dispose()
        mesh.dispose()
      }
    },
  }
}
