import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Sphere, Vector3, type Material } from 'three'
import type { DoorSide } from '../line/metro-doors.ts'
import type { CityUniforms } from './city-material.ts'
import { createLampHalos, type HaloTrain } from './exterior-halos.ts'
import { SIGHT_M, TROUGH, type ExteriorPath } from './exterior-path.ts'
import { block, drawCabEnd, panel, type ExteriorShape, type PlacedCar } from './exterior-train.ts'
import type { Section } from './frame.ts'
import { DOOR, layoutTrain, skirtOf, TRAIN } from './station.ts'
import { createSurfaceMesh, type Corner, type Pen } from './track-mesh.ts'

// 路上别的车：对向来车和前车。形体比自己那列简单，一种车一次绘制：前脸、门扇和车身在同一份形体里，
// 每节车带四个数，说明要哪一头的前脸、门开多少、画出几分。位置全由外面给的里程和轨道算出，不记状态。

/** 同时最多画几趟 */
export const MOST_OTHERS = 3
/** 再远只剩一两个像素，不画 */
const SEEN_M = 1200
/** 眼睛在洞里时，洞口外面只看得到这么远 */
const SEEN_BURIED_M = 450
/** 对向的车进洞以后，车厢中间比洞口还低这么多就看不见了 */
const HIDDEN_M = SIGHT_M
/** 两条线的轨道贴得这么近才算同一股，离开这么远就照它自己的走 */
const SAME_TRACK_M = { fromM: 3, toM: 6 } as const

export interface OtherTrain {
  /** 同一种车给同一个字，形体只搭一次 */
  readonly fleet: string
  readonly shape: ExteriorShape
  /** ahead 在自己这股轨道上；opposite 在对向轨道上；beside 是共用对向轨道的另一条线 */
  readonly way: 'ahead' | 'opposite' | 'beside'
  /** 车头在它自己那条交路上的里程 */
  readonly frontM: number
  readonly speedMs: number
  readonly door: number
  readonly doorSide: DoorSide | null
  /** 画出几分 */
  readonly shown: number
}
/** 正在错车：share 是耳朵边上有几分，side 是在哪一边，sinceM 是对方车头过去多远 */
export interface Passing { readonly share: number; readonly side: -1 | 1; readonly sinceM: number; readonly lengthM: number; readonly speedMs: number }
export interface OthersMoment {
  readonly trains: readonly OtherTrain[]
  readonly frontM: number
  readonly origin: Section
  /** 自己这股轨道画到哪里 */
  readonly toM: number
  /** 夜里或在洞里，灯才晃眼；减少闪烁时收小 */
  readonly glare: number
  readonly isDark: boolean
}
export interface OtherTrains {
  readonly group: Group
  update(moment: OthersMoment): void
  passing(): Passing | null
  /** 最近一次画出来的，测试看 */
  shown(): readonly { readonly train: OtherTrain; readonly cars: readonly PlacedCar[] }[]
  dispose(): void
}

// ---- 形体 ----

const PART = { body: 0, front: 1, rear: 2, leaf: 3 } as const
const QUADS = 420

/** 一节车，坐标和 exterior-train.ts 一样。u 记着是哪一部分，着色器照它挪 */
function drawOther(pen: Pen, lengthM: number, doors: readonly number[], shape: ExteriorShape): void {
  const tagged = (part: number): Pen => (a, b, c, d, face) => { const own = (corner: Corner): Corner => ({ ...corner, uv: [part, 0] }); pen(own(a), own(b), own(c), own(d), face) }
  const body = tagged(PART.body), half = shape.widthM / 2, z0 = 0.12 - lengthM / 2, z1 = lengthM / 2 - 0.12, skirtM = skirtOf(shape), top = shape.heightM
  /** 侧面一块，由前到后、由下到上，朝外 */
  const wall = (to: Pen, side: -1 | 1, from: number, till: number, y0: number, y1: number, face: Parameters<Pen>[4], proudM = 0): void => {
    const x = side * (half + proudM)
    if (side > 0) panel(to, [[x, y0, till], [x, y0, from], [x, y1, from], [x, y1, till]], face)
    else panel(to, [[x, y0, from], [x, y0, till], [x, y1, till], [x, y1, from]], face)
  }
  for (const side of [-1, 1] as const) {
    for (const [y0, y1, face] of [[skirtM, 1.5, TRAIN.body], [1.5, 1.555, TRAIN.teal], [1.555, 1.95, TRAIN.body], [1.95, 2.82, TRAIN.glass], [2.82, 3.12, TRAIN.body]] as const) wall(body, side, z0, z1, y0, y1, face)
    wall(body, side, z0, (doors[0] ?? z1) - DOOR.widthM / 2, 1.95, 2.82, TRAIN.body, 0.004)
    wall(body, side, (doors.at(-1) ?? z0) + DOOR.widthM / 2, z1, 1.95, 2.82, TRAIN.body, 0.004)
    doors.forEach((z) => {
      wall(body, side, z - DOOR.widthM / 2 - 0.5, z + DOOR.widthM / 2 + 0.5, 1.95, 2.82, TRAIN.body, 0.008)
      wall(body, side, z - DOOR.widthM / 2, z + DOOR.widthM / 2, DOOR.bottomM, DOOR.topM, TRAIN.inside, 0.014)
      for (const by of [-1, 1] as const) {
        const leaf = tagged(PART.leaf + (side > 0 ? 2 : 0) + (by > 0 ? 1 : 0)), from = Math.min(z, z + by * DOOR.leafM), to = from + DOOR.leafM
        wall(leaf, side, from + 0.012, to - 0.012, DOOR.bottomM - 0.04, DOOR.topM + 0.04, TRAIN.leaf, 0.03)
        wall(leaf, side, from + 0.012, to - 0.012, 1.5, 1.555, TRAIN.teal, 0.034)
        wall(leaf, side, from + 0.11, to - 0.11, 1.72, 2.84, TRAIN.glass, 0.034)
      }
    })
  }
  const roof = [[-half, 3.12], [-half + 0.14, 3.46], [-half + 0.55, top - 0.09], [half - 0.55, top - 0.09], [half - 0.14, 3.46], [half, 3.12]] as const
  roof.slice(1).forEach(([x1, y1], i) => { const [x0, y0] = roof[i] ?? roof[0]; panel(body, [[x0, y0, z1], [x1, y1, z1], [x1, y1, z0], [x0, y0, z0]], i === 0 || i === 4 ? TRAIN.body : TRAIN.roof) })
  for (const z of [-lengthM * 0.26, lengthM * 0.26]) block(body, [-0.75, 0.75], [top - 0.1, top + 0.16], [z - 1.6, z + 1.6], TRAIN.roof)
  for (const [z, isBack] of [[z0, false], [z1, true]] as const) {
    const a = [half, skirtM, z] as const, b = [-half, skirtM, z] as const, c = [-half, 3.3, z] as const, d = [half, 3.3, z] as const
    panel(body, isBack ? [b, a, d, c] : [a, b, c, d], TRAIN.under)
  }
  block(body, [-half + 0.25, half - 0.25], [skirtM - 0.4, skirtM + 0.02], [-lengthM / 2 + 6.2, lengthM / 2 - 6.2], TRAIN.under)
  block(body, [-half + 0.4, half - 0.4], [0.9, 3.2], [-lengthM / 2 - 0.13, z0], TRAIN.under) // 风挡只画前面一半，后面一半是后一节的
  for (const by of [-1, 1]) {
    const z = by * (lengthM / 2 - 3.6)
    for (const side of [-1, 1]) block(body, [side * 0.92 - 0.13, side * 0.92 + 0.13], [0.03, 0.82], [z - 1.55, z + 1.55], TRAIN.under)
  }
  drawCabEnd(tagged(PART.front), 'front', lengthM, shape)
  drawCabEnd(tagged(PART.rear), 'rear', lengthM, shape)
}

/** 车体材质在顶点里多做的一步：收起用不着的前脸，挪开门扇。exterior.ts 拼进去 */
export const OTHER_VERTEX = {
  head: 'attribute vec4 car; varying float vShown;',
  body: `vShown = car.w; if (uv.x > ${PART.leaf - 0.5}) at.z += (mod(uv.x, 2.0) < 0.5 ? 1.0 : -1.0) * ${DOOR.slideM.toFixed(2)} * (uv.x < ${PART.leaf + 1.5} ? car.y : car.z);
        else if (uv.x > 0.5 && abs(uv.x - car.x) > 0.5) at.xyz = vec3(0.0);`,
} as const
/** 出现、撤掉时一点一点地画，不透明的车不用另排次序 */
export const OTHER_FRAGMENT = { head: 'varying float vShown;', body: 'if (vShown < 1.0 && fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) > vShown) discard;' } as const

interface Fleet { readonly mesh: InstancedMesh; readonly car: InstancedBufferAttribute; readonly cars: readonly { readonly frontM: number; readonly rearM: number; readonly cab: 'front' | 'rear' | null }[]; readonly baseM: number }

function createFleet(shape: ExteriorShape, material: Material): Fleet {
  const { cars, doors } = layoutTrain(shape), base = cars.find(({ cab }) => cab === null) ?? cars[0]
  if (!base) throw new Error('编组是空的')
  const baseM = base.rearM - base.frontM, middleM = (base.frontM + base.rearM) / 2, surface = createSurfaceMesh(QUADS, material)
  surface.refill({ x: 0, y: 0, z: 0 } as Section, new Sphere(), (pen) => drawOther(pen, baseM, doors.filter((m) => m > base.frontM && m < base.rearM).map((m) => m - middleM), shape))
  const mesh = new InstancedMesh(surface.mesh.geometry, material, cars.length * MOST_OTHERS), car = new InstancedBufferAttribute(new Float32Array(cars.length * MOST_OTHERS * 4), 4)
  mesh.geometry.setAttribute('car', car)
  mesh.name = 'other-trains'
  mesh.frustumCulled = false
  return { mesh, car, cars, baseM }
}

// ---- 摆放 ----

const smooth = (from: number, to: number, value: number): number => { const t = Math.max(0, Math.min(1, (value - from) / (to - from))); return t * t * (3 - 2 * t) }

/** 车身某一点压在哪里 */
function spotOf(path: ExteriorPath, way: OtherTrain['way'], m: number, nearM: number): Section | null {
  const { mate, beside } = path
  if (way === 'ahead') return m >= path.frame.fromM && m <= path.frame.toM ? path.frame.at(m) : null
  if (!mate) return null
  if (way === 'opposite') return mate.trainAt(m, nearM)
  if (!beside) return null
  const own = beside.frame.at(m)
  let there = beside.thereOf(m), at = mate.trainAt(there, nearM)
  for (let i = 0; i < 3 && at; i++) { there += (own.x - at.x) * Math.sin(at.heading) - (own.z - at.z) * Math.cos(at.heading); at = mate.trainAt(there, nearM) }
  if (!at) return own
  const apart = smooth(SAME_TRACK_M.fromM, SAME_TRACK_M.toM, Math.hypot(own.x - at.x, own.z - at.z)), mix = (a: number, b: number) => a + (b - a) * apart
  return { ...at, x: mix(at.x, own.x), y: mix(at.y, own.y), z: mix(at.z, own.z) }
}

export function createOtherTrains(path: ExteriorPath, material: Material, uniforms: CityUniforms): OtherTrains {
  const group = new Group(), fleets = new Map<string, Fleet>(), halos = createLampHalos(uniforms, { widthM: 3 }, MOST_OTHERS)
  const matrix = new Matrix4(), right = new Vector3(), up = new Vector3(), back = new Vector3(), { mate, groundY, frame } = path
  let last: { readonly train: OtherTrain; readonly cars: readonly PlacedCar[] }[] = [], passing: Passing | null = null
  group.add(halos.mesh)
  const fleetOf = ({ fleet, shape }: OtherTrain): Fleet => {
    const known = fleets.get(fleet)
    if (known) return known
    const made = createFleet(shape, material)
    fleets.set(fleet, made)
    group.add(made.mesh)
    return made
  }
  /** 自己的耳朵在对方车头和车尾之间几分。两股道离得远就听不到 */
  function passOf(train: OtherTrain, frontM: number, lengthM: number): Passing | null {
    if (train.way === 'ahead' || !mate) return null
    const there = train.way === 'beside' ? path.beside?.thereOf(train.frontM) ?? 0 : train.frontM, headM = mate.ownOf(there, frontM), earM = frontM - 2
    if (headM === null) return null
    const offM = mate.offsetAt(earM), sinceM = earM - headM, share = offM === null ? 0 : (1 - smooth(6, 20, Math.abs(offM))) * smooth(-14, 6, sinceM) * (1 - smooth(lengthM - 6, lengthM + 14, sinceM))
    return share > 0 ? { share, side: (offM ?? -1) < 0 ? -1 : 1, sinceM, lengthM, speedMs: train.speedMs } : null
  }

  return {
    group,
    update({ trains, frontM, origin, toM, glare, isDark }) {
      const eye = frame.at(frontM), isBuried = groundY - eye.y > TROUGH.deepM, used = new Map<Fleet, number>(), lit: HaloTrain[] = []
      last = []
      passing = null
      const near = trains.flatMap((train) => {
        const head = train.shown > 0 ? spotOf(path, train.way, train.frontM, frontM) : null, awayM = head ? Math.hypot(head.x - eye.x, head.z - eye.z) : Infinity
        return awayM < (isBuried && train.way !== 'ahead' ? SEEN_BURIED_M : SEEN_M) ? [{ train, awayM }] : []
      }).sort((a, b) => a.awayM - b.awayM)
      for (const { train } of near) {
        if (last.length >= MOST_OTHERS) break
        const fleet = fleetOf(train), placed: PlacedCar[] = [], from = used.get(fleet) ?? 0
        let n = from, first: PlacedCar | null = null, rear: PlacedCar | null = null
        for (const { frontM: a, rearM: b, cab } of fleet.cars) {
          const head = spotOf(path, train.way, train.frontM - a, frontM), tail = spotOf(path, train.way, train.frontM - b, frontM)
          if (!head || !tail) continue
          const downM = groundY - (head.y + tail.y) / 2
          // 对向的洞是另外一根管子；自己这根只画到 toM
          if (train.way === 'ahead' ? downM > TROUGH.deepM && train.frontM - b > toM : downM > HIDDEN_M) continue
          back.set(tail.x - head.x, tail.y - head.y, tail.z - head.z)
          const longM = back.length()
          if (longM < 1) continue
          back.divideScalar(longM)
          right.set(back.z, 0, -back.x).normalize()
          up.crossVectors(back, right)
          matrix.makeBasis(right, up, back).setPosition((head.x + tail.x) / 2 - origin.x, (head.y + tail.y) / 2 - origin.y, (head.z + tail.z) / 2 - origin.z)
          const car = { matrix: matrix.clone(), lengthM: b - a }
          placed.push(car)
          if (cab === 'front') first ??= car
          if (cab === 'rear') rear = car
          back.set(1, 1, (b - a) / fleet.baseM)
          fleet.mesh.setMatrixAt(n, matrix.scale(back))
          fleet.car.setXYZW(n, cab === 'front' ? PART.front : cab === 'rear' ? PART.rear : 0, train.doorSide === 'right' ? 0 : train.door, train.doorSide === 'left' ? 0 : train.door, train.shown)
          n++
        }
        if (placed.length === 0) continue
        used.set(fleet, n)
        last.push({ train, cars: placed })
        if (train.shown === 1 && first && rear) lit.push({ front: first, rear, vehicle: train.shape })
        passing ??= passOf(train, frontM, fleet.cars.at(-1)?.rearM ?? 0)
      }
      for (const fleet of fleets.values()) {
        fleet.mesh.count = used.get(fleet) ?? 0
        fleet.mesh.visible = fleet.mesh.count > 0
        if (fleet.mesh.visible) fleet.mesh.instanceMatrix.needsUpdate = fleet.car.needsUpdate = true
      }
      halos.placeAll(lit, isDark ? glare : 0, isDark ? 5 : 2)
    },
    passing: () => passing,
    shown: () => last,
    dispose() {
      halos.dispose()
      for (const { mesh } of fleets.values()) { mesh.geometry.dispose(); mesh.dispose() }
    },
  }
}
