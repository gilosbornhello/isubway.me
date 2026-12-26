import { CapsuleGeometry, CylinderGeometry, SphereGeometry } from 'three'
import { CAB_COLORS, roundedBox, SHELL, type CabRoom } from './cab.ts'
import { INK, penOf, rim, tilted, type Pen, type Solids } from './cab-parts-kit.ts'

// 驾驶室四周：两边台翼上的话筒、记录夹和风口，窗框的压条和推拉窗，门、电气柜、折叠座，顶上的灯和风口，脚下的柜门、踏台和地垫。
// 坐标以司机的眼睛为原点：x 向右，y 向上，z 向后。只会转头 60°、低头抬头 25°，背后看不到的地方不做。
// 都是示意，没有照哪一种真车；都不能点，也不写字。有资料的差别只有一处：平时没有司机的车，座椅折在柜体里。

/** 台翼的面，见 cab.ts 的 DESK_Y */
export const WING_Y = -0.345
/** 阅读灯的灯口，和它照着的记录夹 */
export const readingLampOf = ({ rightM, topM }: CabRoom) => ({ from: { x: Math.min(rightM - 0.5, 1.02), y: topM - 0.075, z: -0.86 }, to: { x: boardX(rightM), y: WING_Y, z: -0.88 } })
const boardX = (rightM: number): number => rightM - 0.26

export interface RoomParts { /** 座椅折在柜体里，不另外摆一张 */ readonly hasFoldedSeat: boolean }

export function addRoomParts(solids: Solids, room: CabRoom, { hasFoldedSeat }: RoomParts): void {
  const pen = penOf(solids)
  addWindowTrim(pen, room)
  addPosts(pen, room)
  addCeiling(pen, room)
  if (room.id === 'view') return addSill(pen, room)
  // 开放车头的台子自己站着，前脸更靠前
  addFootwell(pen, room.build ? -0.75 : -0.695, room, hasFoldedSeat)
  if (room.build) return addSill(pen, room)
  addRightWing(pen, room)
  addLeftWing(pen, room)
  addDoor(pen, room)
  addCabinet(pen, room)
  addPad(pen)
  if (!hasFoldedSeat) addSecondSeat(pen, room)
}

// ---- 台翼 ----

function addRightWing(pen: Pen, room: CabRoom): void {
  const radioX = 0.86
  addSeams(pen, 0.69, room.rightM - 0.03)
  // 广播面板：斜着的盒子，喇叭格栅、一排没有字的键、两只旋钮，右后角一支鹅颈话筒
  pen.add('plastic', INK.module, roundedBox(0.3, 0.05, 0.2, 0.012, 2), { x: radioX, y: WING_Y + 0.012, z: -0.93, turnX: 0.2 })
  const face = tilted(pen, [radioX, WING_Y + 0.0365, -0.925], 0.2)
  face.add('metal', INK.frame, rim(0.282, 0.182, 0.009, 0.003, 0.003), { y: 0.0022, turnX: -Math.PI / 2 })
  for (let i = 0; i < 8; i++) face.box('dark', INK.seam, [0.088, 0.0016, 0.0044], { x: -0.08, y: 0.0012, z: -0.05 + i * 0.0092 })
  face.box('dark', INK.seam, [0.108, 0.0012, 0.03], { x: 0.066, y: 0.001, z: -0.058 })
  for (let i = 0; i < 8; i++) {
    const x = 0.024 + (i % 4) * 0.0275, z = -0.018 + Math.floor(i / 4) * 0.026
    face.box('rubber', INK.rubber, [0.0236, 0.003, 0.0216], { x, y: 0.001, z })
    face.add('plastic', 0x4b555a, roundedBox(0.0195, 0.007, 0.0175, 0.002, 1), { x, y: 0.0035, z })
  }
  for (const [i, x] of [-0.105, -0.055].entries()) addUpKnob(face, x, 0.052, 0.013, i ? 0.9 : -0.4)
  for (const x of [-0.13, 0.13]) for (const z of [-0.08, 0.08]) face.rod('metal', INK.screw, 0.0036, 0.002, { x, y: 0.0014, z })
  addMicrophone(pen, radioX + 0.185, -0.985)
  addBoard(pen, boardX(room.rightM))
  addVent(pen, room.rightM - 0.36, -1.13)
  // 放杯子和手套的防滑垫，压着边，一条条的纹
  const matX = room.rightM - 0.34
  pen.add('rubber', INK.rubber, roundedBox(0.36, 0.005, 0.13, 0.002, 1), { x: matX, y: WING_Y + 0.0015, z: -0.6 })
  for (let i = 0; i < 9; i++) pen.box('rubber', 0x30363a, [0.33, 0.0016, 0.0055], { x: matX, y: WING_Y + 0.0045, z: -0.648 + i * 0.012 })
}

/** 朝上的旋钮，同 cab-parts-desk.ts 的那一只 */
function addUpKnob(pen: Pen, x: number, z: number, radiusM: number, turnRad: number): void {
  pen.rod('metal', INK.steel, radiusM * 1.18, 0.002, { x, y: 0.001, z }, 18)
  pen.add('rubber', INK.knob, new CylinderGeometry(radiusM * 0.84, radiusM, 0.015, 16), { x, y: 0.009, z })
  for (let i = 0; i < 8; i++) { const at = i / 8 * 2 * Math.PI; pen.box('rubber', INK.rib, [0.002, 0.012, 0.002], { x: x + Math.sin(at) * radiusM * 0.96, y: 0.008, z: z + Math.cos(at) * radiusM * 0.96, turnY: at }) }
  pen.box('plastic', INK.mark, [0.0018, 0.0008, radiusM * 0.8], { x: x + Math.sin(turnRad) * radiusM * 0.4, y: 0.0168, z: z - Math.cos(turnRad) * radiusM * 0.4, turnY: -turnRad })
}

/** 鹅颈话筒：一节节弯过来，头朝司机。矮，挡不到窗 */
function addMicrophone(pen: Pen, x: number, z: number): void {
  pen.add('metal', INK.frame, new CylinderGeometry(0.017, 0.021, 0.012, 18), { x, y: WING_Y + 0.006, z })
  const stepM = 0.0125, lean = (i: number): number => 0.08 + i * 0.2
  let y = WING_Y + 0.012, at = z
  for (let i = 0; i < 7; i++) {
    const turn = lean(i), up = Math.cos(turn) * stepM, on = Math.sin(turn) * stepM
    pen.rod('metal', i % 2 ? INK.frame : 0x3d464a, i % 2 ? 0.0036 : 0.0042, stepM * 1.12, { x, y: y + up / 2, z: at + on / 2, turnX: turn }, 8)
    y += up
    at += on
  }
  pen.add('rubber', INK.rubber, new CapsuleGeometry(0.0095, 0.018, 4, 12), { x, y: y - 0.001, z: at + 0.012, turnX: lean(7) })
}

/** 记录夹：木纹色的板、几行空线的纸、铁夹子和一支笔 */
function addBoard(pen: Pen, x: number): void {
  const z = -0.88, y = WING_Y + 0.004
  pen.add('plastic', 0x5b4a38, roundedBox(0.2, 0.006, 0.27, 0.0025, 1), { x, y, z })
  pen.box('plastic', INK.paper, [0.178, 0.0012, 0.232], { x: x + 0.001, y: y + 0.0036, z: z + 0.013, turnY: 0.012 })
  for (let i = 0; i < 9; i++) pen.box('plastic', INK.line, [0.148, 0.0004, 0.0011], { x, y: y + 0.0044, z: z - 0.066 + i * 0.021, turnY: 0.012 })
  pen.box('plastic', INK.line, [0.0011, 0.0004, 0.17], { x: x - 0.032, y: y + 0.0044, z: z + 0.018, turnY: 0.012 })
  pen.add('metal', INK.steel, roundedBox(0.092, 0.011, 0.026, 0.004, 1), { x, y: y + 0.008, z: z - 0.114 })
  pen.rod('metal', INK.worn, 0.0045, 0.074, { x, y: y + 0.0135, z: z - 0.108, turnZ: Math.PI / 2 })
  pen.rod('plastic', 0x23508a, 0.0038, 0.118, { x: x + 0.062, y: y + 0.0082, z: z + 0.045, turnX: Math.PI / 2, turnZ: 0.16 }, 8)
}

/** 圆的出风口：外圈、斜叶片、中间一只拨钮 */
function addVent(pen: Pen, x: number, z: number): void {
  const face = tilted(pen, [x, WING_Y + 0.012, z], 0.3)
  face.add('plastic', INK.frame, new CylinderGeometry(0.052, 0.058, 0.018, 24), { y: -0.001 })
  face.rod('dark', INK.seam, 0.0455, 0.001, { y: 0.0083 }, 24)
  for (let i = -3; i <= 3; i++) face.box('plastic', 0x4a5459, [2 * Math.sqrt(0.045 ** 2 - (i * 0.0118) ** 2), 0.0018, 0.0095], { y: 0.0095, z: i * 0.0118, turnX: -0.5 })
  face.box('plastic', INK.knob, [0.012, 0.007, 0.007], { y: 0.014 })
}

/** 左翼窄：一只保险盖的拨杆、两只旋钮，靠窗一个风口 */
function addLeftWing(pen: Pen, { leftM }: CabRoom): void {
  const x = (leftM - 0.68) / 2, wideM = Math.min(0.24, -0.7 - leftM)
  addSeams(pen, leftM + 0.03, -0.69)
  pen.add('metal', CAB_COLORS.plate, roundedBox(wideM, 0.006, 0.15, 0.0028, 1), { x, y: WING_Y + 0.002, z: -0.84 })
  const face = tilted(pen, [x, WING_Y + 0.005, -0.84], 0)
  for (const a of [-1, 1]) for (const b of [-1, 1]) face.rod('metal', INK.screw, 0.0036, 0.002, { x: a * (wideM / 2 - 0.01), y: 0.0006, z: b * 0.065 })
  addUpKnob(face, -wideM * 0.24, 0.028, 0.0145, -0.75)
  addUpKnob(face, wideM * 0.24, 0.028, 0.0145, 0.35)
  for (const [i, dx] of [-0.27, 0, 0.27].entries()) {
    face.rod('metal', INK.steel, 0.0068, 0.005, { x: dx * wideM, y: 0.0025, z: -0.034 }, 6)
    face.rod('metal', INK.worn, 0.0026, 0.02, { x: dx * wideM, y: 0.013, z: -0.034 + (i - 1) * 0.003, turnX: (i - 1) * 0.35 }, 8)
  }
  for (const dx of [-1, 1]) face.box('plastic', 0x4a2f2c, [0.0025, 0.02, 0.028], { x: dx * 0.0115, y: 0.01, z: -0.034 })
  addVent(pen, x, -1.13)
}

/** 台翼上的拼缝和沉头螺钉，靠人这边一道磨亮 */
function addSeams(pen: Pen, fromM: number, toM: number): void {
  const y = WING_Y + 0.0002, longM = toM - fromM, x = (fromM + toM) / 2
  pen.box('dark', INK.seam, [longM, 0.0008, 0.0022], { x, y, z: -1.045 })
  for (let i = 0, count = Math.max(2, Math.round(longM / 0.22)); i < count; i++) for (const z of [-1.03, -0.725]) pen.rod('metal', INK.screw, 0.0044, 0.0014, { x: fromM + longM * (i + 0.5) / count, y: y + 0.0004, z })
}

/** 台沿搁手腕的软边包了皮：两头一道箍，中间一行线脚 */
function addPad(pen: Pen): void {
  for (const x of [-0.62, 0, 0.62]) pen.rod('plastic', INK.leather, 0.0207, 0.012, { x, y: -0.4, z: -0.665, turnZ: Math.PI / 2 }, 16)
  for (let i = 0; i < 56; i++) pen.box('plastic', INK.stitch, [0.012, 0.0012, 0.0012], { x: -0.6 + i * 0.0218, y: -0.3834, z: -0.6535, turnX: 0.6 })
}

// ---- 窗、门、柜 ----

/** 窗框胶条里嵌的压条；侧窗是推拉的，中间一道竖框、一只搭扣；窗沿几颗螺钉 */
function addWindowTrim(pen: Pen, { leftM, rightM, frontM, windshield: { left, right, bottom, top, radiusM }, sideWindow, build }: CabRoom): void {
  pen.add('rubber', 0x59636a, rim(right - left + 0.008, top - bottom + 0.008, radiusM + 0.004, 0.0055, 0.004, (left + right) / 2, (bottom + top) / 2), { z: frontM + 0.0145 })
  const highM = sideWindow.top - sideWindow.bottom, y = (sideWindow.top + sideWindow.bottom) / 2, longM = sideWindow.back - sideWindow.front
  for (const { x, into } of [{ x: leftM, into: 1 }, { x: rightM, into: -1 }]) {
    pen.add('rubber', 0x59636a, rim(longM + 0.006, highM + 0.006, sideWindow.radiusM + 0.003, 0.005, 0.004, 0, 0), { x: x + into * 0.0135, y, z: (sideWindow.front + sideWindow.back) / 2, turnY: into * Math.PI / 2 })
    if (build) continue
    const barZ = sideWindow.back - 0.27
    pen.box('metal', INK.frame, [0.016, highM, 0.02], { x: x - into * 0.012, y, z: barZ })
    pen.box('metal', INK.steel, [0.004, highM - 0.02, 0.004], { x: x - into * 0.002, y, z: barZ })
    pen.add('metal', INK.steel, roundedBox(0.018, 0.075, 0.018, 0.005, 1), { x: x + into * 0.004, y: y - 0.1, z: barZ - 0.022 })
    // 窗台上推拉的轨，两道缝
    for (const dx of [0.018, 0.034]) pen.box('dark', INK.seam, [0.004, 0.002, longM - 0.12], { x: x - into * dx, y: sideWindow.bottom + 0.0012, z: (sideWindow.front + sideWindow.back) / 2 })
  }
}

/** 前窗两边的立柱：一行螺钉、一根竖扶手；上沿一根遮阳帘的卷筒，露出一窄条帘子和压杆 */
function addPosts(pen: Pen, { leftM, rightM, frontM, topM, windshield: { left, right, bottom, top } }: CabRoom): void {
  for (const { x, into } of [{ x: (leftM + left - 0.019) / 2, into: 1 }, { x: (rightM + right + 0.019) / 2, into: -1 }]) {
    for (let y = bottom + 0.12; y < top; y += 0.17) { pen.rod('metal', INK.steel, 0.0075, 0.003, { x, y, z: frontM + 0.0015, turnX: Math.PI / 2 }, 12); pen.box('dark', INK.seam, [0.009, 0.0018, 0.0006], { x, y, z: frontM + 0.0032, turnZ: y * 7 }) }
    const railX = x + into * 0.004, z = frontM + 0.05
    pen.add('metal', INK.steel, new CapsuleGeometry(0.0115, 0.42, 3, 12), { x: railX, y: 0.16, z })
    for (const y of [-0.045, 0.365]) { pen.rod('metal', INK.steel, 0.008, 0.05, { x: railX, y, z: frontM + 0.025, turnX: Math.PI / 2 }); pen.rod('metal', INK.guard, 0.017, 0.004, { x: railX, y, z: frontM + 0.002, turnX: Math.PI / 2 }, 14) }
  }
  const y = Math.min(top, topM - 0.06) - 0.022, z = frontM + 0.045, longM = right - left - 0.1, x = (left + right) / 2, turnZ = Math.PI / 2
  pen.rod('plastic', INK.blind, 0.0215, longM, { x, y, z, turnZ }, 14)
  pen.box('plastic', INK.blind, [longM - 0.03, 0.026, 0.002], { x, y: y - 0.024, z: z - 0.018 })
  pen.rod('metal', INK.guard, 0.0058, longM - 0.02, { x, y: y - 0.039, z: z - 0.018, turnZ }, 8)
  for (const side of [-1, 1]) pen.add('metal', INK.guard, roundedBox(0.02, 0.056, 0.05, 0.005, 1), { x: x + side * (longM / 2 + 0.008), y, z: z - 0.004 })
  for (let i = 1; i < 6; i++) pen.box('plastic', 0x827c6a, [0.0025, 0.027, 0.0026], { x: x + longM * (i / 6 - 0.5), y: y - 0.024, z: z - 0.0178 })
}

/** 左后的门：门缝、把手、锁、合页，门上小窗的帘子拉着，看不到外面 */
function addDoor(pen: Pen, { leftM, topM, floorM }: CabRoom): void {
  const x = leftM + 0.002, fromZ = -0.09, toZ = 0.56, middleZ = (fromZ + toZ) / 2, highM = topM - floorM - 0.12, y = (topM + floorM) / 2 - 0.05
  pen.add('plastic', SHELL.wall, roundedBox(0.012, highM - 0.02, toZ - fromZ - 0.02, 0.005, 1), { x, y, z: middleZ })
  for (const z of [fromZ, toZ]) pen.box('dark', INK.seam, [0.003, highM, 0.007], { x, y, z })
  pen.box('dark', INK.seam, [0.003, 0.007, toZ - fromZ], { x, y: y + highM / 2, z: middleZ })
  pen.add('rubber', INK.rubber, rim(0.36, 0.62, 0.05, 0.02, 0.012), { x: x + 0.014, y: 0.2, z: middleZ, turnY: Math.PI / 2 })
  pen.box('plastic', INK.blind, [0.004, 0.6, 0.34], { x: x + 0.006, y: 0.2, z: middleZ })
  for (let i = 0; i < 6; i++) pen.box('plastic', 0x857f6d, [0.0015, 0.002, 0.33], { x: x + 0.0085, y: -0.05 + i * 0.1, z: middleZ })
  pen.add('metal', INK.frame, roundedBox(0.008, 0.16, 0.05, 0.003, 1), { x: x + 0.009, y: -0.3, z: fromZ + 0.07 })
  pen.add('metal', INK.steel, new CapsuleGeometry(0.0085, 0.1, 3, 10), { x: x + 0.045, y: -0.27, z: fromZ + 0.115, turnX: Math.PI / 2 })
  pen.rod('metal', INK.steel, 0.008, 0.036, { x: x + 0.028, y: -0.27, z: fromZ + 0.07, turnZ: Math.PI / 2 })
  pen.rod('metal', INK.steel, 0.009, 0.004, { x: x + 0.0145, y: -0.345, z: fromZ + 0.07, turnZ: Math.PI / 2 }, 14)
}

/** 右后的电气柜：两扇门、合页、旋锁、百叶和一块没有字的黄色三角牌 */
function addCabinet(pen: Pen, { rightM, topM, floorM }: CabRoom): void {
  const depthM = 0.1, x = rightM - depthM / 2, fromZ = -0.06, toZ = 0.74, highM = topM - floorM, faceX = rightM - depthM - 0.004
  pen.box('plastic', SHELL.wall, [depthM, highM, toZ - fromZ], { x, y: (topM + floorM) / 2, z: (fromZ + toZ) / 2 })
  for (const [low, high] of [[floorM + 0.12, -0.16], [-0.14, topM - 0.06]] as const) {
    const y = (low + high) / 2, longZ = toZ - fromZ - 0.05, z = (fromZ + toZ) / 2
    pen.add('plastic', INK.door, roundedBox(0.012, high - low, longZ, 0.004, 1), { x: faceX, y, z })
    for (const dy of [-0.32, 0.32]) pen.rod('metal', INK.steel, 0.0065, 0.07, { x: faceX - 0.006, y: y + dy * (high - low), z: z + longZ / 2 })
    pen.rod('metal', INK.steel, 0.014, 0.006, { x: faceX - 0.008, y, z: z - longZ / 2 + 0.05, turnZ: Math.PI / 2 }, 16)
    pen.box('dark', INK.seam, [0.001, 0.016, 0.004], { x: faceX - 0.0115, y, z: z - longZ / 2 + 0.05 })
    for (let i = 0; i < 7; i++) pen.box('dark', INK.seam, [0.003, 0.0045, 0.22], { x: faceX - 0.0055, y: high - 0.09 - i * 0.018, z })
  }
  pen.add('plastic', INK.warn, new CylinderGeometry(0.05, 0.05, 0.002, 3), { x: faceX - 0.007, y: 0.15, z: 0.16, turnX: -Math.PI / 2, turnZ: Math.PI / 2 })
  pen.add('plastic', INK.seam, new CylinderGeometry(0.0065, 0.0065, 0.003, 8), { x: faceX - 0.007, y: 0.15, z: 0.16, turnZ: Math.PI / 2 })
}

/** 右边一张折叠座：皮面，靠背的滚边和线脚 */
function addSecondSeat(pen: Pen, { rightM }: CabRoom): void {
  const x = rightM - 0.5, z = 0.12
  pen.add('plastic', INK.leather, roundedBox(0.42, 0.09, 0.4, 0.035, 1), { x, y: -0.78, z })
  pen.add('plastic', INK.leather, roundedBox(0.42, 0.56, 0.075, 0.032, 1), { x, y: -0.42, z: z + 0.22, turnX: 0.12 })
  for (const side of [-1, 1]) pen.add('plastic', 0x4a4038, new CapsuleGeometry(0.003, 0.46, 2, 6), { x: x + side * 0.185, y: -0.424, z: z + 0.182, turnX: 0.12 })
  for (const y of [-0.5, -0.36]) pen.box('plastic', INK.seam, [0.36, 0.003, 0.002], { x, y, z: z + 0.183 + (y + 0.42) * -0.12 })
  pen.rod('metal', INK.frame, 0.022, 0.5, { x, y: -1.08, z }, 12)
}

// ---- 顶 ----

/** 顶上：条形灯罩、回风格栅、吊顶的缝；阅读灯从右前方吊下来，照着记录夹 */
function addCeiling(pen: Pen, room: CabRoom): void {
  const { leftM, rightM, topM } = room, y = topM - 0.001, x = (leftM + rightM) / 2
  for (const z of [-0.98, -0.3]) pen.box('dark', INK.seam, [rightM - leftM, 0.003, 0.005], { x, y, z })
  pen.add('plastic', INK.frame, rim(0.66, 0.2, 0.02, 0.012, 0.01), { x: x - 0.1, y: y - 0.006, z: -0.64, turnX: Math.PI / 2 })
  for (let i = 0; i < 9; i++) pen.box('plastic', INK.door, [0.63, 0.003, 0.014], { x: x - 0.1, y: y - 0.006, z: -0.72 + i * 0.02, turnX: 0.55 })
  if (room.build) return
  for (const dx of [-0.47, 0.72]) pen.add('plastic', INK.lens, roundedBox(0.3, 0.012, 0.09, 0.004, 1), { x: x + dx, y, z: -0.64 })
  const { from, to } = readingLampOf(room), turn = Math.atan2(to.z - from.z, from.y - to.y), side = Math.atan2(to.x - from.x, from.y - to.y)
  pen.rod('metal', INK.frame, 0.026, 0.01, { x: from.x, y: topM - 0.005, z: from.z }, 18)
  pen.rod('metal', INK.steel, 0.007, 0.06, { x: from.x, y: topM - 0.035, z: from.z })
  pen.add('metal', INK.frame, new CylinderGeometry(0.014, 0.027, 0.055, 18, 1, true), { x: from.x, y: from.y - 0.012, z: from.z, turnX: -turn, turnZ: side })
  pen.add('plastic', INK.lens, new SphereGeometry(0.02, 12, 6), { x: from.x + side * 0.02, y: from.y - 0.028, z: from.z })
}

// ---- 脚下 ----

/** 台子的前脸和地面：柜门、旋锁、散热缝、不锈钢踢脚板、斜的踏台、一圈圈的橡胶地垫 */
function addFootwell(pen: Pen, faceZ: number, { floorM }: CabRoom, hasFoldedSeat: boolean): void {
  const z = faceZ + 0.001, on = Math.PI / 2
  for (const x of [-0.33, 0.33]) pen.box('dark', INK.seam, [0.004, 0.72, 0.002], { x, y: -0.8, z })
  pen.box('dark', INK.seam, [1.26, 0.004, 0.002], { y: -0.47, z })
  if (hasFoldedSeat) {
    // 折在柜体里的座椅：一块皮面的翻板，上沿拉手，下沿一根转轴
    pen.add('plastic', INK.frame, rim(0.52, 0.5, 0.03, 0.012, 0.012), { y: -0.76, z: faceZ + 0.013 })
    pen.add('plastic', INK.leather, roundedBox(0.488, 0.468, 0.016, 0.006, 1), { y: -0.76, z: faceZ + 0.005 })
    for (const x of [-0.12, 0.12]) pen.box('plastic', INK.stitch, [0.002, 0.42, 0.001], { x, y: -0.76, z: faceZ + 0.0135 })
    pen.add('metal', INK.steel, roundedBox(0.13, 0.022, 0.016, 0.005, 1), { y: -0.555, z: faceZ + 0.018 })
    pen.rod('metal', INK.steel, 0.009, 0.5, { y: -1.0, z: faceZ + 0.014, turnZ: on })
  } else for (let i = 0; i < 9; i++) pen.box('dark', INK.seam, [0.34, 0.006, 0.003], { y: -0.56 - i * 0.02, z })
  for (const x of [-0.49, 0.49]) {
    pen.rod('metal', INK.steel, 0.016, 0.006, { x, y: -0.56, z: faceZ + 0.003, turnX: on }, 16)
    pen.box('dark', INK.seam, [0.02, 0.0035, 0.001], { x, y: -0.56, z: faceZ + 0.0065, turnZ: x })
  }
  pen.box('metal', INK.steel, [1.28, 0.15, 0.004], { y: floorM + 0.09, z: faceZ + 0.002 })
  for (const [x, y, turnZ] of [[-0.3, 0.1, 0.5], [-0.12, 0.07, -0.3], [0.05, 0.12, 0.2], [0.21, 0.08, 0.7], [0.32, 0.1, -0.6]] as const) pen.box('metal', INK.worn, [0.07, 0.0012, 0.0006], { x, y: floorM + y, z: faceZ + 0.0044, turnZ })
  // 踏台
  pen.add('metal', INK.frame, roundedBox(0.62, 0.014, 0.26, 0.005, 1), { y: floorM + 0.085, z: faceZ + 0.17, turnX: 0.35 })
  for (let i = 0; i < 9; i++) pen.box('rubber', INK.rib, [0.58, 0.004, 0.012], { y: floorM + 0.094 - (i - 4) * 0.0096, z: faceZ + 0.1735 + (i - 4) * 0.0263, turnX: 0.35 })
  for (const x of [-0.27, 0.27]) pen.box('metal', INK.frame, [0.012, 0.09, 0.2], { x, y: floorM + 0.045, z: faceZ + 0.16 })
  for (let i = 0; i < 14; i++) pen.box('rubber', 0x2a2e31, [1.3, 0.003, 0.012], { y: floorM + 0.0015, z: faceZ + 0.36 + i * 0.045 })
}

/** 没有台翼的两种车头：窗台上的压条和螺钉，低头看得到 */
function addSill(pen: Pen, { id, leftM, rightM, frontM, windshield, floorM }: CabRoom): void {
  const y = windshield.bottom - (id === 'view' ? 0.0165 : 0.024), x = (leftM + rightM) / 2, longM = rightM - leftM - 0.12, z = frontM + (id === 'view' ? 0.13 : 0.26)
  pen.box('metal', INK.steel, [longM, 0.002, 0.012], { x, y, z })
  for (let i = 0; i < 9; i++) pen.rod('metal', INK.screw, 0.0045, 0.002, { x: x + longM * ((i + 0.5) / 9 - 0.5), y: y + 0.0005, z: z - 0.05 })
  // 站人的地方铺一块防滑垫，边上一道黄线
  for (let i = 0; i < 12; i++) pen.box('rubber', 0x2f3539, [longM - 0.1, 0.003, 0.014], { x, y: floorM + 0.0015, z: frontM + 0.5 + i * 0.05 })
  pen.box('plastic', INK.warn, [longM, 0.003, 0.03], { x, y: floorM + 0.0016, z: frontM + 1.14 })
}
