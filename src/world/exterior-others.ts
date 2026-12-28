import { Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Sphere, Vector3, type Material } from 'three'
import { isShanghai } from '../line/city-facts.ts'
import type { DoorSide } from '../line/metro-doors.ts'
import type { CityUniforms } from './city-material.ts'
import { createLampHalos, type HaloTrain } from './exterior-halos.ts'
import { isMateClear, SIGHT_M, TROUGH, type ExteriorPath } from './exterior-path.ts'
import { block, drawCabEnd, isBeamTrain, panel, type ExteriorShape, type PlacedCar } from './exterior-train.ts'
import type { Section } from './frame.ts'
import { railKit } from './rail-kit.ts'
import { MATE_CELL_M } from './rail-mate.ts'
import { doorOf, layoutTrain, skirtOf, TRAIN, type Car } from './station.ts'
import { createSurfaceMesh, type Corner, type Pen } from './track-mesh.ts'

// 路上别的车：对向来车和前车。形体比自己那列简单，一种车一次绘制：前脸、门扇和车身在同一份形体里，
// 每节车带四个数，说明要哪一头的前脸、两侧的门各滑开几米、画出几分。位置全由外面给的里程和轨道算出。
// 只记一件事：眼前这趟对向的车出不出现。刚看得见时定下，开出视线以前不改，车才不会在镜头里凭空冒出来、不见。

/** 同时最多画几趟 */
export const MOST_OTHERS = 3
/** 再远只剩一两个像素，不画 */
const SEEN_M = 1200
/** 眼睛在洞里时，洞口外面只看得到这么远 */
const SEEN_BURIED_M = 450
/** 对向的车从看得见到开出视线，前后这么远以内的轨道都要好好的，才让它出现。比看得见的再多一列车长 */
const CLEAR_M = 200
/** 自己每走这么远，重看一次前后的轨道 */
const CLEAR_EVERY_M = 48
/** 对向的车进洞以后，车厢中间比洞口还低这么多就看不见了 */
const HIDDEN_M = SIGHT_M
/** 两条线的轨道贴得这么近才算同一股，离开这么远就照它自己的走 */
const SAME_TRACK_M = { fromM: 3, toM: 6 } as const

export interface OtherTrain {
  /** 哪一趟车，同一趟一直是同一个字。给了，对向轨道有毛病的地方才整趟不出现 */
  readonly id?: string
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
const QUADS = 420, BEAM_QUADS = 640

const leafOf = (side: -1 | 1, by: -1 | 1): number => PART.leaf + (side > 0 ? 2 : 0) + (by > 0 ? 1 : 0)
/** 同一份形体摆成头一节、最后一节时，前后各挪多少 */
type Shift = readonly [front: number, rear: number]
/** 一节车，坐标和 exterior-train.ts 一样。u 记着是哪一部分，v 和 m 记着摆成头尾两节时挪多少，着色器照它挪：每扇门照 shifts，车端往里收 insetM */
function drawOther(pen: Pen, base: Car, doors: readonly number[], shape: ExteriorShape, shifts: readonly Shift[], insetM: number): void {
  const lengthM = base.rearM - base.frontM, door = doorOf(shape), endM = lengthM / 2 - 0.5, tagged = (part: number, [front, rear]: Shift = [0, 0]): Pen => (a, b, c, d, face) => {
    const isNose = part === PART.front || part === PART.rear, own = (corner: Corner): Corner => {
      const [, , z] = corner.at, isEnd = Math.abs(z) > endM
      return { ...corner, uv: [part, isNose || z < -endM ? insetM : isEnd ? 0 : front], m: isNose || z > endM ? -insetM : isEnd ? 0 : rear }
    }
    pen(own(a), own(b), own(c), own(d), face)
  }
  if (isBeamTrain(shape)) { railKit().drawOther({ body: tagged(PART.body), front: tagged(PART.front), rear: tagged(PART.rear), leaf: (side, by) => tagged(leafOf(side, by)) }, base, shape); return }
  const body = tagged(PART.body), half = shape.widthM / 2, z0 = 0.12 - lengthM / 2, z1 = lengthM / 2 - 0.12, skirtM = skirtOf(shape), top = shape.heightM
  /** 侧面一块，由前到后、由下到上，朝外 */
  const wall = (to: Pen, side: -1 | 1, from: number, till: number, y0: number, y1: number, face: Parameters<Pen>[4], proudM = 0): void => {
    const x = side * (half + proudM)
    if (side > 0) panel(to, [[x, y0, till], [x, y0, from], [x, y1, from], [x, y1, till]], face)
    else panel(to, [[x, y0, from], [x, y0, till], [x, y1, till], [x, y1, from]], face)
  }
  for (const side of [-1, 1] as const) {
    for (const [y0, y1, face] of [[skirtM, 1.5, TRAIN.body], [1.5, 1.555, TRAIN.teal], [1.555, 1.95, TRAIN.body], [1.95, 2.82, TRAIN.glass], [2.82, 3.12, TRAIN.body]] as const) wall(body, side, z0, z1, y0, y1, face)
    wall(tagged(PART.body, shifts[0]), side, z0, (doors[0] ?? z1) - door.widthM / 2, 1.95, 2.82, TRAIN.body, 0.004)
    wall(tagged(PART.body, shifts.at(-1)), side, (doors.at(-1) ?? z0) + door.widthM / 2, z1, 1.95, 2.82, TRAIN.body, 0.004)
    doors.forEach((z, i) => {
      const body = tagged(PART.body, shifts[i])
      wall(body, side, z - door.widthM / 2 - 0.5, z + door.widthM / 2 + 0.5, 1.95, 2.82, TRAIN.body, 0.008)
      wall(body, side, z - door.widthM / 2, z + door.widthM / 2, door.bottomM, door.topM, TRAIN.inside, 0.014)
      for (const by of [-1, 1] as const) {
        const leaf = tagged(leafOf(side, by), shifts[i]), from = Math.min(z, z + by * door.leafM), to = from + door.leafM
        wall(leaf, side, from + 0.012, to - 0.012, door.bottomM - 0.04, door.topM + 0.04, TRAIN.leaf, 0.03)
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
  if (!shape.isSplit) block(body, [-half + 0.4, half - 0.4], [0.9, 3.2], [-lengthM / 2 - 0.13, z0], TRAIN.under) // 风挡只画前面一半，后面一半是后一节的
  for (const by of [-1, 1]) {
    const z = by * (lengthM / 2 - 3.6)
    for (const side of [-1, 1]) block(body, [side * 0.92 - 0.13, side * 0.92 + 0.13], [0.03, 0.82], [z - 1.55, z + 1.55], TRAIN.under)
  }
  drawCabEnd(tagged(PART.front), 'front', lengthM, shape)
  drawCabEnd(tagged(PART.rear), 'rear', lengthM, shape)
}

/** 车体材质在顶点里多做的一步：收起用不着的前脸，挪开门扇。exterior.ts 拼进去 */
export const OTHER_VERTEX = {
  head: 'attribute vec4 car; attribute float chainM; varying float vShown;',
  body: `vShown = car.w; if (uv.x > ${PART.leaf - 0.5}) at.z += (mod(uv.x, 2.0) < 0.5 ? 1.0 : -1.0) * (uv.x < ${PART.leaf + 1.5} ? car.y : car.z);
        else if (uv.x > 0.5 && abs(uv.x - car.x) > 0.5) at.xyz = vec3(0.0);
        at.z += car.x > 1.5 ? chainM : car.x > 0.5 ? uv.y : 0.0;`,
} as const
/** 出现、撤掉时一点一点地画，不透明的车不用另排次序 */
export const OTHER_FRAGMENT = { head: 'varying float vShown;', body: 'if (vShown < 1.0 && fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) > vShown) discard;' } as const

interface Fleet { readonly mesh: InstancedMesh; readonly car: InstancedBufferAttribute; readonly cars: readonly { readonly frontM: number; readonly rearM: number; readonly cab: 'front' | 'rear' | null; /** 形体从头到尾多长，正中离这节车的正中多远 */ readonly longM: number; readonly offM: number }[]; readonly slideM: number }

function createFleet(shape: ExteriorShape, material: Material): Fleet {
  const { cars, doors, bodyFrontM } = layoutTrain(shape), { carPitchM } = shape, base = cars.find(({ cab }) => cab === null) ?? cars[0]
  if (!base) throw new Error('编组是空的')
  // 门照固定间隔排的车，头尾两节和中间的一样摆，只把车端往里收；别的车整节对正，门各自挪到位。
  // 别的城市还没有画站台门，头尾两节照旧借中间那节的门位，一处也不挪
  const baseM = base.rearM - base.frontM, surface = createSurfaceMesh(isBeamTrain(shape) ? BEAM_QUADS : QUADS, material), spots = cars.map((car, i) => {
    const middleM = (car.frontM + car.rearM) / 2, offM = carPitchM ? (i + 0.5) * carPitchM - middleM : 0, longM = carPitchM ? car.rearM - car.frontM : baseM, scale = (car.rearM - car.frontM) / longM
    return { ...car, longM, offM, doors: doors.filter((m) => m > car.frontM && m < car.rearM).map((m) => (m - middleM) / scale - offM) }
  }), doorsOf = (car = base): readonly number[] => spots.find(({ frontM }) => frontM === car.frontM)?.doors ?? [], own = doorsOf(), front = doorsOf(cars[0]), rear = doorsOf(cars.at(-1))
  surface.refill({ x: 0, y: 0, z: 0 } as Section, new Sphere(), (pen) => drawOther(pen, base, own, shape, isShanghai() ? own.map((m, i) => [(front[i] ?? m) - m, (rear[i] ?? m) - m]) : [], carPitchM ? bodyFrontM : 0))
  const mesh = new InstancedMesh(surface.mesh.geometry, material, cars.length * MOST_OTHERS), car = new InstancedBufferAttribute(new Float32Array(cars.length * MOST_OTHERS * 4), 4)
  mesh.geometry.setAttribute('car', car)
  mesh.name = 'other-trains'
  mesh.frustumCulled = false
  return { mesh, car, cars: spots, slideM: doorOf(shape).slideM }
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

/**
 * 对向的一节车在洞口方箱里露出哪一段，从车头数的几分之几到几分之几。整节照旧是 null，全在箱子后面是空的一段。
 * 箱子后头它自己的洞不画，车也就收在那面墙上，像开进洞里，不会从自己的洞壁里穿出来。
 */
function shownOf({ mate, beside, frame, groundY }: ExteriorPath, way: OtherTrain['way'], headM: number, tailM: number, nearM: number): readonly [number, number] | null {
  if (way === 'ahead' || !mate) return null
  const ownOf = (m: number) => mate.ownOf(way === 'beside' ? beside?.thereOf(m) ?? 0 : m, nearM), a = ownOf(headM), b = ownOf(tailM)
  if (a === null || b === null || Math.abs(b - a) < 1) return null
  const isGone = (m: number): boolean => { const bore = mate.boreAt(m); return bore === 'alone' || (bore === 'room' && groundY - frame.at(m).y > HIDDEN_M) }
  const lowM = Math.min(a, b), highM = Math.max(a, b)
  let fromM = Infinity, toM = -Infinity, isWhole = true
  for (let m = lowM; m < highM; m = (Math.floor(m / MATE_CELL_M + 1e-6) + 1) * MATE_CELL_M) {
    const endM = Math.min(highM, (Math.floor(m / MATE_CELL_M + 1e-6) + 1) * MATE_CELL_M)
    if (isGone((m + endM) / 2)) { isWhole = false; continue }
    fromM = Math.min(fromM, m)
    toM = Math.max(toM, endM)
  }
  if (isWhole) return null
  if (fromM >= toM) return [0, 0]
  const share = (m: number) => (m - a) / (b - a)
  return a < b ? [share(fromM), share(toM)] : [share(toM), share(fromM)]
}
/** 从方箱开进去的一节，埋得再深也还看得见 */
const isInBox = ({ mate }: ExteriorPath, way: OtherTrain['way'], m: number | null): boolean => { const bore = way === 'ahead' || m === null ? null : mate?.boreAt(m); return bore === 'box' || bore === 'mouth' }

export function createOtherTrains(path: ExteriorPath, material: Material, uniforms: CityUniforms): OtherTrains {
  const group = new Group(), fleets = new Map<string, Fleet>(), halos = createLampHalos(uniforms, { widthM: 3 }, MOST_OTHERS)
  const matrix = new Matrix4(), shift = new Matrix4(), right = new Vector3(), up = new Vector3(), back = new Vector3(), { mate, groundY, frame } = path
  /** 看得见的对向车，出不出现 */
  const allowed = new Map<string, boolean>()
  let clear: { readonly atM: number; readonly seenM: number; readonly isClear: boolean } | null = null
  const isClearAt = (frontM: number, seenM: number): boolean => {
    const atM = Math.round(frontM / CLEAR_EVERY_M) * CLEAR_EVERY_M, reachM = seenM + CLEAR_M
    if (clear?.atM !== atM || clear.seenM !== seenM) clear = { atM, seenM, isClear: isMateClear(path, atM - reachM, atM + reachM) }
    return clear.isClear
  }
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

  /** 车身某一点换成本线的里程 */
  const middleOf = ({ way, frontM: headM }: OtherTrain, behindM: number, nearM: number): number | null => mate?.ownOf(way === 'beside' ? path.beside?.thereOf(headM - behindM) ?? 0 : headM - behindM, nearM) ?? null

  return {
    group,
    update({ trains, frontM, origin, toM, glare, isDark }) {
      const eye = frame.at(frontM), isBuried = groundY - eye.y > TROUGH.deepM, used = new Map<Fleet, number>(), lit: HaloTrain[] = []
      last = []
      passing = null
      const inSight = trains.flatMap((train) => {
        const head = train.shown > 0 ? spotOf(path, train.way, train.frontM, frontM) : null, awayM = head ? Math.hypot(head.x - eye.x, head.z - eye.z) : Infinity
        return awayM < (isBuried && train.way !== 'ahead' ? SEEN_BURIED_M : SEEN_M) ? [{ train, awayM }] : []
      }), ids = new Set(inSight.map(({ train }) => train.id))
      for (const id of allowed.keys()) if (!ids.has(id)) allowed.delete(id)
      const near = inSight.filter(({ train: { id, way } }) => {
        if (way === 'ahead' || id === undefined) return true
        const isAllowed = allowed.get(id) ?? isClearAt(frontM, isBuried ? SEEN_BURIED_M : SEEN_M)
        allowed.set(id, isAllowed)
        return isAllowed
      }).sort((a, b) => a.awayM - b.awayM)
      for (const { train } of near) {
        if (last.length >= MOST_OTHERS) break
        const fleet = fleetOf(train), placed: PlacedCar[] = [], from = used.get(fleet) ?? 0
        let n = from, first: PlacedCar | null = null, rear: PlacedCar | null = null
        for (const { frontM: a, rearM: b, cab, longM: fullM, offM } of fleet.cars) {
          const nose = spotOf(path, train.way, train.frontM - a, frontM), end = spotOf(path, train.way, train.frontM - b, frontM)
          if (!nose || !end) continue
          const [t0, t1] = shownOf(path, train.way, train.frontM - a, train.frontM - b, frontM) ?? [0, 1], cutAt = (t: number) => ({ x: nose.x + (end.x - nose.x) * t, y: nose.y + (end.y - nose.y) * t, z: nose.z + (end.z - nose.z) * t }), head = cutAt(t0), tail = cutAt(t1)
          const downM = groundY - (head.y + tail.y) / 2
          // 对向的洞是另外一根管子；自己这根只画到 toM
          if (train.way === 'ahead' ? downM > TROUGH.deepM && train.frontM - b > toM : downM > HIDDEN_M && !isInBox(path, train.way, middleOf(train, (a + b) / 2, frontM))) continue
          back.set(tail.x - head.x, tail.y - head.y, tail.z - head.z)
          const longM = back.length()
          if (longM < 1) continue
          back.divideScalar(longM)
          right.set(back.z, 0, -back.x).normalize()
          up.crossVectors(back, right)
          matrix.makeBasis(right, up, back).setPosition((head.x + tail.x) / 2 - origin.x, (head.y + tail.y) / 2 - origin.y, (head.z + tail.z) / 2 - origin.z)
          const car = { matrix: matrix.clone(), lengthM: (b - a) * (t1 - t0) }
          placed.push(car)
          if (cab === 'front') first ??= car
          if (cab === 'rear') rear = car
          back.set(1, 1, car.lengthM / fullM)
          fleet.mesh.setMatrixAt(n, matrix.scale(back).multiply(shift.makeTranslation(0, 0, offM)))
          fleet.car.setXYZW(n, cab === 'front' ? PART.front : cab === 'rear' ? PART.rear : 0, train.doorSide === 'right' ? 0 : train.door * fleet.slideM, train.doorSide === 'left' ? 0 : train.door * fleet.slideM, train.shown)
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
