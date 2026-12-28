import { finish, type Finish } from './materials.ts'
import { TAIL_M, type Hall, type HallSide } from './station-hall.ts'
import { shade, type Kit } from './station-pen.ts'
import { bays, speckle, type Paint } from './station-walls.ts'

// 站台上的小东西：垃圾桶、灯箱、线路图、消防柜、广告框、消防箱、电子屏、喇叭和摄像头、落水管、设备房、站台端门。
// 每样都是示意：真实车站摆在哪、多少个，没有资料。广告框里是自己画的几何图案，电子屏不写字。

type Pair = readonly [number, number]
const signed = (side: number, a: number, b: number): Pair => (side * a < side * b ? [side * a, side * b] : [side * b, side * a])
/** 站台中段的东西离黄线远，两端才靠边。广告框、消防箱的高度从站台面算 */
const AD = { everyM: 14.4, wideM: 2.4, lowM: 0.95, highM: 2.35 } as const
const HOUSE_M = { longM: 2.2, wideM: 1.5, highM: 2.7 } as const

interface Inks { readonly red: Finish; readonly amber: Finish; readonly bin: readonly Finish[]; readonly ads: readonly (readonly Finish[])[]; readonly yellow: Finish }
const inks = new Map<number, Inks>()
/** kind 是着色器认的种类，和站台其他东西一样 */
function inksOf(kind: number): Inks {
  const own = (hex: number, glow = 0) => finish(hex, 0.6, kind, glow), made = inks.get(kind) ?? {
    red: own(0xb8352c), amber: own(0xe0912c, 0.6), yellow: own(0xd9b04a), bin: [own(0x3f7a5a), own(0x4b5a62)],
    ads: [[own(0xdfe9e4, 0.42), own(0x3f8f86, 0.42), own(0xe2a24a, 0.42)], [own(0xe9e2d3, 0.42), own(0x4a6fa0, 0.42), own(0xd0694f, 0.42)], [own(0xe3e6ec, 0.42), own(0x6d5b93, 0.42), own(0x59a07a, 0.42)]],
  }
  inks.set(kind, made)
  return made
}

export function drawProps(kit: Kit, hall: Hall, side: HallSide, paint: Paint): void {
  const ink = inksOf(paint.metal.metalness)
  drawBins(kit, hall, side, paint, ink)
  drawTactile(kit, hall, side, ink)
  drawFixtures(kit, hall, side, paint, ink)
  drawEndGates(kit, hall, side, paint, ink)
  drawPlantRoom(kit, hall, side, paint, ink)
  drawWallThings(kit, hall, side, paint, ink)
  drawStands(kit, hall, side, paint, ink)
  if (!hall.isUnder) drawLampPosts(kit, hall, side, paint)
}

/** 站棚没盖到的一截，靠栏杆立灯柱。夜里露天的一段也是亮的 */
function drawLampPosts(kit: Kit, { fromM, toM, topM, middleM }: Hall, { side, roof, farM, nearM, isIsland }: HallSide, paint: Paint): void {
  const at = side * (isIsland ? (nearM + farM) / 2 : farM - 0.22), into = isIsland ? 0 : -side
  for (const { fromM: m } of bays({ fromM: fromM + 1, toM: toM - 1 }, middleM, 9.6)) {
    if (m > roof.fromM - 2 && m < roof.toM + 2) continue
    kit.post(m, at, [topM, topM + 0.35], 0.09, paint.dark, 6)
    kit.post(m, at, [topM + 0.35, topM + 3.5], 0.05, paint.metal, 6)
    const reach: Pair = into === 0 ? [at - 0.6, at + 0.6] : signed(1, Math.min(at, at + into * 0.95), Math.max(at, at + into * 0.95))
    kit.box({ fromM: m - 0.09, toM: m + 0.09 }, reach, [topM + 3.46, topM + 3.54], paint.metal)
    kit.sheet({ fromM: m - 0.07, toM: m + 0.07 }, [[reach[0] + 0.06, topM + 3.45], [reach[1] - 0.06, topM + 3.45]], [paint.light])
  }
}

/** 每条长椅旁边一只，两格：可回收、其他 */
function drawBins(kit: Kit, { topM }: Hall, { side, blocks }: HallSide, paint: Paint, ink: Inks): void {
  for (const { kind, toM, nearM, farM } of blocks) {
    if (kind !== 'bench') continue
    const c = side * (nearM + farM) / 2, from = toM + 0.12
    ink.bin.forEach((own, i) => {
      const at = { fromM: from, toM: from + 0.3 }, lat: Pair = [c - 0.34 + i * 0.35, c - 0.01 + i * 0.35]
      kit.box(at, lat, [topM + 0.06, topM + 0.78], own)
      kit.box({ fromM: from - 0.01, toM: from + 0.31 }, lat, [topM + 0.78, topM + 0.84], paint.metal)
      for (const m of [from - 0.012, from + 0.312]) kit.face([m, lat[0] + 0.06, topM + 0.6], [m, lat[1] - 0.06, topM + 0.6], [m, lat[1] - 0.06, topM + 0.7], [m, lat[0] + 0.06, topM + 0.7], paint.dark)
    })
  }
}

/** 楼梯口、直梯口前面的提示盲道；岛式站台靠对面轨道的一边也有一条 */
function drawTactile(kit: Kit, hall: Hall, { side, blocks, farM, isIsland }: HallSide, { yellow }: Inks): void {
  const { topM } = hall, high = topM + 0.013
  for (const { mouthM, nearM, farM: outM, toM, kind } of blocks) {
    if (mouthM === undefined && kind !== 'lift') continue
    const at = mouthM === undefined ? toM + 0.35 : mouthM === toM ? toM + 0.3 : mouthM - 0.6, [l, r] = signed(side, nearM, outM)
    kit.sheet({ fromM: at, toM: at + 0.3 }, [[l, high], [r, high]], [yellow])
  }
  if (isIsland) { const [l, r] = signed(side, farM - 1.42, farM - 1.12); kit.sheet({ ...hall, fromM: hall.tailM }, [[l, high], [r, high]], [yellow]) }
}

/** 顶下面挂着的：隔一根柱子一块两面的电子屏（亮着几行点，不写字），柱头上喇叭和摄像头轮着来；露天的柱子背后一根落水管 */
function drawFixtures(kit: Kit, hall: Hall, { side, blocks, roof, isIsland, nearM, farM }: HallSide, paint: Paint, { amber }: Inks): void {
  const { topM } = hall, c = side * (isIsland ? (nearM + farM) / 2 : farM - 1.5)
  for (const at of [-0.24, 0.24]) {
    const m = hall.middleM + at * (hall.toM - hall.fromM)
    if (m < roof.fromM + 1 || m > roof.toM - 1) continue
    kit.box({ fromM: m, toM: m + 0.12 }, [c - 0.7, c + 0.7], [3.55, 4.02], paint.dark)
    for (const face of [m - 0.01, m + 0.13]) [0.62, 0.38, 0.5].forEach((half, i) => kit.face([face, c - 0.6, 3.63 + i * 0.13], [face, c - 0.6 + half * 1.9, 3.63 + i * 0.13], [face, c - 0.6 + half * 1.9, 3.69 + i * 0.13], [face, c - 0.6, 3.69 + i * 0.13], amber))
    for (const s of [-0.5, 0.5]) kit.rod([m + 0.06, c + s, 4.02], [m + 0.06, c + s, 4.62], 0.018, paint.metal)
  }
  blocks.filter(({ kind }) => kind === 'post').forEach(({ fromM, toM, nearM: near, farM: far }, i) => {
    const m = (fromM + toM) / 2, l = side * (near + far) / 2, out = side * (far + 0.02)
    if (i % 2) kit.box({ fromM: toM + 0.02, toM: toM + 0.2 }, [l - 0.1, l + 0.1], [topM + 2.75, topM + 2.95], paint.wall)
    else { kit.rod([toM, l, topM + 2.9], [toM + 0.22, l, topM + 2.9], 0.02, paint.metal); kit.box({ fromM: toM + 0.16, toM: toM + 0.4 }, [l - 0.045, l + 0.045], [topM + 2.76, topM + 2.86], paint.dark) }
    if (!hall.isUnder && !isIsland) kit.sheet({ fromM: m - 0.05, toM: m + 0.05 }, [[out, topM], [out + side * 0.09, topM], [out + side * 0.09, 4.8], [out, 4.8]], [paint.metal])
  })
}

/** 站台两头：一道矮栏带小门，挡住往轨道去的路 */
function drawEndGates(kit: Kit, { fromM, toM, topM, tailM }: Hall, { side, nearM, farM, isIsland }: HallSide, paint: Paint, { yellow }: Inks): void {
  const from = nearM + 0.35
  for (const m of [fromM + 0.12, toM - 0.18]) {
    const to = farM - (isIsland ? 0.35 : 0.05) - (m < tailM ? TAIL_M : 0)
    for (const high of [0.55, 1.08]) kit.box({ fromM: m, toM: m + 0.05 }, signed(side, from, to), [topM + high, topM + high + 0.05], paint.metal)
    for (const at of [from, from + 0.95, (from + to) / 2 + 0.4, to]) kit.box({ fromM: m, toM: m + 0.05 }, [side * at - 0.03, side * at + 0.03], [topM, topM + 1.13], paint.metal)
    // 门扇上一块黄牌：乘客到此为止
    for (const face of [m - 0.01, m + 0.06]) { const [l, r] = signed(side, from + 0.2, from + 0.75); kit.face([face, l, topM + 0.68], [face, r, topM + 0.68], [face, r, topM + 1], [face, l, topM + 1], yellow) }
  }
}

/** 站台一头的设备房：铁门、百叶、门边一只箱。里面是什么没有资料，不标 */
function drawPlantRoom(kit: Kit, hall: Hall, { side, nearM, farM, isIsland, blocks }: HallSide, paint: Paint, { yellow }: Inks): void {
  const { topM } = hall, { longM, wideM, highM } = HOUSE_M, range = { fromM: hall.fromM + 0.5, toM: hall.fromM + 0.5 + longM }, c = isIsland ? (nearM + farM) / 2 : farM - 0.1 - wideM / 2
  if (blocks.some((own) => own.fromM < range.toM + 0.5) || c - wideM / 2 < nearM + 2.4) return
  const [l, r] = signed(side, c - wideM / 2, c + wideM / 2), end = range.toM + 0.012
  kit.box(range, [l, r], [topM, topM + highM], shade(paint.wall, 0.94))
  kit.box({ fromM: range.fromM - 0.08, toM: range.toM + 0.08 }, [l - 0.08, r + 0.08], [topM + highM, topM + highM + 0.12], paint.accent)
  kit.face([end, l + 0.2, topM + 0.02], [end, l + 1.05, topM + 0.02], [end, l + 1.05, topM + 2.1], [end, l + 0.2, topM + 2.1], paint.metal)
  kit.face([end + 0.01, l + 0.92, topM + 0.95], [end + 0.01, l + 0.98, topM + 0.95], [end + 0.01, l + 0.98, topM + 1.15], [end + 0.01, l + 0.92, topM + 1.15], paint.dark)
  kit.face([end + 0.01, l + 0.45, topM + 1.5], [end + 0.01, l + 0.8, topM + 1.5], [end + 0.01, (l + l + 1.25) / 2, topM + 1.8], [end + 0.01, (l + l + 1.25) / 2, topM + 1.8], yellow)
  // 朝轨道一面的百叶
  const at = side * (c - wideM / 2) - side * 0.012
  for (let i = 0; i < 5; i++) kit.sheet({ fromM: range.fromM + 0.5, toM: range.toM - 0.5 }, [[at, topM + 1.7 + i * 0.13], [at, topM + 1.78 + i * 0.13]], [paint.dark])
}

/** 柱子之间立着的：灯箱、线路图、消防柜轮着来。线路图上只有一条线和几个圆点，不写站名 */
function drawStands(kit: Kit, { topM, look }: Hall, { side, blocks, isIsland }: HallSide, paint: Paint, ink: Inks): void {
  blocks.filter(({ kind }) => kind === 'stand').forEach(({ fromM, toM, nearM, farM }, i) => {
    const c = side * (nearM + farM) / 2, faces = isIsland ? [-1, 1] : [-side], low = topM + 0.42, high = topM + 1.95, middleM = (fromM + toM) / 2
    if (i % 3 === 2) {
      const range = { fromM: middleM - 0.36, toM: middleM + 0.36 }
      kit.box(range, [c - 0.13, c + 0.13], [topM + 0.05, topM + 1.45], ink.red)
      for (const s of faces) {
        kit.sheet({ fromM: range.fromM + 0.08, toM: range.toM - 0.08 }, [[c + s * 0.138, topM + 0.82], [c + s * 0.138, topM + 1.36]], [paint.glass])
        kit.box({ fromM: range.toM - 0.14, toM: range.toM - 0.1 }, signed(1, Math.min(c + s * 0.13, c + s * 0.17), Math.max(c + s * 0.13, c + s * 0.17)), [topM + 0.5, topM + 0.7], paint.metal)
      }
      return
    }
    kit.box({ fromM, toM }, [c - 0.09, c + 0.09], [low, high], paint.metal)
    for (const m of [fromM + 0.12, toM - 0.2]) kit.box({ fromM: m, toM: m + 0.08 }, [c - 0.05, c + 0.05], [topM, low], paint.dark)
    const art = ink.ads[Math.floor(speckle(i, 23) * ink.ads.length)] ?? []
    for (const s of faces) {
      const at = c + s * 0.097, plate = (from: number, to: number, bottom: number, top: number, layer: number, own: Finish) => kit.sheet({ fromM: from, toM: to }, [[at + s * 0.004 * layer, bottom], [at + s * 0.004 * layer, top]], [own])
      if (i % 3 === 0) { drawArt(kit, fromM + 0.07, at, s * 0.004, low + 0.07, art, i, { wideM: toM - fromM - 0.14, tallM: high - low - 0.14 }); continue }
      const [ground] = art
      if (!ground) continue
      plate(fromM + 0.07, toM - 0.07, low + 0.07, high - 0.07, 0, ground)
      plate(fromM + 0.07, toM - 0.07, high - 0.3, high - 0.07, 1, paint.accent)
      for (const [row, dots] of [[0.86, 6], [0.5, 5]] as const) {
        plate(fromM + 0.16, toM - 0.16, low + row - 0.015, low + row + 0.015, 1, look.colour === undefined ? paint.dark : paint.line)
        for (let k = 0; k < dots; k++) { const m = fromM + 0.2 + (toM - fromM - 0.4) * k / (dots - 1); plate(m - 0.03, m + 0.03, low + row - 0.03, low + row + 0.03, 2, paint.dark) }
      }
    }
  })
}

/** 墙上的广告框和消防箱。侧式站台在身后的墙上，岛式站台在对面轨道外的墙上；没有实墙的站不挂 */
function drawWallThings(kit: Kit, hall: Hall, { side, nearM, farM, isIsland, roof }: HallSide, paint: Paint, ink: Inks): void {
  const { topM, isUnder, design: { style: { wall } } } = hall
  if (!isUnder && (isIsland || wall === 'rail')) return
  // 墙面凹凸最多出来这么多，框要在它前面
  const wallM = isUnder ? (isIsland ? farM + nearM + 2.8 : farM) : farM + 0.15, lat = side * (wallM - (isUnder ? 0.3 : 0.05)), into = -side
  for (const { fromM, toM, k } of bays(roof, hall.middleM, AD.everyM)) {
    const m = (fromM + toM) / 2, range = { fromM: m - AD.wideM / 2, toM: m + AD.wideM / 2 }
    if (toM - fromM < AD.wideM + 1) continue
    const low = topM + AD.lowM, high = topM + AD.highM, front = lat + into * 0.07, [frame, ...art] = [paint.metal, ...(ink.ads[Math.floor(speckle(k, 7 + hall.design.style.seed) * ink.ads.length)] ?? [])]
    kit.box({ fromM: range.fromM - 0.07, toM: range.toM + 0.07 }, signed(1, Math.min(lat, front), Math.max(lat, front)), [low - 0.07, high + 0.07], frame)
    drawArt(kit, range.fromM, front + into * 0.008, into * 0.004, low, art, k)
    if (k % 2 || isIsland) continue
    const box = { fromM: m + 2.4, toM: m + 3.1 }, face = lat + into * 0.12
    if (box.toM > toM) continue
    kit.box(box, signed(1, Math.min(lat, face), Math.max(lat, face)), [topM + 0.7, topM + 1.6], ink.red)
    kit.sheet({ fromM: box.fromM + 0.1, toM: box.toM - 0.1 }, [[face + into * 0.008, topM + 1.05], [face + into * 0.008, topM + 1.5]], [paint.glass])
  }
}
/** 三种自己画的图案：山和太阳、水波、层层方块 */
function drawArt(kit: Kit, fromM: number, lateral: number, step: number, lowM: number, [ground, main, spot]: readonly Finish[], k: number, { wideM, tallM: tall }: { readonly wideM: number; readonly tallM: number } = { wideM: AD.wideM, tallM: AD.highM - AD.lowM }): void {
  if (!ground || !main || !spot) return
  const at = (x: number, y: number, layer: number) => [fromM + x * wideM, lateral + step * layer, lowM + y * tall] as const
  const plate = (x0: number, x1: number, y0: number, y1: number, layer: number, own: Finish) => kit.face(at(x0, y0, layer), at(x1, y0, layer), at(x1, y1, layer), at(x0, y1, layer), own)
  plate(0, 1, 0, 1, 0, ground)
  if (k % 3 === 0) {
    for (const [a, b, h, own] of [[0.02, 0.62, 0.62, main], [0.38, 0.98, 0.44, shade(main, 0.8)]] as const) kit.face(at(a, 0.04, 1), at(b, 0.04, 1), at((a + b) / 2, h, 1), at((a + b) / 2, h, 1), own)
    const round = (i: number) => at(0.76 + Math.cos(i * Math.PI / 4) * 0.075, 0.74 + Math.sin(i * Math.PI / 4) * 0.128, 1)
    for (const [a, b, c, d] of [[0, 1, 2, 3], [0, 3, 4, 7], [4, 5, 6, 7]] as const) kit.face(round(a), round(b), round(c), round(d), spot)
  } else if (k % 3 === 1) {
    for (let row = 0; row < 3; row++) for (let i = 0; i < 4; i++) { const y = 0.16 + row * 0.24, up = i % 2 ? 0.1 : 0; kit.face(at(i / 4, y + up, 1), at((i + 1) / 4, y + 0.1 - up, 1), at((i + 1) / 4, y + 0.2 - up, 1), at(i / 4, y + 0.1 + up, 1), row === 1 ? spot : main) }
  } else for (let i = 0; i < 5; i++) plate(0.08 + i * 0.17, 0.22 + i * 0.17, 0.1, 0.32 + 0.5 * speckle(i, 11), 1, i === 2 ? spot : shade(main, 0.8 + i * 0.08))
}
