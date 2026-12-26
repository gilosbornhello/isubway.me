import { CylinderGeometry } from 'three'
import { HANDLE, KEY_AREAS, roundedBox, type CabKey } from './cab.ts'
import { INK, penOf, rim, type Pen, type Solids } from './cab-parts-kit.ts'

// 台面上的小件：按钮护圈、手柄槽的毛刷、皮面遮光檐、铆钉和磨亮的边，还有钥匙座和旋钮。坐标同台面：z 朝司机。
// 都是示意，没有照哪一种真车；钥匙座和旋钮是摆设，不能点，也不写字。印的字、读数、可点的地方都不碰。

/** 铝板的面 */
const PLATE_Z = 0.003
const FACE_ON = Math.PI / 2

export function addDeskParts(solids: Solids, keys: readonly CabKey[], cap: { readonly widthM: number; readonly heightM: number }, leverX: number): void {
  const pen = penOf(solids)
  // 护圈比按钮低 6 毫米，按下去正好和它齐平
  for (const key of keys) { const { x, y } = KEY_AREAS[key]; pen.add('metal', INK.guard, rim(cap.widthM + 0.0112, cap.heightM + 0.0112, 0.0095, 0.0031, 0.0085), { x, y, z: 0.0112 }) }
  addPlateEdges(pen)
  addSlot(pen, leverX)
  addHood(pen)
  addSwitches(pen)
  addWear(pen)
  // 两头露出来的台身：手拧的滚花螺钉
  for (const x of [-0.628, 0.622]) for (const y of [-0.112, -0.01, 0.092]) {
    pen.rod('metal', INK.screw, 0.0078, 0.006, { x, y, z: 0.003, turnX: FACE_ON }, 14)
    pen.box('dark', INK.seam, [0.0105, 0.0016, 0.0008], { x, y, z: 0.0061, turnZ: 0.4 + y * 9 })
  }
}

/** 三块铝板：四周一圈深缝，板边倒角露出亮的铝；台身上沿也有一道磨亮的棱 */
function addPlateEdges(pen: Pen): void {
  for (const [x, widthM] of [[-0.396, 0.424], [HANDLE.x, 0.254], [0.521, 0.158]] as const) {
    pen.add('dark', INK.seam, rim(widthM + 0.009, 0.254, 0.0155, 0.0046, 0.001), { x, y: -0.009, z: 0.0009 })
    pen.add('metal', INK.edge, rim(widthM - 0.0004, 0.2446, 0.0118, 0.0015, 0.0012), { x, y: -0.009, z: 0.0034 })
  }
  // 表两边的立棱，把左右两块板和中间的表罩分开
  for (const x of [-0.1795, 0.1605]) pen.box('plastic', 0x59656c, [0.0032, 0.222, 0.007], { x, y: -0.012, z: 0.001 })
  for (const side of [-1, 1]) pen.box('metal', INK.edge, [0.4, 0.0011, 0.0011], { x: side * 0.42, y: 0.1172, z: -0.0008 })
  // 遮光檐的包边：贴着檐口，不高过它，不挡前面的轨道
  pen.add('plastic', INK.frame, roundedBox(0.186, 0.0075, 0.006, 0.0025, 1), { y: 0.1365, z: -0.0018 })
}

/** 手柄槽：两排毛刷挡灰，框上三道档位缺口，中间那道长 */
function addSlot(pen: Pen, x: number): void {
  for (const side of [-1, 1]) for (let i = 0; i < 21; i++) pen.box('rubber', i % 2 ? INK.rubber : INK.rib, [0.0074, 0.0068, 0.0016], { x: x + side * 0.0051, y: HANDLE.y - 0.076 + i * 0.0076, z: 0.0072, turnY: side * 0.25 })
  for (const [step, longM] of [[-1, 0.006], [0, 0.0085], [1, 0.006]] as const) pen.box('dark', INK.seam, [longM, 0.0024, 0.0008], { x: x - 0.0134, y: HANDLE.y + step * HANDLE.armM * Math.sin(HANDLE.sweepRad), z: 0.0067 })
}

/** 表上面那道遮光檐包了皮，一行线脚 */
function addHood(pen: Pen): void {
  for (let i = 0; i < 19; i++) pen.box('plastic', INK.stitch, [0.0062, 0.0011, 0.0008], { x: -0.099 + i * 0.011, y: 0.1315, z: 0.0003 })
}

/** 紧急制动下面空着的一条：钥匙座、一只旋钮 */
function addSwitches(pen: Pen): void {
  const y = -0.1005, keyX = 0.494, knobX = 0.547
  pen.add('metal', INK.steel, new CylinderGeometry(0.0108, 0.0125, 0.006, 20), { x: keyX, y, z: PLATE_Z + 0.003, turnX: FACE_ON })
  pen.rod('dark', INK.seam, 0.0072, 0.0008, { x: keyX, y, z: PLATE_Z + 0.0062, turnX: FACE_ON }, 16)
  pen.box('metal', INK.worn, [0.0022, 0.0105, 0.009], { x: keyX, y, z: PLATE_Z + 0.0095 })
  pen.box('plastic', INK.knob, [0.0044, 0.0165, 0.0105], { x: keyX, y, z: PLATE_Z + 0.0185 })
  addKnob(pen, knobX, y, PLATE_Z, 0.0125, -0.6)
}
/** 旋钮：底圈、滚花的身子、一道白线。turnRad 是白线指的方向，朝上为 0 */
export function addKnob(pen: Pen, x: number, y: number, z: number, radiusM: number, turnRad: number): void {
  pen.rod('metal', INK.steel, radiusM * 1.16, 0.002, { x, y, z: z + 0.001, turnX: FACE_ON }, 20)
  pen.add('rubber', INK.knob, new CylinderGeometry(radiusM * 0.86, radiusM, 0.0125, 18), { x, y, z: z + 0.008, turnX: FACE_ON })
  for (let i = 0; i < 9; i++) { const at = i / 9 * 2 * Math.PI; pen.box('rubber', INK.rib, [0.0016, 0.0022, 0.0105], { x: x + Math.sin(at) * radiusM * 0.96, y: y + Math.cos(at) * radiusM * 0.96, z: z + 0.007, turnZ: -at }) }
  pen.box('plastic', INK.mark, [0.0016, radiusM * 0.8, 0.0008], { x: x + Math.sin(turnRad) * radiusM * 0.4, y: y + Math.cos(turnRad) * radiusM * 0.4, z: z + 0.0145, turnZ: -turnRad })
}

/** 手常搭的地方漆磨掉了，露出亮的铝：板的下沿和角上，长短不一 */
const WORN = [[-0.52, 0.06], [-0.44, 0.024], [-0.35, 0.083], [-0.23, 0.03], [0.2, 0.026], [0.27, 0.07], [0.36, 0.044], [0.48, 0.034], [0.55, 0.05]] as const
function addWear(pen: Pen): void {
  WORN.forEach(([x, longM], i) => pen.box('metal', INK.worn, [longM, 0.0009 + 0.0003 * (i % 3), 0.0005], { x, y: -0.1304, z: PLATE_Z - 0.0006 }))
  for (const x of [-0.608, -0.184, 0.165, 0.419, 0.442, 0.6]) pen.box('metal', INK.worn, [0.0008, 0.021 + 0.013 * Math.abs(Math.sin(x * 40)), 0.0005], { x, y: -0.108, z: PLATE_Z - 0.0006 })
}
