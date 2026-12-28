import type * as TrainPens from './exterior-train.ts'
import type { LampSpot } from './exterior-fronts.ts'
import type * as Frames from './frame.ts'
import type { BeamSwitch } from './exterior-path.ts'
import type { Range, TrackFrame } from './frame.ts'
import type * as Materials from './materials.ts'
import type { Finish } from './materials.ts'
import type { BeamPart, BeamSize, OtherPens, RailKit } from './rail-kit.ts'
import type * as Rails from './rail-view.ts'
import type * as Stations from './station.ts'
import type { Car, VehicleShape } from './station.ts'
import type * as Meshes from './track-mesh.ts'
import type { Pen, Shape } from './track-mesh.ts'

// 磁浮近景：T 形导轨梁、支柱、弯曲式道岔，和抱住梁的车体。只在选了磁浮以后下载。
// 尺寸由资料传进来；断面的倒角、支柱的样子和颜色是示意，不仿真车的涂装和标志。
// 公共的画法由调用的一方递进来，这里只引用类型：直接引用的话，打包工具会为这一个文件把公共脚本切碎，全站多下载三四 KB。

export type KitTools = Pick<typeof TrainPens, 'block' | 'panel'> & Pick<typeof Frames, 'ticks'> & Pick<typeof Materials, 'finish'> & Pick<typeof Rails, 'banded' | 'lay' | 'railFinish'>
  & Pick<typeof Stations, 'doorOf' | 'layoutTrain' | 'TRAIN'> & Pick<typeof Meshes, 'drawCap'>
type Point = readonly [number, number, number]

export function createMaglevKit(size: BeamSize, { block, panel, ticks, finish, banded, lay, railFinish, doorOf, layoutTrain, TRAIN, drawCap }: KitTools): RailKit {
  const LOOK = {
    top: railFinish(0xc6cbc7, 0.8, 'cast'), side: finish(0x7d888b, 0.45, 0), stator: finish(0x2c3133, 0.7), web: railFinish(0xb4bab6, 0.85, 'cast'), pier: railFinish(0xb0b6b3, 0.85, 'cast'), cap: finish(0xbfc5c1, 0.8),
    seam: finish(0x90979a, 0.8), steel: finish(0x87969b, 0.4), carriage: finish(0x4b565a, 0.6), slab: railFinish(0xa9aea9, 0.9, 'cast'),
    body: TRAIN.body, line: TRAIN.teal, dark: TRAIN.under, roof: TRAIN.roof, glass: TRAIN.glass, screen: finish(0x0d1213, 0.12), lamp: finish(0xfff6df, 0.4, 0, 1), tail: finish(0xd63a2e, 0.4, 0, 0.8),
  } as const
  const FINE = { behindM: 60, aheadM: 120 } as const, OUTSIDE = { behindM: 95, aheadM: 95 } as const
  /** 支柱：顶上横梁多厚、比梁宽出多少，柱身半宽，沿线多长。示意 */
  const PIER = { capM: 1.1, spreadM: 0.35, halfM: 0.9, alongM: 0.9, footM: 0.3 } as const
  /** 接缝只有几厘米宽，再远就闪 */
  const SEAM_M = 60
  /** 两根梁离得比这远，各立各的支柱。示意 */
  const PAIR_M = 9
  /** 贴着地走时，梁底下垫一条矮墩 */
  const LOW_M = 1.2

  /** 从上面看顺着走：梁顶、右侧面、翼缘底、腹板、梁底，再从左边上来 */
  const beamOf = ({ topHalfM: w, flangeM: t, depthM: d, webHalfM: b }: BeamSize): Shape => {
    const kneeM = t + (w - b) * 0.45
    return [[-w, 0, -w], [w, 0, w], [w, -t], [b, -Math.min(kneeM, d * 0.7)], [b, -d], [-b, -d], [-b, -Math.min(kneeM, d * 0.7)], [-w, -t], [-w, 0]]
  }
  const FACES: readonly Finish[] = [LOOK.top, LOOK.side, LOOK.stator, LOOK.web, LOOK.web, LOOK.web, LOOK.stator, LOOK.side]

  function kitOf(): RailKit {
    const outline = beamOf(size), { topHalfM: w, depthM: d, webHalfM: b, spanM } = size
    const isSteel = (all: readonly Range[], m: number): boolean => all.some(({ fromM, toM }) => m > fromM && m < toM)

    function drawSpan(pen: Pen, frame: TrackFrame, range: Range, view: BeamPart['view'], faces: readonly Finish[]): void {
      const { near, far } = banded(range, view, FINE, OUTSIDE)
      if (near) lay(pen, frame, near, [], { stepM: 6, tileM: 1, outline, finishes: faces })
      for (const part of far) lay(pen, frame, part, [], { stepM: 12, tileM: 1, outline, finishes: faces })
      if (!near) return
      // 每跨之间一道缝，两边的长定子和导向面跟着断开
      for (const m of ticks(near, spanM)) if (!view || Math.abs(m - view.atM) < SEAM_M) if (m + 0.12 < near.toM) lay(pen, frame, { fromM: m, toM: m + 0.1 }, [], { stepM: 6, outline: [[-w, 0.015], [w, 0.015], [w + 0.015, -size.flangeM]], finishes: [LOOK.seam, LOOK.stator] })
    }

    function drawPier(pen: Pen, frame: TrackFrame, m: number, [l, r]: readonly [number, number], footM: number, isNear: boolean): void {
      const whole = { fromM: m - PIER.alongM, toM: m + PIER.alongM }, middle = (l + r) / 2, topM = -d, low = topM - PIER.capM, half = PIER.halfM
      if (footM > low) { // 梁底离地很近，只垫一块
        lay(pen, frame, whole, [], { stepM: 6, tileM: 1, outline: [[l, footM], [l, topM], [r, topM], [r, footM]], finishes: [LOOK.cap] })
        for (const isAway of [false, true]) drawCap(pen, frame, isAway ? whole.toM : whole.fromM, [[l, footM], [r, footM]], [[l, topM], [r, topM]], LOOK.cap, { isAway })
        return
      }
      lay(pen, frame, whole, [], { stepM: 6, tileM: 1, outline: [[middle - half, footM], [middle - half, low], [l, topM - 0.5], [l, topM], [r, topM], [r, topM - 0.5], [middle + half, low], [middle + half, footM]], finishes: [LOOK.pier, LOOK.cap, LOOK.cap, LOOK.cap, LOOK.cap, LOOK.cap, LOOK.pier] })
      for (const isAway of [false, true]) {
        const at = isAway ? whole.toM : whole.fromM
        drawCap(pen, frame, at, [[middle - half, footM], [middle + half, footM]], [[middle - half, low], [middle + half, low]], LOOK.pier, { isAway })
        drawCap(pen, frame, at, [[l, topM - 0.5], [middle - half, low], [middle + half, low], [r, topM - 0.5]], [[l, topM], [middle - half, topM], [middle + half, topM], [r, topM]], LOOK.cap, { isAway })
      }
      if (isNear) lay(pen, frame, { fromM: whole.fromM - 0.4, toM: whole.toM + 0.4 }, [], { stepM: 6, outline: [[middle - half - 0.4, footM], [middle - half - 0.4, footM + PIER.footM], [middle + half + 0.4, footM + PIER.footM], [middle + half + 0.4, footM]], finishes: [LOOK.cap] })
    }

    /** 道岔底下的台车和横轨：钢梁弯过去时在上面横着移 */
    function drawCarriages(pen: Pen, frame: TrackFrame, { fromM, toM, reachM: sideM, isBack }: BeamSwitch, whole: Range): void {
      const count = Math.max(2, Math.round((toM - fromM) / 15))
      for (let i = 0; i <= count; i++) {
        const m = fromM + (toM - fromM) * i / count, share = isBack ? 1 - i / count : i / count, reachM = sideM * share * share
        if (m - 0.7 < whole.fromM || m + 0.7 > whole.toM) continue
        const [l, r] = [Math.min(0, reachM) - b - 0.5, Math.max(0, reachM) + b + 0.5]
        lay(pen, frame, { fromM: m - 0.5, toM: m + 0.5 }, [], { stepM: 6, outline: [[l, -d - 0.5], [l, -d - 0.22], [r, -d - 0.22], [r, -d - 0.5]], finishes: [LOOK.carriage] })
        lay(pen, frame, { fromM: m - 0.35, toM: m + 0.35 }, [], { stepM: 6, outline: [[-b - 0.2, -d - 0.22], [-b - 0.2, -d], [b + 0.2, -d], [b + 0.2, -d - 0.22]], finishes: [LOOK.steel] })
      }
    }

    return {
      drawBeam(pen, path, { part, view, footAt, mateAt, hasPier }) {
        const { frame } = path, all = (path.bends ?? []).filter(({ isMate }) => !isMate), edges = [part.fromM, ...all.flatMap(({ fromM, toM }) => [fromM, toM]).filter((m) => m > part.fromM && m < part.toM).sort((x, y) => x - y), part.toM]
        edges.slice(1).forEach((toM, i) => {
          const fromM = edges[i] ?? toM, isBend = isSteel(all, (fromM + toM) / 2)
          if (toM - fromM > 0.01) drawSpan(pen, frame, { fromM, toM }, view, isBend ? [LOOK.steel, LOOK.side, LOOK.stator, LOOK.steel] : FACES)
        })
        for (const own of all) if (own.toM > part.fromM && own.fromM < part.toM) drawCarriages(pen, frame, own, part)
        for (const m of ticks(part, spanM)) {
          if (m - PIER.alongM < part.fromM || m + PIER.alongM > part.toM || hasPier?.(m) === false) continue
          const by = mateAt?.(m) ?? 0, footM = footAt(m), isNear = view === undefined || (m > view.atM - 95 && m < view.atM + 95), reach = b + PIER.spreadM
          // 对向的梁共一排支柱，它自己那份不再立
          drawPier(pen, frame, m, Math.abs(by) < PAIR_M ? [Math.min(0, by) - reach, Math.max(0, by) + reach] : [-reach, reach], footM, isNear)
          if (-footM - d < LOW_M && isNear) lay(pen, frame, { fromM: Math.max(part.fromM, m - spanM / 2), toM: Math.min(part.toM, m + spanM / 2) }, [], { stepM: 6, tileM: 1, outline: [[-w - 0.6, footM + 0.05], [w + 0.6, footM + 0.05]], finishes: [LOOK.slab] })
        }
      },
      drawCar: (pen, car, vehicle) => { drawBody(pen, car, vehicle, size) },
      drawDetails: (pen, car, vehicle) => { drawMagnets(pen, car, vehicle, size); if (car.cab) drawNose(pen, car, vehicle, size) },
      drawOther(pens, car, vehicle) {
        drawBody(pens.body, car, vehicle, size)
        drawMagnets(pens.body, car, vehicle, size)
        drawNose(pens.front, { ...car, cab: 'front' }, vehicle, size)
        drawNose(pens.rear, { ...car, cab: 'rear' }, vehicle, size)
        drawLeaves(pens.leaf, car, vehicle)
      },
      lampOf,
    }
  }

  /** 前后两个断面之间的一圈面。z 往后为正，points 从左下绕过车顶到右下 */
  function skinOf(pen: Pen, near: readonly Point[], far: readonly Point[], faceOf: (i: number) => Finish): void {
    near.slice(1).forEach((b1, i) => {
      const a1 = near[i], a2 = far[i], b2 = far[i + 1]
      if (a1 && a2 && b2) panel(pen, [a1, b1, b2, a2], faceOf(i))
    })
  }

  /** 车体断面，右半边由下往上。裙边包到梁顶以下，车顶两肩是圆的 */
  const DADO = 1.5, SILL = 1.95, HEAD = 2.82
  function halfSection({ widthM, heightM }: Pick<VehicleShape, 'widthM' | 'heightM'>, { wrapM }: BeamSize): readonly (readonly [number, number])[] {
    const h = widthM / 2, shoulder = Math.max(HEAD + 0.1, heightM - 0.55)
    return [[h - 0.12, -wrapM], [h - 0.02, -wrapM * 0.5], [h, 0.35], [h, DADO], [h, DADO + 0.055], [h, SILL], [h, HEAD], [h - 0.04, shoulder], [h - 0.34, heightM - 0.2], [h - 0.95, heightM - 0.04], [0, heightM]]
  }
  const FACE_AT: readonly Finish[] = [LOOK.dark, LOOK.body, LOOK.body, LOOK.line, LOOK.body, LOOK.glass, LOOK.body, LOOK.roof, LOOK.roof, LOOK.roof]

  /** 一节车的外皮。门扇另画，在外皮外面滑；门洞用亮着灯的一块，跟别的车右侧同一种画法 */
  function drawBody(pen: Pen, car: Car, vehicle: VehicleShape, size: BeamSize): void {
    const lengthM = car.rearM - car.frontM, half = halfSection(vehicle, size), gap = 0.12, z0 = -lengthM / 2 + (car.cab === 'front' ? 0 : gap), z1 = lengthM / 2 - (car.cab === 'rear' ? 0 : gap)
    const full: readonly (readonly [number, number])[] = [...half.map(([x, y]) => [-x, y] as const), ...[...half].reverse().slice(1)], at = (z: number): Point[] => full.map(([x, y]) => [x, y, z])
    const last = FACE_AT.length - 1
    skinOf(pen, at(z1), at(z0), (i) => FACE_AT[i <= last ? i : 2 * last + 1 - i] ?? LOOK.body)
    for (const [z, isRear] of [[z0, false], [z1, true]] as const) {
      if (car.cab === (isRear ? 'rear' : 'front')) continue
      // 车端：两节之间只露一圈风挡，裙边中间让出梁
      half.slice(3).forEach(([x1, y1], i) => { const [x0, y0] = half[i + 2] ?? [x1, y1]; panel(pen, isRear ? [[-x0, y0, z], [x0, y0, z], [x1, y1, z], [-x1, y1, z]] : [[x0, y0, z], [-x0, y0, z], [-x1, y1, z], [x1, y1, z]], LOOK.dark) })
      const { widthM, heightM } = vehicle
      block(pen, [-widthM / 2 + 0.3, widthM / 2 - 0.3], [0.4, heightM - 0.25], isRear ? [z, z + gap] : [z - gap, z], LOOK.dark)
    }
    const door = doorOf(vehicle), x = vehicle.widthM / 2, middleM = (car.frontM + car.rearM) / 2
    for (const doorM of doorsIn(car, vehicle)) for (const side of [-1, 1] as const) {
      const z = doorM - middleM, pane = (from: number, to: number, y0: number, y1: number, face: Finish, proudM: number): void => {
        const own = side * (x + proudM)
        panel(pen, side > 0 ? [[own, y0, to], [own, y0, from], [own, y1, from], [own, y1, to]] : [[own, y0, from], [own, y0, to], [own, y1, to], [own, y1, from]], face)
      }
      pane(z - door.widthM / 2 - 0.4, z + door.widthM / 2 + 0.4, SILL - 0.02, HEAD + 0.02, LOOK.body, 0.004)
      pane(z - door.widthM / 2, z + door.widthM / 2, door.bottomM, door.topM, TRAIN.inside, 0.01)
      pane(z - door.widthM / 2, z + door.widthM / 2, door.bottomM, door.bottomM + 0.14, TRAIN.floor, 0.012)
      pane(z - door.widthM / 2, z + door.widthM / 2, door.topM - 0.14, door.topM, TRAIN.light, 0.012)
    }
  }
  const doorsIn = (car: Car, vehicle: VehicleShape): number[] => layoutTrain(vehicle).doors.filter((m) => m > car.frontM && m < car.rearM)

  /** 别的车的门扇，贴在外皮外面。滑动由着色器做 */
  function drawLeaves(penOf: OtherPens['leaf'], car: Car, vehicle: VehicleShape): void {
    const door = doorOf(vehicle), x = vehicle.widthM / 2, middleM = (car.frontM + car.rearM) / 2
    for (const doorM of doorsIn(car, vehicle)) for (const side of [-1, 1] as const) for (const by of [-1, 1] as const) {
      const pen = penOf(side, by), z = doorM - middleM, from = Math.min(z, z + by * door.leafM), to = from + door.leafM
      for (const [inM, y0, y1, face, proudM] of [[0.012, door.bottomM - 0.04, door.topM + 0.04, TRAIN.leaf, 0.03], [0.11, 1.72, 2.84, TRAIN.glass, 0.034]] as const) {
        const own = side * (x + proudM), a = from + inM, b = to - inM
        panel(pen, side > 0 ? [[own, y0, b], [own, y0, a], [own, y1, a], [own, y1, b]] : [[own, y0, a], [own, y0, b], [own, y1, b], [own, y1, a]], face)
      }
    }
  }

  /** 裙边里面：贴着翼缘底下的一排悬浮磁铁和侧面的导向磁铁，沿车长不断开 */
  function drawMagnets(pen: Pen, car: Car, { widthM }: VehicleShape, { topHalfM, flangeM, wrapM, clearM }: BeamSize): void {
    const half = (car.rearM - car.frontM) / 2 - 0.3, outer = widthM / 2 - 0.13, inner = topHalfM + clearM, low = -flangeM - clearM
    for (const side of [-1, 1] as const) {
      const across = (a: number, b: number): readonly [number, number] => (side > 0 ? [a, b] : [-b, -a])
      if (outer > inner) block(pen, across(inner, outer), [-wrapM, 0.28], [-half, half], LOOK.dark)
      if (wrapM > flangeM + clearM) block(pen, across(topHalfM - 0.32, inner), [-wrapM, low], [-half, half], LOOK.carriage)
    }
    block(pen, [-topHalfM + 0.1, topHalfM - 0.1], [clearM * 2, 0.32], [-half, half], LOOK.dark)
  }

  /** 车头最前面：收到多矮、灯在哪里 */
  const lowM = 0.35, TIP = { high: 0.28, lampM: 0.42, lampHalfM: 0.065, lateral: 0.13 } as const
  const lampOf = (vehicle: VehicleShape): LampSpot => ({ lateralM: vehicle.widthM * TIP.lateral, heightM: lowM + (vehicle.heightM - lowM) * TIP.high * TIP.lampM + TIP.lampHalfM, outM: layoutTrain(vehicle).bodyFrontM + 0.04 })

  /** 流线车头：断面一圈一圈收小、往下沉，挡风玻璃顺着弧面。z = 0 是车体端面，往外为负 */
  function drawNose(pen: Pen, car: Car, vehicle: VehicleShape, size: BeamSize): void {
    const half = halfSection(vehicle, size), isFront = car.cab === 'front', lengthM = car.rearM - car.frontM, count = 9, last = FACE_AT.length - 1, noseM = layoutTrain(vehicle).bodyFrontM, leastM = size.topHalfM + size.clearM
    const ringAt = (t: number): Point[] => {
      // 越往前收得越快；裙边高度不变，仍抱着梁
      const wide = Math.sqrt(Math.max(0, 1 - 0.62 * t * t)), high = 1 - (1 - TIP.high) * t * t * (1.5 - 0.5 * t)
      const own = half.map(([x, y]) => [y > lowM ? x * wide : Math.max(leastM, x * (0.72 * wide + 0.28)), y > lowM ? lowM + (y - lowM) * high : y] as const), all = [...own.map(([x, y]) => [-x, y] as const), ...[...own].reverse().slice(1)], out = -t * noseM
      return all.map(([x, y]) => (isFront ? [x, y, out - lengthM / 2] : [-x, y, lengthM / 2 - out]))
    }
    const rings = Array.from({ length: count + 1 }, (_, i) => ringAt(i / count))
    rings.slice(1).forEach((ring, k) => {
      const near = rings[k]
      if (near) skinOf(pen, near, ring, (i) => { const own = i <= last ? i : 2 * last + 1 - i; return own >= 7 && k >= 2 && k <= 5 ? LOOK.screen : own === 5 && k > 2 ? LOOK.body : FACE_AT[own] ?? LOOK.body })
    })
    const tip = rings.at(-1) ?? []
    // 最前面收成一个小圆面，从中心补成扇形；两盏灯嵌在上面
    tip.slice(1).forEach((b1, i) => { const a1 = tip[i], z = b1[2]; if (a1 && b1[1] > lowM - 0.01 && a1[1] > lowM - 0.01) panel(pen, [a1, [0, lowM, z], [0, lowM, z], b1], LOOK.body) })
    const z = tip[0]?.[2] ?? 0, topM = Math.max(...tip.map(([, y]) => y)), y0 = lowM + (topM - lowM) * TIP.lampM, out = isFront ? z - 0.02 : z + 0.02
    for (const side of [-1, 1]) { const x0 = side * vehicle.widthM * TIP.lateral, l = x0 - 0.16, r = x0 + 0.16; panel(pen, isFront ? [[r, y0, out], [l, y0, out], [l, y0 + 0.13, out], [r, y0 + 0.13, out]] : [[l, y0, out], [r, y0, out], [r, y0 + 0.13, out], [l, y0 + 0.13, out]], isFront ? LOOK.lamp : LOOK.tail) }
  }

  return kitOf()
}
