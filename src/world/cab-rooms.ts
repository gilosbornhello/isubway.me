import { CapsuleGeometry, CylinderGeometry } from 'three'
import { CAB_COLORS, gasket, ROOM_A, roundedBox, SHELL, wallWithWindow, type CabRoom, type createSolids, type WindowHole } from './cab.ts'

// 驾驶室的几种大小和样子。车宽按车型，其余尺寸都是推定；没有描任何一种真车。

type Solids = ReturnType<typeof createSolids>

/** C 型车窄 40 cm：眼睛离中线一样远，两边的墙各近 20 cm */
export const ROOM_C: CabRoom = { ...ROOM_A, id: 'c', leftM: -0.92, rightM: 1.52, windshield: { ...ROOM_A.windshield, left: -0.845, right: 1.4 } }

/** 车头和车厢连着，没有后墙和遮阳板，回头能看到座椅和扶手 */
export const ROOM_OPEN: CabRoom = {
  id: 'open', leftM: -1.12, rightM: 1.72, topM: 0.84, floorM: -1.35, frontM: -1.3, backM: 6.2,
  windshield: { left: -1.06, right: 1.66, bottom: -0.56, top: 0.76, radiusM: 0.14 }, sideWindow: { front: -1.18, back: 0.62, bottom: -0.56, top: 0.6, radiusM: 0.1 },
  build: (solids, room) => addSaloon(solids, room, true),
}
/** 小车：前面一整块大窗，窗台很低 */
export const ROOM_VIEW: CabRoom = {
  id: 'view', leftM: -1.0, rightM: 1.6, topM: 0.88, floorM: -1.35, frontM: -1.22, backM: 5.4,
  windshield: { left: -0.95, right: 1.55, bottom: -0.98, top: 0.8, radiusM: 0.13 }, sideWindow: { front: -1.12, back: 0.7, bottom: -0.78, top: 0.64, radiusM: 0.1 },
  build: (solids, room) => addSaloon(solids, room, false),
}

/** 一段侧墙长多少，窗洞前后各留多少 */
const BAY = { lengthM: 1.9, marginM: 0.24 } as const

function addSaloon(solids: Solids, room: CabRoom, hasDesk: boolean): void {
  const { leftM, rightM, topM, floorM, frontM, backM, windshield, sideWindow } = room, widthM = rightM - leftM, middleX = (leftM + rightM) / 2, depthM = backM - frontM, z = (frontM + backM) / 2, lapM = 0.06
  solids.add('plastic', SHELL.wall, wallWithWindow({ left: leftM, right: rightM, bottom: floorM, top: topM }, windshield, 0.08), { z: frontM })
  solids.add('rubber', CAB_COLORS.rubber, gasket(windshield, 0.036, 0.02), { z: frontM + 0.012 })
  const firstM = sideWindow.back + BAY.marginM
  for (const { x, turnY, flip } of [{ x: leftM, turnY: Math.PI / 2, flip: -1 }, { x: rightM, turnY: -Math.PI / 2, flip: 1 }]) {
    const along = (a: number, b: number) => ({ left: Math.min(a * flip, b * flip), right: Math.max(a * flip, b * flip) })
    const bay = (fromM: number, toM: number, hole: Omit<WindowHole, 'left' | 'right'> & { readonly front: number; readonly back: number }): void => {
      const own = { ...along(hole.front, hole.back), bottom: hole.bottom, top: hole.top, radiusM: hole.radiusM }
      solids.add('plastic', SHELL.wall, wallWithWindow({ ...along(fromM, toM), bottom: floorM, top: topM }, own, 0.07), { x, turnY })
      // 后面几扇要回头才看得见，不做圆角的胶条，省下三万个三角形
      if (fromM < 0) solids.add('rubber', CAB_COLORS.rubber, gasket(own, 0.03, 0.016), { x: x - flip * 0.01, turnY })
    }
    bay(frontM - 0.05, firstM, sideWindow)
    for (let fromM = firstM; fromM < backM - 0.01; fromM += BAY.lengthM) {
      const toM = Math.min(backM, fromM + BAY.lengthM)
      bay(fromM, toM, { front: fromM + BAY.marginM, back: toM - BAY.marginM, bottom: -0.36, top: 0.56, radiusM: 0.08 })
      // 靠墙的一排座椅
      solids.add('plastic', 0x5c7074, roundedBox(0.42, 0.06, toM - fromM - 0.3, 0.02, 1), { x: x - flip * 0.24, y: -0.92, z: (fromM + toM) / 2 })
      solids.add('plastic', 0x5c7074, roundedBox(0.05, 0.4, toM - fromM - 0.3, 0.02, 1), { x: x - flip * 0.06, y: -0.7, z: (fromM + toM) / 2 })
      solids.add('metal', CAB_COLORS.steel, new CylinderGeometry(0.016, 0.016, topM - floorM, 12), { x: x - flip * 0.46, y: (topM + floorM) / 2, z: fromM + 0.12 })
    }
    solids.add('metal', CAB_COLORS.steel, new CylinderGeometry(0.014, 0.014, backM - firstM, 12), { x: x - flip * 0.46, y: 0.66, z: (firstM + backM) / 2, turnX: Math.PI / 2 })
    // 顶上两条灯带
    solids.add('plastic', CAB_COLORS.white, roundedBox(0.12, 0.012, depthM - 0.5, 0.004, 1), { x: x - flip * 0.72, y: topM - 0.004, z: z + 0.2 })
  }
  solids.add('plastic', SHELL.ceiling, roundedBox(widthM + lapM * 2, 0.05, depthM + lapM * 2, 0.01, 1), { x: middleX, y: topM + 0.025, z })
  solids.add('rubber', 0x3a4145, roundedBox(widthM + lapM * 2, 0.05, depthM + lapM * 2, 0.01, 1), { x: middleX, y: floorM - 0.025, z })
  // 车厢那一头，中间是去下一节的过道
  solids.add('plastic', SHELL.wall, roundedBox(widthM + lapM * 2, topM - floorM + lapM, 0.05, 0.01, 1), { x: middleX, y: (topM + floorM) / 2, z: backM + 0.025 })
  solids.add('dark', CAB_COLORS.well, roundedBox(1.1, 1.95, 0.02, 0.008, 1), { x: middleX, y: floorM + 0.98, z: backM - 0.012 })
  if (hasDesk) {
    // 操作台自己站着，两边让开，看得到低处的窗台
    solids.add('plastic', 0x8a9391, roundedBox(1.36, 0.92, 0.4, 0.05, 3), { y: -0.87, z: -0.95 })
    solids.add('plastic', SHELL.wallLow, roundedBox(widthM, 0.05, 0.3, 0.015, 2), { x: middleX, y: windshield.bottom - 0.05, z: frontM + 0.14 })
  } else {
    solids.add('plastic', SHELL.wallLow, roundedBox(widthM, 0.045, 0.16, 0.015, 2), { x: middleX, y: windshield.bottom - 0.04, z: frontM + 0.08 })
  }
  // 窗前的扶手，站着看前面时扶
  const railY = hasDesk ? -0.47 : -0.62, ends = hasDesk ? [[leftM + 0.08, -0.7], [0.7, rightM - 0.08]] as const : [[leftM + 0.06, rightM - 0.06]] as const
  for (const [from, to] of ends) {
    solids.add('metal', CAB_COLORS.steel, new CapsuleGeometry(0.016, to - from, 4, 14), { x: (from + to) / 2, y: railY, z: frontM + 0.2, turnZ: Math.PI / 2 })
    for (const x of [from + 0.04, to - 0.04]) solids.add('metal', CAB_COLORS.steel, new CylinderGeometry(0.01, 0.01, 0.2, 10), { x, y: railY, z: frontM + 0.1, turnX: Math.PI / 2 })
  }
}
